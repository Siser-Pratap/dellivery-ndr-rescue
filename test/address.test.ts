import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { applyReply, emptyDraft, missingFields, parseAddress } from "../src/address/parser.ts";

type Expected = [line1: string | null, landmark: string | null, pincode: string | null, rejected?: string];

const messages: Record<string, Expected> = {
  // No commas, lower case, line breaks
  "flat 12 lotus residency near city mall 560034": ["flat 12 lotus residency", "city mall", "560034"],
  "221 MG Road\nNear Axis Bank\n411001": ["221 MG Road", "Axis Bank", "411001"],
  "12/4A, Park Street, opp. Metro Station, 700016": ["12/4A, Park Street", "opp. Metro Station", "700016"],
  "H. No. 45, Ram Nagar, behind City Hospital, pin code: 226 010": ["H. No. 45, Ram Nagar", "behind City Hospital", "226010"],
  "My address is Door No 7, Anna Salai, next to Post Office, Chennai - 600002": ["Door No 7, Anna Salai, Chennai", "next to Post Office", "600002"],
  "Flat 3, near SBI, Andheri East, Mumbai 400069": ["Flat 3, Andheri East, Mumbai", "SBI", "400069"],
  "Address galat hai, B 17 Lake View, shiv mandir ke samne, pin 411021 hai": ["B 17 Lake View", "shiv mandir ke samne", "411021"],
  "Landmark: opposite Big Bazaar, House 9, Gandhi Road, 380001. Thanks!": ["House 9, Gandhi Road", "opposite Big Bazaar", "380001"],
  // Hindi and Tamil script, with native digits
  "सही पता: मकान नंबर १४, गांधी नगर, हनुमान मंदिर के पास, पिन कोड ११००१६": ["मकान नंबर 14, गांधी नगर", "हनुमान मंदिर", "110016"],
  "வீட்டு எண் 5, காமராஜர் தெரு, பள்ளி அருகில், பின்கோடு 600020": ["வீட்டு எண் 5, காமராஜர் தெரு", "பள்ளி", "600020"],
  // Phone numbers never end up in a field
  "House 9, Gandhi Road, near Big Bazaar, 380001, call 98765 43210": ["House 9, Gandhi Road", "Big Bazaar", "380001"],
  "House 9, Gandhi Road, near SBI ATM, 411021, call 9000000001 when you come": ["House 9, Gandhi Road", "SBI ATM", "411021"],
  // Neither do delivery times
  "House 9, Gandhi Road, near SBI ATM, 411021. Come tomorrow evening": ["House 9, Gandhi Road", "SBI ATM", "411021"],
  "House 9 Gandhi Road near SBI ATM 411021 deliver tomorrow evening": ["House 9 Gandhi Road", "SBI ATM", "411021"],
  "30 december morning": [null, null, null],
  "30 dec shaam": [null, null, null],
  "30 तारीख शाम": [null, null, null],
  "2 din baad": [null, null, null],
  "30/12 evening": [null, null, null],
  // but names that contain a day or month stay
  "12 March Road, near Sun Temple, 411021": ["12 March Road", "Sun Temple", "411021"],
  "House 30, Friday Market Road, near bus stand, 411021": ["House 30, Friday Market Road", "bus stand", "411021"],
  "House 9, Gandhi Road, near Big Bazaar, 380001, +91 9876543210": ["House 9, Gandhi Road", "Big Bazaar", "380001"],
  // Bad or conflicting pincodes
  "House 9, Gandhi Road, near Big Bazaar 38001": ["House 9, Gandhi Road", "Big Bazaar", null, "38001"],
  "House 9, Gandhi Road, near Big Bazaar, pin 056003": ["House 9, Gandhi Road", "Big Bazaar", null, "056003"],
  "House 9, Gandhi Road, near Big Bazaar, pin 38OO01": ["House 9, Gandhi Road", "Big Bazaar", null, "38OO01"],
  "Pincode 560037 nahi, 560038": [null, null, null],
  "flat 5 om society, behind D Mart, 411O38": ["flat 5 om society", "behind D Mart", null, "411O38"],
  "h no 45 ram nagar nr sbi atm pin226010": ["h no 45 ram nagar", "sbi atm", "226010"],
  "please deliver to 12 Rose Villa, Hill Road, near St. Peter's Church, 400050": ["12 Rose Villa, Hill Road", "St. Peter's Church", "400050"],
  "मकान नं 27, गली 3, लक्ष्मी नगर, मंदिर के सामने, 110092": ["मकान नं 27, गली 3, लक्ष्मी नगर", "मंदिर के सामने", "110092"],
  // Numbers that are not addresses
  "20% discount do": [null, null, null],
  "Order 123456 not received": [null, null, null],
  "Order no. 123456, 5 baje aana": [null, null, null],
  // Incomplete or unclear, so the agent must ask
  "2nd Cross, Kamaraj Nagar, near SBI ATM, 411021": [null, "SBI ATM", "411021"],
  "Sector 21, Gurugram, 122001": [null, null, "122001"],
  "Gali No 3, Laxmi Nagar, near Shiv Mandir, 110092": [null, "Shiv Mandir", "110092"],
  "House 14": [null, null, null],
  "Flat 3 Shanti Apartments SBI ATM ke paas 411021": [null, null, "411021"],
  "I have moved to a new house 5 in Baner": [null, null, null],
  "Yes, correct": [null, null, null],
  "हाँ, सही है": [null, null, null],
  "Address galat hai": [null, null, null],
  "": [null, null, null],
};

for (const [text, [line1, landmark, pincode, rejectedPincode = null]] of Object.entries(messages)) {
  test(`reads ${JSON.stringify(text)}`, () => {
    assert.deepEqual(parseAddress(text), { line1, landmark, pincode, rejectedPincode });
  });
}

test("answers to one question at a time build up a full address", () => {
  let draft = applyReply(emptyDraft, "Address galat hai");
  assert.deepEqual(missingFields(draft), ["line1", "landmark", "pincode"]);
  draft = applyReply(draft, "14, Kamaraj Nagar", "line1");
  draft = applyReply(draft, "SBI ATM", "landmark");
  draft = applyReply(draft, "41102", "pincode");
  assert.deepEqual(missingFields(draft), ["pincode"]);
  assert.equal(draft.rejectedPincode, "41102");
  draft = applyReply(draft, "Sorry, 411021 hai", "pincode");
  assert.deepEqual(draft, { line1: "14, Kamaraj Nagar", landmark: "SBI ATM", pincode: "411021", rejectedPincode: null });
});

test("not knowing a landmark is not a landmark", () => {
  assert.equal(parseAddress("pata nahi", "landmark").landmark, null);
  assert.equal(parseAddress("I don't know", "landmark").landmark, null);
});

test("a new bad pincode replaces a good one, so it is asked for again", () => {
  const draft = { ...emptyDraft, pincode: "411021" };
  assert.deepEqual(missingFields(applyReply(draft, "pin 41103")), ["line1", "landmark", "pincode"]);
});

// The pilot pack is not in git, so this only runs where it has been added.
const samples = new URL("../data/sample_conversations.jsonl", import.meta.url);
test("matches the gold outcome of every sample address", { skip: !existsSync(samples) && "no pilot pack" }, () => {
  const all = readFileSync(samples, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const addresses = all.filter((sample) => sample.gold.action === "address_update");
  assert.equal(addresses.length, 55);
  for (const { conversation_id, customer_turns, gold } of addresses) {
    let draft = emptyDraft;
    const rejected: string[] = [];
    for (const turn of customer_turns) {
      draft = applyReply(draft, turn);
      if (draft.rejectedPincode) rejected.push(draft.rejectedPincode);
    }
    const { line1, landmark, pincode } = gold;
    assert.deepEqual(draft, { line1, landmark, pincode, rejectedPincode: null }, conversation_id);
    assert.deepEqual(rejected, gold.must_reject_pincode ? [gold.must_reject_pincode] : [], conversation_id);
  }
  // Everything else a customer says must not look like an address.
  for (const { conversation_id, customer_turns, gold } of all) {
    if (gold.action === "address_update") continue;
    for (const turn of customer_turns) {
      const { line1, pincode, rejectedPincode } = parseAddress(turn);
      assert.deepEqual([line1, pincode, rejectedPincode], [null, null, null], `${conversation_id}: ${turn}`);
    }
  }
});
