import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { StandInTms, testEvent } from "../scripts/stand-in-tms.ts";
import { app } from "../src/app.ts";
import { Desk } from "../src/conversation/desk.ts";
import { ConversationStore } from "../src/conversation/store.ts";

const NR = "CUSTOMER_NOT_REACHABLE";
let nextId = 0;

function event(id: string, phone: string) {
  const made = testEvent(id, NR);
  made.customer = { name: "Secret Name", phone, preferred_language: "en" };
  return made;
}

async function setup(t: TestContext) {
  const tms = new StandInTms();
  const store = new ConversationStore(":memory:");
  // Real time, moved forward by tests.
  const clock = { ahead: 0 };
  const start = () => new Desk({ tms, opsContact: "OPS" }, () => new Date(Date.now() + clock.ahead), store);
  const desk = start();
  const handle = app(desk, { password: "a-long-test-password", messageCost: null, notice: null });
  const server = createServer((req, res) => void handle(req, res)).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (token: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}/api/chat${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: (await response.json()) as { canWrite: boolean; messages: { from: string; text: string }[] } };
  };
  const say = (token: string, text: string, id = `message-${nextId++}`) => call(token, "/messages", { id, text });
  return { tms, store, clock, start, desk, base, call, say };
}

test("a customer books a re-attempt from their link", async (t) => {
  const s = await setup(t);
  s.desk.invite(event("N1", "9000000001"));
  s.desk.invite(event("N1", "9000000001"));
  const [link] = s.desk.unopenedLinks();
  assert.equal(s.desk.unopenedLinks().length, 1);
  assert.match(link!.token, /^[\w-]{22}$/);

  // Reading the link doesn't start anything, so an app that previews it can't either.
  assert.deepEqual((await s.call(link!.token, "")).body.messages, []);
  assert.equal(s.desk.all().length, 0);
  assert.equal((await s.say(link!.token, "yes")).status, 409);

  assert.equal((await s.call(link!.token, "/open", {})).body.messages.length, 1);
  assert.equal((await s.call(link!.token, "/open", {})).body.messages.length, 1);
  assert.equal(s.desk.unopenedLinks().length, 0);
  await s.say(link!.token, "Monday evening");
  const { body } = await s.say(link!.token, "yes");
  assert.equal(s.tms.writes.length, 1);
  assert.deepEqual(body.messages.map(({ from }) => from), ["us", "customer", "us", "customer", "us"]);
  assert.doesNotMatch(JSON.stringify(body), /Secret Name|9000000001|AWB|Test Nagar/);
});

test("a message sent again after a lost connection is handled once", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  const { token } = s.desk.link("N1")!;
  const replies = await Promise.all([1, 2, 3].map(() => s.say(token, "Monday evening", "same-message-id")));
  assert.ok(replies.every(({ status }) => status === 200));
  assert.equal(s.desk.get("N1")!.log.length, 3);
});

test("bad links and bad messages are refused", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  const { token } = s.desk.link("N1")!;
  for (const wrong of ["N1", "AWB-N1", `${token}x`, "constructor"]) assert.equal((await s.call(wrong, "")).status, 404, wrong);
  assert.equal((await fetch(`${s.base}/api/chat`)).status, 404);
  assert.equal((await s.say(token, "  ")).status, 400);
  assert.equal((await s.say(token, "hello", "short")).status, 400);
  assert.equal((await s.say(token, "x".repeat(1001))).status, 413);
  assert.equal((await s.call(token, "/other", {})).status, 404);
  assert.equal(s.desk.get("N1")!.log.length, 1);
  // The chat page is public and a chat link gives no access to the desk.
  for (const path of ["/chat", "/chat.js", "/chat.css"]) assert.equal((await fetch(s.base + path)).status, 200, path);
  for (const path of ["/", "/api/conversations", "/chatter", "/api/chatter"]) {
    assert.equal((await fetch(s.base + path, { headers: { Authorization: `Bearer ${token}` } })).status, 401, path);
  }
});

test("a flood of messages is cut off", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  const { token } = s.desk.link("N1")!;
  const statuses = (await Promise.all(Array.from({ length: 40 }, () => s.say(token, "hello")))).map(({ status }) => status);
  assert.equal(statuses.filter((status) => status === 200).length, 15);
  assert.equal(statuses.filter((status) => status === 429).length, 25);
});

test("STOP covers the customer's other shipments and unopened links", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  s.desk.open(event("N2", "+91 90000 00001"));
  s.desk.open(event("N3", "9000000003"));
  s.desk.invite(event("N4", "9000000001"));
  const stopped = await s.say(s.desk.link("N1")!.token, "STOP");
  assert.equal(stopped.body.canWrite, false);
  assert.deepEqual(["N1", "N2", "N3"].map((id) => s.desk.get(id)!.stage), ["opted_out", "opted_out", "open"]);
  assert.deepEqual(s.desk.unopenedLinks(), []);
  const late = await s.call(s.desk.link("N4")!.token, "/open", {});
  assert.deepEqual([late.body.canWrite, late.body.messages], [false, []]);
  assert.equal(s.desk.get("N4"), undefined);
  s.clock.ahead = 61 * 60_000;
  await s.desk.checkAllSilence();
  assert.equal(s.desk.get("N2")!.log.length, 1);
});

test("links work after a restart, and an interrupted STOP is finished", async (t) => {
  const s = await setup(t);
  s.desk.invite(event("N1", "9000000001"));
  s.desk.open(event("N2", "9000000002"));
  s.desk.open(event("N3", "9000000002"));
  s.desk.markCopied(s.desk.link("N1")!, "Asha");
  const { token } = s.desk.link("N1")!;
  s.store.saveConversation({ ...s.desk.get("N2")!, stage: "opted_out" });
  const after = s.start();
  assert.equal(after.linkFor(token)?.copied?.by, "Asha");
  assert.equal(after.get("N3")!.stage, "opted_out");
  assert.equal(s.start().get("N3")!.stage, "opted_out");
});

test("silent customers get one reminder, then go to the desk", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  const states = [];
  for (let i = 0; i < 4; i++) {
    s.clock.ahead += 59 * 60_000 + (i % 2) * 2 * 60_000;
    await s.desk.checkAllSilence();
    states.push([s.desk.get("N1")!.log.length, s.desk.get("N1")!.stage]);
  }
  assert.deepEqual(states, [[1, "open"], [2, "open"], [2, "open"], [2, "ops"]]);
});
