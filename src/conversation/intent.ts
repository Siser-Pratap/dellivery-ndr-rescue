import { istDate } from "../rules/reattempt-date.ts";
import type { Slot } from "../tms/types.ts";
import { words } from "../text.ts";

export interface When {
  /** YYYY-MM-DD in IST, not yet checked against the TMS window. */
  date?: string;
  slot?: Slot;
}

/** What a message asks for. Several can be set; the flow decides what to do about it. */
export interface Intent {
  reattempt: boolean;
  prepaid: boolean;
  rto: boolean;
  notOrdered: boolean;
  when: When;
}

const RELATIVE_DAYS: [number, RegExp][] = [
  [2, words("day\\s+after(?:\\s+tomorrow|\\s+tmrw)?|parson?|परसों|நாளை\\s*மறுநாள்|நாளன்னைக்கு", "giu")],
  [1, words("tomorrow|tmrw|tomm?orow|kal|कल|நாளை(?:க்கு)?", "giu")],
  [0, words("today|tonight|aaj|आज|இன்று|இன்னைக்கு", "giu")],
];
const IN_DAYS = words("(?:in|after)\\s+(\\d)\\s+days?|(\\d)\\s+din\\s+(?:baad|mein|me)|(\\d)\\s+दिन\\s+(?:बाद|में)|(\\d)\\s+நாட்கள்\\s+கழித்து");
const NEXT_WEEK = words("next\\s+week|agle\\s+ha?fte|अगले\\s+हफ़?्ते|அடுத்த\\s+வாரம்");
const CLOCK = words("(\\d{1,2})(?:[:.]\\d{2})?\\s*([ap])\\.?m", "iu");
const WEEKDAYS = [
  "sunday|sun|itwar|ravivar|रविवार|इतवार|ஞாயிறு|ஞாயிற்றுக்கிழமை",
  "monday|mon|somwar|somvar|सोमवार|திங்கள்|திங்கட்கிழமை",
  "tuesday|tues?|mangalwar|mangalvar|मंगलवार|செவ்வாய்|செவ்வாய்க்கிழமை",
  "wednesday|wed|budhwar|budhvar|बुधवार|புதன்|புதன்கிழமை",
  "thursday|thurs?|guruwar|guruvar|गुरुवार|வியாழன்|வியாழக்கிழமை",
  "friday|fri|shukrawar|shukravar|शुक्रवार|வெள்ளி|வெள்ளிக்கிழமை",
  "saturday|sat|shaniwar|shanivar|शनिवार|சனி|சனிக்கிழமை",
].map((names) => words(names));
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const CALENDAR_DATE = words("(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*");
// "Kal" also means yesterday: "kal ghar pe nahi tha" is not a request for tomorrow.
const PAST_KAL = /(?<![\p{L}\p{M}])(?:kal|कल)(?![\p{L}\p{M}])(?=[^,.;।!?]*(?<![\p{L}\p{M}])(?:tha|thi|the|gaya|gayi|था|थी|थे|गया|गयी|गई)(?![\p{L}\p{M}]))/giu;

const SLOTS: [Slot, RegExp][] = [
  ["morning", /(?<![\p{L}\p{M}])(?:(?<!good\s)morning|subah|savere|सुबह|सवेरे|காலை(?:யில்)?)(?![\p{L}\p{M}])/iu],
  ["afternoon", /(?<![\p{L}\p{M}])(?:(?<!good\s)afternoon|noon|dopah[ae]r|दोपहर|மதியம்|மதியத்தில்|பிற்பகல்)(?![\p{L}\p{M}])/iu],
  ["evening", /(?<![\p{L}\p{M}])(?:(?<!good\s)evening|shaam|sham|शाम|மாலை(?:யில்)?|சாயங்காலம்)(?![\p{L}\p{M}])/iu],
];

const PREPAID = words(
  "(?<!order\\s)(?<!ordered\\s)online|upi|prepaid|g\\s?pay|google\\s+pay|phone\\s?pe|paytm|payment\\s+link|ऑनलाइन|यूपीआई|ஆன்லைன்|ஆன்லைனில்|யுபிஐ",
);
const NOT_ORDERED = words(
  "(?:never|did\\s+not|didn'?t|didnt|not|haven'?t)\\s+order(?:ed)?|order\\s+(?:hi\\s+)?nahi\\s+(?:kiya|ki|diya)|ऑर्डर\\s+(?:ही\\s+)?नहीं\\s+(?:किया|की|दिया)|ஆர்டர்\\s+செய்யவில்லை|ஆர்டர்\\s+பண்ணல",
);
const RTO = words(
  "cancel|return\\s+(?:it|this|the|my|order|karo|kar\\s+do)|send\\s+it\\s+back|take\\s+it\\s+back|(?:do\\s+not|don'?t|dont)\\s+want|no\\s+longer\\s+(?:want|need)|" +
    "nahi\\s+chahiye|wapas\\s+(?:le|bhej|kar|karo)|नहीं\\s+चाहिए|वापस\\s+(?:ले|भेज|कर)|रद्द|कैंसल|" +
    "வேண்டாம்|ரத்து|திருப்பி\\s+அனுப்ப[\\p{L}\\p{M}]*|ரிட்டர்ன்",
);
const RETURN_ONLY = /^\W*(?:return|wapas|वापस|refuse|rto)\W*(?:please|karo|करो)?\W*$/iu;
const KEEP_ORDER = words("(?:do\\s+not|don'?t|dont|never)\\s+(?:want\\s+to\\s+)?(?:cancel|return)|cancel\\s+(?:mat|nahi)|रद्द\\s+(?:मत|नहीं)|कैंसल\\s+(?:मत|नहीं)|ரத்து\\s+செய்யாதீர்கள்", "giu");
const REATTEMPT = words(
  "(?:re-?)?deliver(?:y)?|re-?attempt|send\\s+(?:it|again)|come\\s+again|try\\s+again|(?:i|we)\\s+(?:still\\s+)?want\\s+it|" +
    "dobara|phir\\s+se|bhej\\s*(?:do|o|dijiye|dena)|aa\\s+ja(?:o|iye|na)|le\\s+aao|haan\\s+chahiye|" +
    "दोबारा|फिर\\s+से|भेज\\s*(?:ो|िए|दो|दीजिए)|आ\\s+जा(?:ओ|इए|ना)|हाँ\\s+चाहिए|டெலிவரி|அனுப்புங்கள்|வாருங்கள்|ஆம்\\s+வேண்டும்|மீண்டும்",
);

export function readIntent(message: string, now: Date): Intent {
  const text = message.normalize("NFC").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  const notOrdered = NOT_ORDERED.test(text);
  return {
    // Without the return phrases, because "send it back" is not "send it".
    reattempt: REATTEMPT.test(text.replace(new RegExp(RTO, "giu"), " ")),
    prepaid: PREPAID.test(text),
    rto: notOrdered || RTO.test(text.replace(KEEP_ORDER, " ")) || RETURN_ONLY.test(text),
    notOrdered,
    when: readWhen(text, now),
  };
}

function readWhen(message: string, now: Date): When {
  const dates = new Set<string>();
  let text = message.replace(PAST_KAL, " ");
  for (const [days, pattern] of RELATIVE_DAYS) {
    // Removed once found, so "day after tomorrow" does not also count as "tomorrow".
    const rest = text.replace(pattern, " ");
    if (rest !== text) dates.add(istDate(now, days));
    text = rest;
  }
  const today = istDate(now);
  const weekday = new Date(today).getUTCDay();
  WEEKDAYS.forEach((pattern, day) => {
    if (pattern.test(text)) dates.add(istDate(now, (day - weekday + 7) % 7));
  });
  const inDays = IN_DAYS.exec(text)?.slice(1).find(Boolean);
  if (inDays) dates.add(istDate(now, Number(inDays)));
  if (NEXT_WEEK.test(text)) dates.add(istDate(now, 7));
  const calendar = CALENDAR_DATE.exec(text);
  if (calendar) {
    const month = MONTHS.indexOf(calendar[2]!.toLowerCase());
    const year = Number(today.slice(0, 4));
    // In December, "2 January" is next year.
    const date = [year, year + 1].map((y) => new Date(Date.UTC(y, month, Number(calendar[1])))).find((d) => {
      return d.getUTCMonth() === month && d.toISOString().slice(0, 10) >= today;
    });
    if (date) dates.add(date.toISOString().slice(0, 10));
  }
  const slots = SLOTS.filter(([, pattern]) => pattern.test(message)).map(([slot]) => slot);
  const clock = CLOCK.exec(message);
  if (clock && slots.length === 0) {
    const hour = (Number(clock[1]) % 12) + (clock[2]!.toLowerCase() === "p" ? 12 : 0);
    slots.push(hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening");
  }
  // Two different days or slots: leave it out, so the agent asks.
  return {
    ...(dates.size === 1 ? { date: [...dates][0]! } : {}),
    ...(slots.length === 1 ? { slot: slots[0]! } : {}),
  };
}

const NO = words("no|nope|nah|not|don'?t|wrong|incorrect|nahi|nahin|galat|mat|नहीं|गलत|ग़लत|मत|இல்லை|தவறு|வேண்டாம்");
const YES = "yes|yep|yeah|yup|y|correct|right|ok|okay|k|sure|confirm(?:ed)?|perfect|done|haan|han|haa|ha|ji|sahi|theek|thik|bilkul|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|ओके|ஆம்|ஆமாம்|சரி|ஓகே";
const YES_WORD = words(YES);
const YES_ONLY = new RegExp(
  `^(?:(?:${YES}|please|pls|thanks|thank|you|it|is|that|that's|thats|fine|good|go|ahead|all|sir|madam|bhai|bhaiya|hai|he|h|kar|karo|do|है|कर|दो|करो|दीजिए|धन्यवाद|நன்றி)\\s*)+$`,
  "iu",
);

/** Whether a message has a yes anywhere in it, perhaps with conditions attached. */
export const saysYes = (message: string): boolean => YES_WORD.test(message.normalize("NFC"));

/**
 * Whether a message answers a yes-or-no question. "Yes" counts only when nothing else is said:
 * "yes but call first" is null, because a yes writes to the TMS.
 */
export function readAnswer(message: string): "yes" | "no" | null {
  const text = message
    .normalize("NFC").replace(/[‘’]/g, "'").replace(/👍/gu, " yes ").replace(/[^\p{L}\p{M}\p{N}'\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (NO.test(text)) return "no";
  return YES_WORD.test(text) && YES_ONLY.test(text) ? "yes" : null;
}
