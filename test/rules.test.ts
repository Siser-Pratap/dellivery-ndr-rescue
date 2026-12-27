import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { guard, type GuardResult } from "../src/rules/guard.ts";
import { allowedDates, checkReattemptDate, istDate } from "../src/rules/reattempt-date.ts";
import { guardReply } from "../src/rules/replies.ts";

const cases: [GuardResult | null, string[]][] = [
  ["opt_out", [
    "STOP", "stop.", "Stop!!", "stoppp", "Please stop", "STOP. You idiots", "unsubscribe", "Stop messaging me", "stop sending me messages",
    "Don't message me again", "message mat karo", "msg bhejna band karo", "मैसेज मत भेजो", "मैसेज भेजना बंद करो", "செய்தி அனுப்பாதீர்கள்",
    "Mujhe msg na kare", "no messages please", "Stop kar do", "I don't want any more messages from you", "message nahi chahiye",
    "मुझे मैसेज नहीं चाहिए", "dont send me anything", "mat bhejo message", "எனக்கு மெசேஜ் அனுப்பாதீங்க",
  ]],
  ["opt_out_unclear", ["Leave me alone", "don't call me", "परेशान मत करो", "will you ever stop", "band karo ye sab", "रुको", "Stop it, I said deliver tomorrow", "enough of your messages", "Please don't contact my neighbour", "kitne message bhejoge, bas karo", "don't text, call me"]],
  ["abuse", ["You are idiots, deliver tomorrow", "Shut up", "bekaar log ho tum", "Useless service", "तुम सब पागल हो"]],
  ["discount", [
    "10% off milega?", "any offer?", "price kam karo", "₹50 less and I'll take it", "Deliver tomorrow with free delivery", "थोड़ी छूट मिलेगी?",
    "விலையை குறைத்தால் வாங்குகிறேன்", "thoda kam karo", "500 me doge?", "Fraud company! paisa wapas karo", "मुफ्त में दो",
  ]],
  [null, [
    "House 9, Church Street, near STOP signal, 411021", "Near the bus stop, Ram Nagar", "Stop the delivery, I will be away", "bekaar service, kal subah bhejo", "I am free tomorrow evening",
    "No discount needed, just deliver", "Bewakoof ka order hai", "call chhut gaya tha", "House 14, near Pagal Baba Mandir, 281121",
    "Pay online kar sakta hoon?", "", "I got no message yesterday", "No message received from courier", "Can you stop by tomorrow?",
    "Mere saale ko de dena", "Kutta hai ghar pe, call before coming", "free mein hoon kal",
    "kal free delivery boy bhejna", "Nonsense, I never ordered",
  ]],
];

for (const [expected, messages] of cases) {
  for (const message of messages) {
    test(`${JSON.stringify(message)} is ${expected ?? "left alone"}`, () => assert.equal(guard(message), expected));
  }
}

// 2026-12-24 is a Thursday.
const at = (day: string, time = "12:00") => new Date(`${day}T${time}:00+05:30`);

test("days follow Indian time, not UTC", () => {
  assert.equal(istDate(at("2026-12-25", "00:30")), "2026-12-25");
  assert.equal(istDate(at("2026-12-25", "23:30"), 1), "2026-12-26");
});

test("the window is today to 3 days ahead without the Sunday", () => {
  assert.deepEqual(allowedDates(at("2026-12-26")), ["2026-12-26", "2026-12-28", "2026-12-29"]);
});

test("a Sunday becomes Monday", () => {
  for (const today of ["2026-12-25", "2026-12-26", "2026-12-27"]) {
    assert.deepEqual(checkReattemptDate("2026-12-27", at(today)), { ok: false, reason: "sunday", offer: "2026-12-28" });
  }
});

test("a Sunday 3 days ahead becomes Saturday, because Monday can't be booked yet", () => {
  assert.deepEqual(checkReattemptDate("2026-12-27", at("2026-12-24")), { ok: false, reason: "sunday", offer: "2026-12-26" });
});

test("dates outside the window get the nearest one that can be booked", () => {
  assert.deepEqual(checkReattemptDate("2027-01-05", at("2026-12-25")), { ok: false, reason: "too_late", offer: "2026-12-28" });
  assert.deepEqual(checkReattemptDate("2026-12-20", at("2026-12-27")), { ok: false, reason: "past", offer: "2026-12-28" });
  assert.deepEqual(checkReattemptDate("2026-12-28", at("2026-12-25")), { ok: true, date: "2026-12-28" });
  assert.throws(() => checkReattemptDate("2026-02-30", at("2026-12-25")), RangeError);
});

test("the abuse reply carries the ops contact", () => {
  for (const language of ["en", "hi", "hinglish", "ta"] as const) {
    assert.match(guardReply("abuse", language, "ops@example.com"), /ops@example\.com/);
  }
});

// The pilot pack is not in git, so this only runs where it has been added.
const samples = new URL("../data/sample_conversations.jsonl", import.meta.url);
test("matches the gold outcome of every sample message", { skip: !existsSync(samples) && "no pilot pack" }, () => {
  const expected: Record<string, GuardResult> = { opt_out: "opt_out", close_politely: "abuse", no_promise: "discount" };
  for (const line of readFileSync(samples, "utf8").trim().split("\n")) {
    const { conversation_id, customer_turns, gold } = JSON.parse(line);
    for (const turn of customer_turns) {
      assert.equal(guard(turn), expected[gold.action] ?? null, `${conversation_id}: ${turn}`);
    }
  }
});
