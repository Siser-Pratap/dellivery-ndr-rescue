// Reads an Indian address out of a chat message without any network call, because
// legal does not allow addresses in third-party AI logs. Never log the input or output.
//
// When a part is unclear it is left null, so the agent asks instead of guessing.

import { END, START, words } from "../text.ts";
import { isOnlyTime, withoutTimeAtEnd } from "../when.ts";

export type AddressField = "line1" | "landmark" | "pincode";

export interface AddressDraft {
  /** House number plus street or area. Null when either seems to be absent. */
  line1: string | null;
  landmark: string | null;
  /** Well formed only. Serviceability still has to be checked with the TMS. */
  pincode: string | null;
  /** What the customer gave as a pincode when it can't be one, such as "41102". */
  rejectedPincode: string | null;
}

export const emptyDraft: AddressDraft = { line1: null, landmark: null, pincode: null, rejectedPincode: null };

export function missingFields(draft: AddressDraft): AddressField[] {
  return (["line1", "landmark", "pincode"] as const).filter((field) => draft[field] === null);
}

/** Adds a reply to what is already known. `asked` is the field the agent just asked for, if only one. */
export function applyReply(draft: AddressDraft, text: string, asked?: AddressField): AddressDraft {
  const reply = parseAddress(text, asked);
  const newPincode = reply.pincode !== null || reply.rejectedPincode !== null;
  return {
    line1: reply.line1 ?? draft.line1,
    landmark: reply.landmark ?? draft.landmark,
    pincode: newPincode ? reply.pincode : draft.pincode,
    rejectedPincode: newPincode ? reply.rejectedPincode : draft.rejectedPincode,
  };
}

const PHONE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/gu;

// Order and tracking numbers can have six digits too.
const REFERENCE = new RegExp(String.raw`${START}(?:order|awb|tracking|otp|ref)${END}(?:\s*(?:id|no|number|is|[.:#-]))*\s*[a-z]*\d+`, "giu");

const PIN_LABEL = String.raw`${START}(?:(?:pin|zip|postal)\s*-?\s*code|pin|पिन\s*कोड|पिन|பின்\s*கோடு|அஞ்சல்\s*குறியீடு)(?![\p{L}\p{M}])`;
const LABELLED_PIN = new RegExp(
  String.raw`${PIN_LABEL}(?:\s*(?:no|number|is|hai|है|[.:=-])(?![\p{L}\p{M}]))*\s*(\d{3}[ -]\d{3}(?!\d)|[\p{L}\p{N}]*\d[\p{L}\p{N}]*)?`,
  "giu",
);

const UNIT =
  "flat|house|home|plot|door|shop|room|villa|apartment|apt|unit|quarter|qtr|h\\.?\\s*no|d\\.?\\s*no|no|number|makan|ghar|" +
  "मकान|फ्लैट|फ़्लैट|प्लॉट|घर|नंबर|नं|வீட்டு|வீடு|கதவு|எண்|பிளாட்";
const UNIT_WITH_NUMBER = new RegExp(
  String.raw`${START}(?:${UNIT})${END}[\s.:#-]*(?:(?:${UNIT})${END}[\s.:#-]*)*(?:[a-z]{1,2}[\s/-]?)?\d+[a-z]?(?:[/-][a-z\d]+)*${END}`,
  "iu",
);
// Numbers that name a street or area, so "Gali No 3" is not taken for a house number.
const STREET_NUMBER = new RegExp(
  String.raw`${START}(?:gali|galli|lane|street|road|sector|block|phase|ward|floor|cross|main|stage|गली|सेक्टर|ब्लॉक|தெரு)${END}` +
    String.raw`[\s.:#-]*(?:(?:no|number|नंबर|नं|எண்)${END}[\s.:#-]*)?\d+`,
  "giu",
);
// "14", "B-17", "B 17", "12/4A", "#221", but not "2nd Cross".
const BARE_NUMBER = new RegExp(
  String.raw`^#?\s*(?:[a-z]{1,3}[/-]?|[a-z]\s)?\d+(?!(?:st|nd|rd|th)${END})[a-z]?(?:[/-][a-z\d]+)*${END}(?!\s*%)`,
  "iu",
);

const NEAR_BEFORE = words("near(?:\\s+(?:to|by))?|nearby|nr\\.?|landmark(?:\\s+is)?|लैंडमार्क|லேண்ட்மார்க்");
// These say where to look, so they stay in the landmark: "behind City Mall".
const RELATION_BEFORE = words("opposite(?:\\s+to)?|opp\\.?(?:\\s+to)?|behind|beside|next\\s+to|in\\s+front\\s+of|adjacent\\s+to");
const NEAR_AFTER = words("k[ei]\\s+(?:paas|pass|pas|nazdeek)|के\\s+(?:पास|नज़दीक|नजदीक)|அருகில்|அருகே|பக்கத்தில்");
const RELATION_AFTER = words(
  "k[ei]\\s+(?:saamne|samne|peeche|piche|bagal(?:\\s+(?:mein|me))?)|के\\s+(?:सामने|पीछे|बगल(?:\\s+में)?)|எதிரில்|எதிரே|பின்னால்",
);

// Complaints and courtesies around the address.
const CHATTER = words(
  "wrong|incorrect|missing|sorry|thanks|thank\\s+you|yes|ok|okay|correct|don'?t\\s+know|not\\s+sure|no\\s+idea|none|" +
    "galat|galti|haan|sahi\\s+hai|pata\\s+nahi|maaf|shukriya|dhanyavad|" +
    "गलत|ग़लत|माफ़|माफ|हाँ|हां|धन्यवाद|पता\\s+नहीं|मालूम\\s+नहीं|தவறு|மன்னிக்கவும்|நன்றி|ஆம்|தெரியாது",
);
// "Call 98765 43210 when you come". The phone number has already been taken out.
const CALL_NOTE = /^(?:and\s+)?(?:(?:please|pls|plz)\s+)?call(?:\s+(?:me|on|at|this|number|once|first|before|when|after|if|you|come|coming|reach|arrive|delivery|delivering|here))*[\s:.-]*$/iu;
const LEAD_IN = new RegExp(
  "^(?:(?:(?:my|the|full|new|correct|right|actual|mera|sahi|naya|pura|poora|मेरा|सही|नया|पूरा|சரியான|என்)\\s+)*" +
    `(?:address|pata|पता|முகவரி)${END}(?:\\s+(?:has\\s+|is\\s+)?changed(?:\\s+to)?|\\s+badal\\s+gaya(?:\\s+hai)?)?(?:\\s*(?:is|hai|है|[:=-])(?![\\p{L}\\p{M}]))*|(?:(?:please|pls|plz)\\s+)?(?:deliver|send)\\s+(?:it\\s+)?(?:to|at)${END}|(?:it\\s+is|it[’']?s|this\\s+is|yeh\\s+hai|यह\\s+है)${END})[\\s:,-]*`,
  "iu",
);
const FILLER_ONLY = words("is|hai|he|है|and|aur|और|it|the|please|plz|pls|bhaiya|sir|madam|ji|जी").source;
const FILLER_EDGE = new RegExp(`^(?:${FILLER_ONLY}[\\s.]*)+|(?:[\\s.]*${FILLER_ONLY})+$`, "giu");

// Words that belong to a sentence rather than an address. Finding one means the text was not understood.
const SENTENCE = words(
  "i|i'm|my|me|we|you|your|not|was|were|have|has|had|will|can|could|please|because|but|if|when|deliver|delivery|call|change|changed|" +
    "discount|refund|order|cash|rs|rupees|rupaye|days?|baje|am|pm|" +
    "nahi|nahin|mat|kya|kyun|karo|kar|tha|thi|mera|meri|mujhe|aap|bhej|" +
    "नहीं|मत|क्या|क्यों|करो|था|थी|मेरा|मेरी|मुझे|आप|இல்லை|வேண்டாம்|எனக்கு|நான்",
);

const ABBREVIATION = /(?:^|[\s,.])(?:no|h|d|opp|nr|st|dr|rd|apt|bldg|sec|mr|mrs|\p{Lu})$/iu;

export function parseAddress(text: string, asked?: AddressField): AddressDraft {
  const { rest, pincode, rejectedPincode } = takePincode(normalise(text));

  const line: string[] = [];
  const landmarks: string[] = [];
  let unclear = false;

  for (const raw of splitSegments(rest)) {
    if (CHATTER.test(raw) && !/\d/.test(raw)) continue;
    // "Come tomorrow evening" and "30 december morning" say when, not where.
    if (isOnlyTime(raw) || (CALL_NOTE.test(raw.trim()) && !/\d/.test(raw))) continue;
    const segment = tidy(withoutTimeAtEnd(raw.replace(LEAD_IN, "")));
    if (!segment) continue;

    const found = splitLandmark(segment);
    if (!found) {
      line.push(segment);
      continue;
    }
    if (found.before) line.push(found.before);
    if (found.landmark) landmarks.push(found.landmark);
  }

  // "Flat 3 Shanti Apartments SBI ATM ke paas": no way to tell where the landmark starts.
  if (line.length === 0 && asked !== "landmark" && landmarks.some(hasHouseNumber)) {
    unclear = true;
  }
  // A bare answer to "what is a landmark near you?" needs no "near".
  if (asked === "landmark" && landmarks.length === 0 && !line.some(hasHouseNumber)) {
    landmarks.push(...line.splice(0));
  }

  const landmark = landmarks.join(", ");
  return {
    line1: !unclear && isCompleteLine(line) ? line.join(", ") : null,
    landmark: !unclear && landmark && !SENTENCE.test(landmark) ? landmark : null,
    pincode,
    rejectedPincode,
  };
}

function normalise(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6))
    .replace(/[‐-―]/g, "-")
    .replace(/[\r\n]+/g, ", ")
    .replace(PHONE, " ")
    .replace(REFERENCE, (match) => match.replace(/\S*\d+$/u, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function takePincode(text: string) {
  const candidates: string[] = [];
  const take = (value: string) => {
    candidates.push(value.replace(/[ -]/g, ""));
    return " , ";
  };

  let rest = text.replace(LABELLED_PIN, (_, value?: string) => (value ? take(value) : " , "));
  rest = rest.replace(/(?<![\p{L}\p{N}/-])[1-9]\d{5}(?![\p{L}\p{N}/])/gu, take);
  rest = rest.replace(/(?<=[\p{L}\p{M}]\s?-\s?)[1-9]\d{5}(?![\p{L}\p{N}/])/gu, take);
  rest = rest.replace(/(?<=^|[,;]\s*|-\s)[1-9]\d{2}[ -]\d{3}(?=\s*(?:[,;.]|$))/gu, take);
  if (candidates.length === 0) {
    // A number on its own between commas, or a 5 or 7 digit one at the very end, is a mistyped pincode.
    rest = rest.replace(/(?<=^|[,;]\s*)\d{4,9}(?=\s*(?:[,;.]|$))/gu, take);
  }
  if (candidates.length === 0) {
    // Letters typed for digits, as in "411O38".
    rest = rest.replace(/(?<=^|[,;]\s*)(?=(?:[OIl]*\d){4})[\dOIl]{6}(?=\s*(?:[,;.]|$))/gu, take);
  }
  if (candidates.length === 0) {
    const tail = /(?<=\p{L}[\p{L}\p{M}]*[\s-]+)(?:\d{5}|\d{7})[\s.]*$/u.exec(rest);
    if (tail && !UNIT_WITH_NUMBER.test(rest.slice(Math.max(0, tail.index - 12)))) {
      take(tail[0].trim().replace(".", ""));
      rest = rest.slice(0, tail.index);
    }
  }

  const valid = [...new Set(candidates.filter((c) => /^[1-9]\d{5}$/.test(c)))];
  const invalid = candidates.filter((c) => !/^[1-9]\d{5}$/.test(c));
  return {
    rest,
    // Two different pincodes, as in "not 560037, 560038": ask rather than pick one.
    pincode: valid.length === 1 ? valid[0]! : null,
    rejectedPincode: valid.length === 0 ? (invalid[0] ?? null) : null,
  };
}

/** Splits at commas and sentence ends, but not after abbreviations such as "No." or "Opp.". */
function splitSegments(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const match of text.matchAll(/[,;।|!?]|\.(?=\s|$)/gu)) {
    if (match[0] === "." && ABBREVIATION.test(text.slice(start, match.index))) continue;
    out.push(text.slice(start, match.index));
    start = match.index + 1;
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

function splitLandmark(segment: string): { before: string; landmark: string } | null {
  const near = NEAR_BEFORE.exec(segment);
  const relation = RELATION_BEFORE.exec(segment);
  // "Landmark: opposite City Mall" has both; the first one splits, the second stays in the text.
  const first = near && (!relation || near.index < relation.index) ? near : relation;
  if (first) {
    const after = first === near ? segment.slice(near.index + near[0].length) : segment.slice(first.index);
    const text = tidy(after.replace(NEAR_AFTER, ""));
    return { before: tidy(segment.slice(0, first.index)), landmark: text === first[0] ? "" : text };
  }
  if (NEAR_AFTER.test(segment)) return { before: "", landmark: tidy(segment.replace(NEAR_AFTER, "")) };
  if (RELATION_AFTER.test(segment)) return { before: "", landmark: segment };
  return null;
}

function tidy(text: string): string {
  return text
    .replace(/^[\s.:=-]+|[\s.:=-]+$/gu, "")
    .replace(FILLER_EDGE, "")
    .replace(/^[\s.:=-]+|[\s.:=-]+$/gu, "")
    .replace(/\s+/g, " ");
}

function hasHouseNumber(segment: string): boolean {
  const text = segment.replace(STREET_NUMBER, "");
  return UNIT_WITH_NUMBER.test(text) || BARE_NUMBER.test(text);
}

/** Needs a house number and something beyond it, so "House 14" alone never replaces a full address. */
function isCompleteLine(line: string[]): boolean {
  if (!line.some(hasHouseNumber) || line.some((segment) => SENTENCE.test(segment))) return false;
  const beyond = line.join(" ").replace(UNIT_WITH_NUMBER, "").replace(BARE_NUMBER, "");
  return /\p{L}[\p{L}\p{M}]{2,}/u.test(beyond);
}
