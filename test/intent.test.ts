import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmsReattempt, isCourtesy, readIntent } from "../src/conversation/intent.ts";
import { detectLanguage } from "../src/conversation/language.ts";

const MONDAY = new Date("2026-12-28T10:00:00+05:30");
const TUE = "2026-12-29";
const WED = "2026-12-30";
const read = (message: string) => readIntent(message, MONDAY);

const times: Record<string, [date: string | undefined, slot: string | undefined]> = {
  "30 december morning": [WED, "morning"],
  "30 december": [WED, undefined],
  "30 dec shaam": [WED, "evening"],
  "dec 30 evening": [WED, "evening"],
  "30 तारीख शाम": [WED, "evening"],
  "30/12 evening": [WED, "evening"],
  "30th evening": [WED, "evening"],
  "change to 30th": [WED, undefined],
  "2 din baad": [WED, undefined],
  "10 january evening": ["2027-01-10", "evening"],
  "31 february": [undefined, undefined],
  monday: ["2026-12-28", undefined],
  "next monday": ["2027-01-04", undefined],
  now: ["2026-12-28", undefined],
  "cash ready now, come tomorrow evening": [TUE, "evening"],
  "tomorow evning": [TUE, "evening"],
  "tmrw eve": [TUE, "evening"],
  "naalai maalai": [TUE, "evening"],
  // Only the part that isn't refused counts.
  "I won't be home tomorrow evening": [undefined, undefined],
  "not tomorrow": [undefined, undefined],
  "tomorrow evening won't work": [undefined, undefined],
  "can't do evening tomorrow": [undefined, undefined],
  "don't come tomorrow evening": [undefined, undefined],
  "yes but not tomorrow": [undefined, undefined],
  "kal shaam ko nahi": [undefined, undefined],
  "कल शाम को नहीं": [undefined, undefined],
  "mat aana kal": [undefined, undefined],
  "except tomorrow any day morning": [undefined, "morning"],
  "kal nahi parso shaam": [WED, "evening"],
  "not tomorrow, day after": [WED, undefined],
  "tomorrow is not possible, wednesday morning": [WED, "morning"],
  "morning not possible, tomorrow evening": [TUE, "evening"],
  // A no to something else leaves the time alone.
  "nahi, kal subah": [TUE, "morning"],
  "why don't you come tomorrow evening": [TUE, "evening"],
  "I am not at home, come tomorrow evening": [TUE, "evening"],
  "not home until evening tomorrow": [TUE, "evening"],
};
for (const [message, [date, slot]] of Object.entries(times)) {
  test(`reads the time in "${message}"`, () => {
    const { when } = read(message);
    assert.deepEqual([when.date, when.slot], [date, slot]);
  });
}

test("notices a wrong or new address", () => {
  for (const message of [
    "my address is wrong", "I have moved to a new house", "deliver to my office instead", "address change karna hai",
    "mera address galat hai", "मेरा पता गलत है",
  ]) assert.equal(read(message).newAddress, true, message);
  for (const message of ["address is correct", "address is not wrong", "come tomorrow evening", "wrong time"]) {
    assert.equal(read(message).newAddress, false, message);
  }
});

test("a yes that repeats the offer confirms it, and any other yes doesn't", () => {
  const offer = { date: TUE, slot: "evening" };
  const confirms = (message: string) => confirmsReattempt(message, offer, read(message));
  for (const message of ["yes", "yess", "yes please deliver it", "yes, deliver tomorrow evening", "ஆமா", "seri", "aama"]) {
    assert.equal(confirms(message), true, message);
  }
  for (const message of ["yes tomorrow morning", "yes but not tomorrow", "yes but call me first", "yes but my address is wrong", "tomorrow evening", "yes return it"]) {
    assert.equal(confirms(message), false, message);
  }
});

test("tells thanks from messages that need someone", () => {
  for (const message of ["thank you", "ok thanks", "धन्यवाद", "👍", "நன்றி"]) assert.equal(isCourtesy(message), true, message);
  for (const message of ["thanks but it arrived broken", "kab aayega?", "no", "?"]) assert.equal(isCourtesy(message), false, message);
});

test("short English messages are read as English", () => {
  for (const message of ["friday", "on wednesday", "at 7pm", "return", "tmrw eve", "tomorow evning"]) assert.equal(detectLanguage(message), "en", message);
  assert.equal(detectLanguage("kal shaam"), "hinglish");
  assert.equal(detectLanguage("order cancel kar do"), "hinglish");
});
