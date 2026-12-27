import assert from "node:assert/strict";
import { test } from "node:test";
import { TmsClient, TmsError } from "../src/tms/client.ts";
import { NdrPoller } from "../src/tms/poller.ts";
import { RateLimiter, type Clock } from "../src/tms/rate-limiter.ts";
import type { NdrEvent } from "../src/tms/types.ts";

function fakeClock(): Clock {
  let time = 0;
  return { now: () => time, sleep: async (ms) => void (time += ms) };
}

function setup(reply: (call: number) => Response | Error) {
  const clock = fakeClock();
  const calls: { url: string; at: number; headers: Headers }[] = [];
  const client = new TmsClient({
    baseUrl: "https://tms.test/",
    apiKey: "test-key",
    clock,
    fetch: async (url, init) => {
      calls.push({ url: String(url), at: clock.now(), headers: new Headers(init?.headers) });
      const result = reply(calls.length);
      if (result instanceof Error) throw result;
      return result;
    },
  });
  return { client, calls };
}

const slot = { date: "2026-12-28", slot: "morning" } as const;

test("rate limiter holds the call over the limit until the window passes", async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter(2, 60_000, clock);
  await Promise.all([limiter.acquire(), limiter.acquire()]);
  assert.equal(clock.now(), 0);
  await limiter.acquire();
  assert.equal(clock.now(), 60_000);
});

test("a write retried after a 500 and a dropped connection keeps its idempotency key", async () => {
  const { client, calls } = setup((n) =>
    n === 1 ? new Response("", { status: 500 }) : n === 2 ? new Error("reset") : Response.json({ next_attempt: slot }),
  );
  await client.bookReattempt("AWB1", slot, "key-1");
  assert.deepEqual(calls.map((c) => c.headers.get("Idempotency-Key")), ["key-1", "key-1", "key-1"]);
});

test("a write without an idempotency key is never sent", async () => {
  const { client, calls } = setup(() => Response.json({}));
  await assert.rejects(client.bookReattempt("AWB1", slot, " "), /idempotency key/);
  assert.equal(calls.length, 0);
});

test("429 waits for Retry-After", async () => {
  const { client, calls } = setup((n) =>
    n === 1 ? new Response("", { status: 429, headers: { "Retry-After": "7" } }) : Response.json({}),
  );
  await client.getPincode("560038");
  assert.equal(calls[1]?.at, 7_000);
});

test("a 4xx is not retried and the error leaves out the response body", async () => {
  const { client, calls } = setup(() => new Response("phone 9000000000", { status: 422 }));
  await assert.rejects(client.getShipment("AWB1"), (error: unknown) => {
    assert.ok(error instanceof TmsError);
    assert.equal(error.status, 422);
    assert.doesNotMatch(error.message, /9000000000/);
    return true;
  });
  assert.equal(calls.length, 1);
});

test("gives up after five attempts", async () => {
  const { client, calls } = setup(() => new Response("", { status: 503 }));
  await assert.rejects(client.getShipment("AWB1"), TmsError);
  assert.equal(calls.length, 5);
});

test("a 40-page sweep stays at 10 requests a minute and reports each event once", async () => {
  const { client, calls } = setup((n) => {
    const page = ((n - 1) % 40) + 1;
    return Response.json({ data: [{ ndr_id: `NDR${page}` }], next_page: page < 40 ? page + 1 : null });
  });
  const poller = new NdrPoller(client, () => {});
  assert.equal(await poller.sweep(), 40);
  for (const { at } of calls) {
    assert.ok(calls.filter((c) => c.at >= at && c.at < at + 60_000).length <= 10);
  }
  assert.equal(await poller.sweep(), 0);
});

test("an event whose handover fails is offered again on the next sweep", async () => {
  const event = { ndr_id: "NDR1" } as NdrEvent;
  let tries = 0;
  const poller = new NdrPoller({ listOpenNdrs: async () => ({ events: [event], nextPage: null }) }, () => {
    if (++tries === 1) throw new Error("boom");
  });
  await assert.rejects(poller.sweep());
  assert.equal(await poller.sweep(), 1);
});

test("the list of open NDRs is reported only after a complete sweep", async () => {
  const sweeps: string[][] = [];
  let fail = true;
  const listOpenNdrs = async (page = 1) => {
    if (page === 2 && fail) throw new Error("boom");
    return { events: [{ ndr_id: `NDR${page}` } as NdrEvent], nextPage: page === 1 ? 2 : null };
  };
  const poller = new NdrPoller({ listOpenNdrs }, () => {}, (open) => void sweeps.push([...open]));
  await assert.rejects(poller.sweep());
  assert.deepEqual(sweeps, []);
  fail = false;
  await poller.sweep();
  assert.deepEqual(sweeps, [["NDR1", "NDR2"]]);
});

test("a write the TMS answers but doesn't save is an error", async () => {
  const address = { line1: "House 9", landmark: "SBI ATM", city: "Pune", pincode: "411021" };
  const old = { status: "NDR", payment_mode: "COD", opted_out: false, address: { ...address, line1: "House 1" }, next_attempt: { ...slot, slot: "evening" } };
  const saved = { status: "RTO_CONFIRMED", payment_mode: "PREPAID_PENDING", opted_out: true, address, next_attempt: slot };
  for (const write of [
    (c: TmsClient) => c.bookReattempt("AWB1", slot, "k"),
    (c: TmsClient) => c.updateAddress("AWB1", address, "k"),
    (c: TmsClient) => c.switchToPrepaid("AWB1", "k"),
    (c: TmsClient) => c.markRto("AWB1", "Customer refused", "k"),
    (c: TmsClient) => c.optOut("AWB1", "k"),
  ]) {
    await write(setup(() => Response.json(saved)).client);
    for (const reply of [old, {}]) await assert.rejects(write(setup(() => Response.json(reply)).client), /not saved/);
  }
});

test("reads whether a customer may be messaged", async () => {
  const state = (body: object) => setup(() => Response.json(body)).client.messagingState("AWB1");
  assert.equal(await state({ status: "NDR", opted_out: false }), "ok");
  assert.equal(await state({ status: "NDR", opted_out: true }), "opted_out");
  assert.equal(await state({ status: "REATTEMPT_SCHEDULED", opted_out: false }), "closed");
  await assert.rejects(state({}), TmsError);
});
