import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { addSamples } from "../src/demo/desk.ts";
import { keepSamplesOut } from "../src/demo/sample.ts";
import { Sessions } from "../src/desk/session.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { StandInTms, testEvent } from "../src/demo/stand-in-tms.ts";
import { Desk } from "../src/conversation/desk.ts";
import { ConversationStore } from "../src/conversation/store.ts";
import { checkedInTms, deskReply, finish, handBack, needsDesk, takeOver } from "../src/conversation/takeover.ts";
import { deskScreen } from "../src/desk/http.ts";
import { metrics } from "../src/desk/metrics.ts";

const NR = "CUSTOMER_NOT_REACHABLE";
const START = Date.parse("2026-12-25T14:00:00+05:30");

function setup(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "ndr-"));
  const path = join(folder, "nested", "desk.db");
  const stores: ConversationStore[] = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(folder, { recursive: true });
  });
  const tms = new StandInTms();
  const clock = { time: START };
  /** A new desk on the same file, as after a restart. */
  const start = () => {
    const store = new ConversationStore(path);
    stores.push(store);
    return new Desk({ tms, opsContact: "OPS" }, () => new Date(clock.time), store);
  };
  return { tms, clock, start, folder: join(folder, "nested") };
}

test("a conversation carries on after a restart and isn't opened twice", async (t) => {
  const s = setup(t);
  const before = s.start();
  before.open(testEvent("N1", NR));
  await before.receive("N1", "tomorrow evening");
  const after = s.start();
  assert.deepEqual(after.get("N1"), before.get("N1"));
  assert.equal(after.open(testEvent("N1", NR)), null);
  await after.receive("N1", "yes");
  assert.equal(s.tms.writes.length, 1);
  assert.equal(s.start().get("N1")!.stage, "done");
});

test("the database files are readable by their owner only", (t) => {
  const s = setup(t);
  s.start().open(testEvent("N1", NR));
  for (const file of readdirSync(s.folder)) assert.equal(statSync(join(s.folder, file)).mode & 0o077, 0, file);
});

test("a crash during a TMS write goes to the desk after the restart", async (t) => {
  const s = setup(t);
  const desk = s.start();
  desk.open(testEvent("N1", NR));
  const other = testEvent("N2", NR);
  other.customer.phone = "9000000002";
  desk.open(other);
  await desk.receive("N1", "tomorrow evening");
  s.tms.bookReattempt = () => new Promise(() => {});
  s.tms.optOut = () => new Promise(() => {});
  void desk.receive("N1", "yes");
  void desk.receive("N2", "STOP");
  await new Promise((resolve) => setTimeout(resolve, 20));

  const after = s.start();
  const booking = after.get("N1")!;
  assert.deepEqual([booking.stage, booking.opsReason, booking.pending?.kind], ["ops", "reattempt_not_saved", "reattempt"]);
  assert.equal(booking.log.at(-1)!.text, "yes");
  const optOut = after.get("N2")!;
  assert.deepEqual([optOut.stage, optOut.opsReason], ["opted_out", "opt_out_not_saved"]);
  assert.equal(await after.receive("N2", "hello"), null);
});

test("the agent stays quiet while the desk has the conversation, then carries on", async (t) => {
  const s = setup(t);
  const desk = s.start();
  desk.open(testEvent("N1", NR));
  await desk.receive("N1", "tomorrow evening");
  await desk.act("N1", (c) => takeOver(c, "Asha"));
  assert.equal(await desk.receive("N1", "yes"), null);
  s.clock.time += 5 * 3_600_000;
  assert.equal(await desk.checkSilence("N1"), null);
  await desk.act("N1", (c, now) => deskReply(c, "Asha", "Hello", now));
  assert.deepEqual(desk.get("N1")!.log.at(-1), { from: "desk", text: "Hello", at: s.clock.time, by: "Asha" });

  await desk.act("N1", (c, now) => handBack(c, "Asha", now));
  // The slot asked about before the takeover can't be confirmed any more.
  await desk.receive("N1", "yes");
  assert.deepEqual(s.tms.writes, []);
  await desk.receive("N1", "tomorrow morning");
  await desk.receive("N1", "yes");
  assert.equal(s.tms.writes.length, 1);
});

test("only the person who took over can act, and nobody can message after STOP", async (t) => {
  const desk = setup(t).start();
  desk.open(testEvent("N1", NR));
  const reply = (who: string) => desk.act("N1", (c, now) => deskReply(c, who, "Hi", now));
  await assert.rejects(reply("Asha"), /Take over/);
  await desk.act("N1", (c) => takeOver(c, "Asha"));
  await assert.rejects(reply("Ravi"), /Asha is handling/);
  await desk.act("N1", (c) => takeOver(c, "Ravi"));
  await reply("Ravi");
  await desk.receive("N1", "STOP");
  await assert.rejects(reply("Ravi"), /stop messaging/);
  await assert.rejects(desk.act("N1", (c) => takeOver(c, "Ravi")), /stop messaging/);
  assert.equal(desk.get("N1")!.takenBy, null);
});

test("a write that may have been saved can't be handed back to the agent", async (t) => {
  const s = setup(t);
  const desk = s.start();
  desk.open(testEvent("N1", NR));
  s.tms.failing.add("reattempt").add("opt_out");
  await desk.receive("N1", "tomorrow evening");
  await desk.receive("N1", "yes");
  await desk.act("N1", (c) => takeOver(c, "Asha"));
  await assert.rejects(desk.act("N1", (c, now) => handBack(c, "Asha", now)), /Check the TMS/);
  await desk.act("N1", (c, now) => finish(c, "Asha", "reattempt", now));
  assert.equal(desk.get("N1")!.stage, "done");

  await desk.receive("N1", "STOP");
  assert.equal(desk.get("N1")!.opsReason, "opt_out_not_saved");
  await desk.act("N1", checkedInTms);
  assert.equal(desk.get("N1")!.opsReason, null);
  assert.equal(desk.get("N1")!.stage, "opted_out");
});

test("metrics count final outcomes and spread the cost of every conversation", async (t) => {
  const s = setup(t);
  const desk = s.start();
  assert.equal(metrics([], 1).costPerBooking, null);
  for (const id of ["N1", "N2", "N3"]) {
    const event = testEvent(id, NR);
    event.attempted_at = new Date(START - (id === "N3" ? 31 : 30) * 60_000).toISOString();
    desk.open(event);
  }
  s.clock.time += 10 * 60_000;
  await desk.receive("N1", "tomorrow evening");
  await desk.receive("N1", "yes");
  await desk.act("N2", (c) => takeOver(c, "Asha"));
  s.clock.time += 20 * 60_000;
  await desk.act("N2", (c, now) => finish(c, "Asha", "reattempt", now));
  const before = metrics(desk.all(), 2);
  assert.deepEqual([before.booked, before.bookedByDesk, before.returned, before.medianMinutes], [2, 1, 0, 20]);
  assert.equal(before.contactedInTime, 2 / 3);
  // N1 got 3 messages, the others 1 each.
  assert.deepEqual([before.messagesSent, before.costPerBooking], [5, 5]);
  assert.equal(metrics(desk.all(), null).costPerBooking, null);

  // The agent's booking stops counting when the desk later returns the parcel.
  await desk.act("N1", (c) => takeOver(c, "Asha"));
  await desk.act("N1", (c, now) => finish(c, "Asha", "rto", now));
  const after = metrics(desk.all(), 2);
  assert.deepEqual([after.booked, after.returned], [1, 1]);
});

test("the desk screen needs the password and accepts only its own requests", async (t) => {
  const desk = setup(t).start();
  desk.open(testEvent("N1", NR));
  const password = "a-long-test-password";
  assert.throws(() => deskScreen({ desk, password: "short", messageCost: null, notice: null }), /at least 12/);
  const screen = deskScreen({ desk, password, messageCost: null, notice: null });
  const server = createServer((req, res) => void screen(req, res)).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const json = { "Content-Type": "application/json" };
  const signIn = (name: string, word = password) =>
    fetch(`${base}/api/session`, { method: "POST", headers: json, body: JSON.stringify({ name, password: word }) });
  const cookies = new Map<string, string>();
  for (const name of ["Asha", "आशा", "Ravi"]) cookies.set(name, (await signIn(name)).headers.get("set-cookie")!.split(";")[0]!);
  const sign = (name: string) => ({ Cookie: cookies.get(name)! });
  const post = (action: string, body: string, headers: Record<string, string>) =>
    fetch(`${base}/api/conversations/N1/${action}`, { method: "POST", body, headers });

  assert.equal((await signIn("Asha", "wrong")).status, 401);
  assert.equal((await signIn(" ")).status, 400);
  // No guest password is set, so an empty one gets nobody in.
  assert.equal((await signIn("Asha", "")).status, 401);
  const forged = sign("Asha").Cookie.replace(/=[^.]+/, `=${Buffer.from('{"name":"Asha","guest":false,"until":9e15}').toString("base64url")}`);
  for (const headers of [{}, { Cookie: forged }, { Cookie: "ndr_session=a.b" }] as Record<string, string>[]) {
    for (const path of ["/api/conversations", "/api/conversations/N1", "/api/links/N1/copied"]) {
      assert.equal((await fetch(base + path, { headers })).status, 401, path);
    }
    const page = await fetch(`${base}/desk`, { headers, redirect: "manual" });
    assert.deepEqual([page.status, page.headers.get("location")], [303, "/"]);
  }
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await post("take-over", "{}", json)).status, 401);
  assert.equal(desk.get("N1")!.takenBy, null);

  assert.equal((await fetch(`${base}/desk`, { headers: sign("आशा") })).status, 200);
  assert.equal((await post("take-over", "{}", { ...sign("आशा"), "Content-Type": "text/plain" })).status, 415);
  assert.equal((await post("take-over", "{}", { ...sign("आशा"), ...json })).status, 200);
  assert.equal(desk.get("N1")!.takenBy, "आशा");
  assert.equal((await post("reply", '{"text":"Hi"}', { ...sign("Ravi"), ...json })).status, 409);
  assert.equal((await post("reply", '{"text":5}', { ...sign("आशा"), ...json })).status, 409);
  assert.equal((await post("reply", "nope", { ...sign("आशा"), ...json })).status, 400);
  assert.equal((await post("reply", `{"text":"${"x".repeat(20_000)}"}`, { ...sign("आशा"), ...json })).status, 413);
  assert.equal((await post("finish", '{"result":"other"}', { ...sign("आशा"), ...json })).status, 400);
  assert.equal((await post("explode", "{}", { ...sign("आशा"), ...json })).status, 404);
  for (const path of ["/api/conversations/none", "/api/conversations/%E0%A4%A", "/constructor", "/api/conversations/N1/take-over"]) {
    assert.equal((await fetch(base + path, { headers: sign("Asha") })).status, 404, path);
  }
  const list = async (query: string) => (await (await fetch(`${base}/api/conversations?${query}`, { headers: sign("Asha") })).json()) as { total: number };
  assert.equal((await list("filter=desk")).total, 1);
  assert.equal((await list("filter=open")).total, 0);
  assert.equal((await list("search=awb-n1")).total, 1);
  assert.equal((await list("search=zzz")).total, 0);
});

test("a booking that may not be saved stays with the desk after STOP", async (t) => {
  const s = setup(t);
  const desk = s.start();
  desk.open(testEvent("N1", NR));
  s.tms.failing.add("reattempt");
  await desk.receive("N1", "tomorrow evening");
  await desk.receive("N1", "yes");
  await desk.receive("N1", "STOP");
  const c = desk.get("N1")!;
  assert.deepEqual([c.stage, c.opsReason, c.pending?.kind, needsDesk(c)], ["opted_out", "reattempt_not_saved", "reattempt", true]);
  await desk.act("N1", checkedInTms);
  assert.equal(needsDesk(c), false);
  await assert.rejects(desk.act("N1", checkedInTms), /nothing left/);
});

test("guests get in with one click and can do everything the desk can", async (t) => {
  const desk = setup(t).start();
  desk.open(testEvent("N1", NR));
  const password = "a-long-test-password";
  // Too short, so guest sign-in is off instead of easy to guess.
  assert.equal(new Sessions(password, "short").describe({ headers: {} } as IncomingMessage).guests, false);
  assert.throws(() => deskScreen({ desk, password, guestPassword: password, messageCost: null, notice: null }), /must differ/);
  const screen = deskScreen({ desk, password, guestPassword: "look-around-demo", messageCost: null, notice: null });
  const server = createServer((req, res) => void screen(req, res)).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const read = async (path: string, headers: Record<string, string> = {}) => (await (await fetch(base + path, { headers })).json()) as Record<string, any>;

  const home = await read("/api/session");
  assert.deepEqual(home, { user: null, needsPassword: true, guests: true });
  assert.doesNotMatch(JSON.stringify(home), /a-long-test|look-around/);

  const reply = await post("/api/session", { name: "", asGuest: true }, { "X-Forwarded-Proto": "https" });
  assert.deepEqual(await reply.json(), {});
  const setCookie = reply.headers.get("set-cookie")!;
  assert.match(setCookie, /HttpOnly; SameSite=Lax; Secure$/);
  const guest = { Cookie: setCookie.split(";")[0]! };
  const overview = await read("/api/conversations?filter=all", guest);
  assert.match(overview.me, /^Guest \d{4}$/);
  assert.equal(overview.total, 1);
  assert.equal((await read("/api/conversations/N1", guest)).id, "N1");
  const act = async (action: string) => {
    const response = await post(`/api/conversations/N1/${action}`, { text: "Hi", result: "none" }, guest);
    assert.equal(response.status, 200, action);
    return (await response.json()) as Record<string, any>;
  };
  assert.equal((await act("take-over")).takenBy, overview.me);
  assert.equal((await act("reply")).log.at(-1).by, overview.me);
  assert.equal((await act("hand-back")).takenBy, null);
  await act("take-over");
  await act("finish");
  assert.equal(desk.get("N1")!.stage, "closed");
  // Signed out, none of this works.
  assert.equal((await post("/api/conversations/N1/take-over", {})).status, 401);
  // A guest can't pass for someone on the desk, and there are no guests unless a guest password is set.
  const named = await post("/api/session", { name: "Asha", password: "look-around-demo" });
  assert.equal((await read("/api/session", { Cookie: named.headers.get("set-cookie")!.split(";")[0]! })).user.name, "Asha (guest)");
  const noGuests = deskScreen({ desk, password, messageCost: null, notice: null });
  const closed = createServer((req, res) => void noGuests(req, res)).listen(0, "127.0.0.1");
  await new Promise((resolve) => closed.once("listening", resolve));
  t.after(() => closed.close());
  const refused = await fetch(`http://127.0.0.1:${(closed.address() as AddressInfo).port}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ asGuest: true }),
  });
  assert.equal(refused.status, 401);
  assert.match((await post("/api/session/end", {}, guest)).headers.get("set-cookie")!, /^ndr_session=; Path=\/; Max-Age=0/);
});

test("example chats fill the numbers and never reach the TMS", async () => {
  const real = new StandInTms();
  for (const name of ["messagingState", "isServiceable", "bookReattempt", "updateAddress", "switchToPrepaid", "markRto", "optOut"] as const) {
    const call = real[name].bind(real) as (...args: unknown[]) => Promise<never>;
    real[name] = async (...args: unknown[]) => {
      assert.doesNotMatch(String(args[0]), /DEMO/);
      assert.equal(clock.ago, 0, `${name} while loading the examples`);
      return call(...args);
    };
  }
  const standIn = new StandInTms();
  const clock = { ago: 0 };
  const desk = new Desk({ tms: keepSamplesOut(real, standIn, () => clock.ago > 0), opsContact: "OPS" }, () => new Date(Date.now() - clock.ago));
  await addSamples(desk, standIn, clock);
  const numbers = metrics(desk.all(), 0.8);
  assert.deepEqual([numbers.conversations, numbers.needsDesk, numbers.booked, numbers.returned, numbers.optedOut], [14, 4, 6, 1, 1]);
  assert.ok(numbers.costPerBooking! > 0 && numbers.medianMinutes! > 0);
  assert.equal(real.writes.length, 0);

  // The TMS doesn't list the examples as open, which must not close them.
  const open = desk.all().filter(({ stage }) => stage === "open").length;
  desk.open(testEvent("N1", NR));
  for (let i = 0; i < 3; i++) desk.syncOpen(new Set(["N1"]));
  assert.equal(desk.all().filter(({ stage }) => stage === "open").length, open + 1);
  assert.equal(desk.unopenedLinks().length, 4);

  // A visitor can finish an example, and real customers still go to the TMS.
  const example = desk.unopenedLinks().find(({ event }) => event.reason_code === NR)!;
  await desk.openLink(example);
  for (const id of [example.id, "N1"]) for (const text of ["day after tomorrow evening", "yes"]) await desk.receive(id, text);
  assert.equal(desk.get(example.id)!.stage, "done");
  assert.deepEqual(real.writes.map(({ key }) => key), ["N1-reattempt"]);
});
