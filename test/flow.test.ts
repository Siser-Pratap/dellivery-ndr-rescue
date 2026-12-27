import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { runEval, samplesFile } from "../scripts/eval.ts";
import { StandInTms, testEvent } from "../src/demo/stand-in-tms.ts";
import { Desk } from "../src/conversation/desk.ts";

// 2026-12-25 is a Friday.
function setup(reason: string, city = "Pune", start = "2026-12-25T14:00:00+05:30") {
  const tms = new StandInTms();
  let time = Date.parse(start);
  const desk = new Desk({ tms, opsContact: "OPS-CONTACT" }, () => new Date(time));
  const opening = desk.open(testEvent("N1", reason, city));
  return {
    tms,
    desk,
    opening,
    conversation: desk.get("N1")!,
    written: () => tms.writes.map(({ action, body }) => ({ action, ...(body as object) })),
    wait: (hours: number) => void (time += hours * 3_600_000),
    async says(...messages: string[]) {
      let reply: string | null = null;
      for (const message of messages) reply = await desk.receive("N1", message);
      return reply;
    },
  };
}
const NR = "CUSTOMER_NOT_REACHABLE";
const ADDRESS = "House 9, Gandhi Road, near SBI ATM, 411021";
const address = { action: "address", line1: "House 9, Gandhi Road", landmark: "SBI ATM", city: "Pune", pincode: "411021" };

test("nothing is written before a plain yes", async () => {
  const s = setup(NR);
  await s.says("tomorrow", "evening", "yes but call me first", "maybe");
  assert.deepEqual(s.written(), []);
});

test("two yeses at once book one re-attempt", async () => {
  const s = setup(NR);
  await s.says("tomorrow evening");
  await Promise.all([s.says("yes"), s.says("yes"), s.says("yes")]);
  assert.deepEqual(s.written(), [{ action: "reattempt", date: "2026-12-26", slot: "evening" }]);
});

test("a Sunday or a time that has passed is replaced and confirmed again", async () => {
  for (const [ask, date, slot] of [
    ["Sunday evening", "2026-12-28", "evening"],
    ["parso shaam", "2026-12-28", "evening"],
    ["today morning", "2026-12-26", "morning"],
    ["next week, after 5 pm", "2026-12-28", "evening"],
  ] as const) {
    const s = setup(NR);
    await s.says(ask);
    assert.deepEqual(s.written(), []);
    await s.says("ok");
    assert.deepEqual(s.written(), [{ action: "reattempt", date, slot }], ask);
  }
});

test("a yes that comes after the slot has passed is not booked", async () => {
  const s = setup(NR);
  await s.says("today evening");
  s.wait(8);
  assert.match((await s.says("yes"))!, /Saturday, 26 December/);
  assert.deepEqual(s.written(), []);
});

test("an address is collected piece by piece, then a slot is offered", async () => {
  const s = setup("ADDRESS_ISSUE");
  assert.match((await s.says("House 9, Gandhi Road"))!, /well-known place/);
  assert.match((await s.says("SBI ATM"))!, /pincode/);
  assert.match((await s.says("41102"))!, /41102 isn't a valid/);
  assert.match((await s.says("411999"))!, /don't deliver to 411999/);
  await s.says("411021", "yes");
  assert.deepEqual(s.written(), [address]);
  await s.says("tomorrow evening", "yes");
  assert.equal(s.written().length, 2);
  assert.equal(s.conversation.stage, "done");
});

test("one part of a proposed address can be corrected", async () => {
  const s = setup("ADDRESS_ISSUE");
  assert.match((await s.says(ADDRESS, "no"))!, /What should we change/);
  await s.says("landmark is Big Bazaar", "yes");
  assert.deepEqual(s.written(), [{ ...address, landmark: "Big Bazaar" }]);
});

test("a changed address is picked up whatever the failure reason", async () => {
  const s = setup(NR);
  await s.says(`My address changed: ${ADDRESS}`, "yes");
  assert.deepEqual(s.written(), [address]);
});

test("a pincode in another region goes to the desk, because the city is unknown", async () => {
  const s = setup("ADDRESS_ISSUE");
  await s.says("House 9, Gandhi Road, near SBI ATM, 560038");
  assert.equal(s.conversation.opsReason, "different_city");
  assert.deepEqual(s.written(), []);
});

test("a prepaid switch keeps the day the customer gave", async () => {
  const s = setup("COD_NOT_READY");
  await s.says("UPI se de dunga, kal subah bhejo", "haan", "haan");
  assert.deepEqual(s.written(), [{ action: "prepaid" }, { action: "reattempt", date: "2026-12-26", slot: "morning" }]);
});

test("a mixed cancel and deliver message is not taken as a return", async () => {
  const s = setup(NR);
  assert.match((await s.says("cancel it or come tomorrow"))!, /again, or return/);
  await s.says("yes");
  assert.deepEqual(s.written(), []);
});

test("a discount demand drops the earlier request, so the next yes writes nothing", async () => {
  const s = setup(NR);
  await s.says("tomorrow evening", "10% off?", "yes");
  assert.deepEqual(s.written(), []);
});

test("STOP works at every stage and silences the agent for good", async () => {
  for (const before of [[], ["tomorrow evening", "yes"], ["blah", "blah"], ["you idiots"]]) {
    const s = setup(NR);
    await s.says(...before);
    assert.notEqual(await s.says("STOP"), null);
    assert.equal(s.written().at(-1)?.action, "opt_out");
    assert.equal(await s.says("tomorrow evening"), null);
    s.wait(48);
    assert.equal(await s.desk.checkSilence("N1"), null);
  }
});

test("STOP is honoured even when the TMS can't save it", async () => {
  const s = setup(NR);
  s.tms.failing.add("opt_out");
  await s.says("STOP");
  assert.equal(await s.says("hello"), null);
  assert.equal(s.conversation.stage, "opted_out");
  assert.equal(s.conversation.opsReason, "opt_out_not_saved");
});

test("a failed write is never reported as done", async () => {
  const s = setup(NR);
  s.tms.failing.add("reattempt");
  assert.match((await s.says("tomorrow evening", "yes"))!, /Our team/);
  assert.equal(s.conversation.opsReason, "reattempt_not_saved");
  assert.equal(s.conversation.pending?.kind, "reattempt");
});

test("a change after booking goes to the desk instead of booking twice", async () => {
  const s = setup(NR);
  await s.says("tomorrow evening", "yes", "actually make it Monday morning");
  assert.equal(s.written().length, 1);
  assert.equal(s.conversation.stage, "ops");
});

test("one reminder, then the desk", async () => {
  const s = setup(NR);
  assert.equal(await s.desk.checkSilence("N1"), null);
  s.wait(1);
  assert.match((await s.desk.checkSilence("N1"))!, /reminder/);
  assert.equal(await s.desk.checkSilence("N1"), null);
  s.wait(1);
  assert.equal(await s.desk.checkSilence("N1"), null);
  assert.equal(s.conversation.opsReason, "no_reply");
});

test("opens in the city's language and follows the customer's", async () => {
  const s = setup(NR, "Chennai");
  assert.match(s.opening!, /வணக்கம்/);
  assert.match((await s.says("tomorrow evening please"))!, /Is that correct/);
  assert.match((await s.says("nahi, kal subah"))!, /Kya yeh sahi hai/);
});

test("the same NDR never opens two conversations", () => {
  const s = setup(NR);
  assert.equal(s.desk.open(testEvent("N1", NR)), null);
});

test("no mix of day, slot and weekday ever books a Sunday or outside the window", async () => {
  for (let day = 21; day <= 27; day++) {
    for (const ask of ["today", "tomorrow", "day after tomorrow", "in 3 days", "sunday", "next week"]) {
      for (const slot of ["morning", "afternoon", "evening"]) {
        const s = setup(NR, "Pune", `2026-12-${day}T18:00:00+05:30`);
        await s.says(`${ask} ${slot}`, "yes");
        const [write] = s.written() as unknown as { date: string }[];
        const ahead = (Date.parse(write!.date) - Date.parse(`2026-12-${day}`)) / 86_400_000;
        assert.notEqual(new Date(write!.date).getUTCDay(), 0);
        assert.ok(ahead >= 0 && ahead <= 3, `${ask} on ${day}: ${write!.date}`);
      }
    }
  }
});

test("matches the gold outcome of all 300 samples", { skip: !existsSync(samplesFile) && "no pilot pack" }, async () => {
  const results = await runEval();
  assert.equal(results.length, 300);
  assert.deepEqual(results.filter((result) => result.problem), []);
});

test("a date is booked, never saved as an address", async () => {
  for (const reason of [NR, "ADDRESS_ISSUE"]) {
    const s = setup(reason, "Pune", "2026-12-28T10:00:00+05:30");
    await s.says("30 december morning", "yes");
    assert.deepEqual(s.written(), reason === NR ? [{ action: "reattempt", date: "2026-12-30", slot: "morning" }] : [], reason);
  }
});

test("a refused day is not offered, and the next yes doesn't book it", async () => {
  for (const refusal of ["not tomorrow", "tomorrow evening won't work", "yes but not tomorrow", "kal shaam ko nahi"]) {
    const s = setup(NR, "Pune", "2026-12-28T10:00:00+05:30");
    await s.says("tomorrow evening", refusal, "yes");
    assert.deepEqual(s.written(), [], refusal);
  }
});

test("a new date replaces the one on offer", async () => {
  const s = setup(NR, "Pune", "2026-12-28T10:00:00+05:30");
  await s.says("tomorrow evening", "change to 30th", "yes");
  assert.deepEqual(s.written(), [{ action: "reattempt", date: "2026-12-30", slot: "evening" }]);
});

test("any time gets the next open day, still confirmed first", async () => {
  for (const message of ["any time", "whenever", "any day"]) {
    const s = setup(NR);
    await s.says(message);
    assert.deepEqual(s.written(), []);
    await s.says("yes");
    assert.deepEqual(s.written(), [{ action: "reattempt", date: "2026-12-26", slot: "morning" }], message);
  }
});

test("a wrong address is asked for whatever the failure reason", async () => {
  const s = setup(NR);
  await s.says("my address is wrong", ADDRESS, "yes");
  assert.deepEqual(s.written(), [address]);
});

test("a time sent with the address is offered once the address is saved", async () => {
  const s = setup("ADDRESS_ISSUE");
  await s.says(`${ADDRESS}. Come tomorrow evening`, "yes", "yes");
  assert.deepEqual(s.written(), [address, { action: "reattempt", date: "2026-12-26", slot: "evening" }]);
});

test("after booking, thanks stays quiet and anything else goes to the desk", async () => {
  for (const [message, stage] of [
    ["thank you", "done"], ["धन्यवाद", "done"], ["wrong address", "ops"], ["please call me", "ops"], ["I will not be home", "ops"],
    ["when will it come exactly?", "ops"], ["kab aayega?", "ops"], ["the parcel arrived broken", "ops"], ["where is my refund?", "ops"],
  ] as const) {
    const s = setup(NR);
    await s.says("tomorrow evening", "yes");
    assert.equal((await s.says(message)) === null, stage === "done", message);
    assert.equal(s.conversation.stage, stage, message);
    assert.equal(s.written().length, 1);
  }
});

test("STOP doesn't wait for a slow TMS update", async () => {
  for (const fails of [false, true]) {
    const s = setup(NR);
    await s.says("tomorrow evening");
    const { promise, resolve } = Promise.withResolvers<void>();
    const book = s.tms.bookReattempt;
    s.tms.bookReattempt = async (...args) => {
      await promise;
      if (fails) throw new Error("stand-in failure");
      return book(...args);
    };
    const yes = s.says("yes");
    await new Promise((done) => setImmediate(done));
    const next = s.says("hello");
    assert.notEqual(await s.says("STOP"), null);
    assert.equal(s.conversation.stage, "opted_out");
    resolve();
    assert.deepEqual([await yes, await next], [null, null]);
    // The desk hears about a booking that failed, but not about one that worked.
    assert.equal(s.conversation.opsReason, fails ? "reattempt_not_saved" : null);
  }
});
