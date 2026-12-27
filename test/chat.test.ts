import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { StandInTms, testEvent } from "../src/demo/stand-in-tms.ts";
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
  for (const path of ["/api/conversations", "/api/chatter"]) {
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

test("a slow TMS update doesn't hold up the page or a STOP", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  const { token } = s.desk.link("N1")!;
  await s.say(token, "Monday evening");
  const { promise, resolve } = Promise.withResolvers<void>();
  s.tms.bookReattempt = async () => void (await promise);
  const slow = await s.say(token, "yes", "slow-message-id");
  assert.equal((slow.body as unknown as { working: boolean }).working, true);
  assert.equal(slow.body.messages.at(-1)!.text, "yes");
  // The page may send the same message again.
  await s.say(token, "yes", "slow-message-id");
  assert.equal((await s.say(token, "STOP")).body.canWrite, false);
  resolve();
  await s.desk.act("N1", () => {});
  assert.equal(s.desk.get("N1")!.log.filter(({ text }) => text === "yes").length, 1);
  assert.equal(s.desk.get("N1")!.stage, "opted_out");
});

test("STOP gets through after too many messages", async (t) => {
  const s = await setup(t);
  s.desk.open(event("N1", "9000000001"));
  const { token } = s.desk.link("N1")!;
  for (let i = 0; i < 15; i++) await s.say(token, "hello");
  assert.equal((await s.say(token, "hello")).status, 429);
  assert.equal((await s.say(token, "STOP")).body.canWrite, false);
});

test("links end after 30 days, or once the TMS closes the NDR", async (t) => {
  const s = await setup(t);
  for (const id of ["N1", "N2", "N3"]) s.desk.invite(event(id, `900000000${id[1]}`));
  const ended = async (id: string) => ((await s.call(s.desk.link(id)!.token, "")).body as unknown as { ended: boolean }).ended;
  await s.desk.openLink(s.desk.link("N2")!);

  for (let i = 0; i < 3; i++) s.desk.syncOpen(new Set());
  assert.equal(await ended("N1"), false);
  // An NDR can be missing from one sweep by accident.
  s.desk.syncOpen(new Set(["N3"]));
  assert.equal(await ended("N1"), false);
  s.desk.syncOpen(new Set(["N3"]));
  assert.equal(await ended("N1"), true);
  assert.deepEqual(s.desk.unopenedLinks().map(({ id }) => id), ["N3"]);
  await s.call(s.desk.link("N1")!.token, "/open", {});
  assert.equal(s.desk.get("N1"), undefined);
  // An opened chat stays readable, but the agent stops asking and "yes" books nothing.
  assert.equal(s.desk.get("N2")!.stage, "closed");
  assert.equal(await ended("N2"), false);
  await s.say(s.desk.link("N2")!.token, "yes");
  assert.equal(s.tms.writes.length, 0);

  s.clock.ahead = 31 * 86_400_000;
  assert.equal(await ended("N3"), true);
  assert.equal(await ended("N2"), true);
  assert.equal((await s.say(s.desk.link("N2")!.token, "hello")).status, 409);
});

test("customers without a full phone number are not stopped together", async (t) => {
  const s = await setup(t);
  for (const [id, phone] of [["N1", ""], ["N2", ""], ["N3", "XXXXXX1234"], ["N4", "XXXXXX1234"]] as const) s.desk.open(event(id, phone));
  s.desk.invite(event("N5", ""));
  for (const id of ["N1", "N3"]) await s.say(s.desk.link(id)!.token, "STOP");
  assert.deepEqual(["N1", "N2", "N3", "N4"].map((id) => s.desk.get(id)!.stage), ["opted_out", "open", "opted_out", "open"]);
  assert.equal(s.desk.unopenedLinks().length, 1);
  assert.equal(s.start().get("N2")!.stage, "open");
});

test("nobody is messaged who opted out in the TMS before this server knew them", async (t) => {
  const s = await setup(t);
  for (const [id, phone] of [["N1", "9000000001"], ["N2", "9000000001"], ["N3", "9000000003"], ["N4", "9000000004"]] as const) s.desk.invite(event(id, phone));
  s.tms.states.set("AWB-N1", "opted_out").set("AWB-N3", "closed");
  const open = (id: string) => s.call(s.desk.link(id)!.token, "/open", {});
  const signedIn = await fetch(`${s.base}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Asha", password: "a-long-test-password" }),
  });
  const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
  const copy = (id: string) =>
    fetch(`${s.base}/api/links/${id}/copied`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: "{}",
    }).then(({ status }) => status);

  assert.equal(await copy("N1"), 409);
  // N2 is the same customer's other shipment.
  for (const id of ["N1", "N2", "N3"]) assert.deepEqual((await open(id)).body.messages, [], id);
  assert.equal(s.desk.all().length, 0);
  assert.deepEqual(s.desk.unopenedLinks().map(({ id }) => id), ["N4"]);

  // When the TMS can't tell, nothing is sent and the page tries again.
  s.tms.failing.add("state");
  assert.equal((await open("N4")).status, 500);
  assert.equal(await copy("N4"), 500);
  assert.equal(s.desk.all().length, 0);
  s.tms.failing.clear();
  assert.equal(await copy("N4"), 200);
  await Promise.all([open("N4"), open("N4")]);
  assert.equal(s.desk.get("N4")!.log.length, 1);
});

test("a guest's chat link reaches that guest's demo desk only", async (t) => {
  const tms = new StandInTms();
  const desk = new Desk({ tms, opsContact: "OPS" });
  const handle = app(desk, { password: "a-long-test-password", guestPassword: "look-around-demo", messageCost: null, notice: null });
  const server = createServer((req, res) => void handle(req, res)).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (path: string, headers: Record<string, string>, body?: unknown) => {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "", body: (await response.json()) as Record<string, any> };
  };
  const guests = [];
  for (let i = 0; i < 2; i++) guests.push({ Cookie: (await send("/api/session", {}, { password: "look-around-demo" })).cookie });
  const lists = await Promise.all(guests.map((guest) => send("/api/conversations?filter=unopened", guest)));
  const [mine, theirs] = lists.map(({ body }) => body.links.find((link: { reason: string }) => link.reason === NR));
  assert.equal(mine.id, theirs.id);
  assert.notEqual(mine.token, theirs.token);

  const chat = { Authorization: `Bearer ${mine.token}` };
  await send("/api/chat/open", chat, {});
  await send("/api/chat/messages", chat, { id: "message-1", text: "day after tomorrow evening" });
  const { body } = await send("/api/chat/messages", chat, { id: "message-2", text: "yes" });
  assert.equal(body.messages.length, 5);
  const totals = await Promise.all(guests.map((guest) => send("/api/conversations?filter=all", guest)));
  assert.deepEqual(totals.map((reply) => reply.body.total), [15, 14]);
  assert.equal(desk.all().length + tms.writes.length, 0);
});
