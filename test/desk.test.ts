import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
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

test("each guest gets a demo desk of their own, and signing out ends the session", async (t) => {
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

  const reply = await post("/api/session", { name: "", password: "look-around-demo" }, { "X-Forwarded-Proto": "https" });
  const setCookie = reply.headers.get("set-cookie")!;
  assert.match(setCookie, /HttpOnly; SameSite=Lax; Secure$/);
  const guest = { Cookie: setCookie.split(";")[0]! };
  const overview = await read("/api/conversations?filter=all", guest);
  assert.deepEqual([overview.me, overview.total, overview.unopened], ["Guest", 14, 3]);
  assert.ok(overview.metrics.booked > 0 && overview.metrics.costPerBooking > 0);
  assert.match(overview.notice, /made-up customers/);
  // The real customer can't be reached, not even by guessing the number.
  assert.equal((await fetch(`${base}/api/conversations/N1`, { headers: guest })).status, 404);
  assert.equal((await post("/api/links/N1/copied", {}, guest)).status, 404);

  // Guests can act, and other guests and the real desk don't notice.
  const waiting = overview.items.find((c: { needsDesk: boolean; takenBy: string | null }) => c.needsDesk && !c.takenBy);
  assert.equal((await post(`/api/conversations/${waiting.id}/take-over`, {}, guest)).status, 200);
  const cookieOf = async (password: string) => ({
    Cookie: (await post("/api/session", { name: "Asha", password })).headers.get("set-cookie")!.split(";")[0]!,
  });
  const other = await cookieOf("look-around-demo");
  assert.equal((await read(`/api/conversations/${waiting.id}`, guest)).takenBy, "Guest");
  assert.equal((await read(`/api/conversations/${waiting.id}`, other)).takenBy, null);
  const real = await read("/api/conversations?filter=all", await cookieOf(password));
  assert.deepEqual(real.items.map((c: { id: string }) => c.id), ["N1"]);
  assert.match((await post("/api/session/end", {}, guest)).headers.get("set-cookie")!, /^ndr_session=; Path=\/; Max-Age=0/);
});
