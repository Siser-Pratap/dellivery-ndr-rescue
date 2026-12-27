// Reads delivery days and times out of a chat message, and tells them apart from addresses.

import { istDate } from "./rules/reattempt-date.ts";
import { END, START, words } from "./text.ts";
import type { Slot } from "./tms/types.ts";

export interface When {
  /** YYYY-MM-DD in IST, not yet checked against the TMS window. */
  date?: string;
  slot?: Slot;
}

export interface WhenRequest {
  wanted: When;
  /** Days and times the customer ruled out, as in "not tomorrow". */
  ruledOut: { dates: string[]; slots: Slot[] };
  /** "Any time", "whenever". */
  flexible: boolean;
}

const RELATIVE_DAYS: [number, RegExp][] = [
  [2, words("day\\s+after(?:\\s+(?:tom+or+ow|tmrw))?|parson?|परसों|நாளை\\s*மறுநாள்|நாளன்னைக்கு", "giu")],
  [1, words("tom+or+ow|tmrw|tmr|2mrw|2moro|kal|कल|நாளை(?:க்கு)?|naalai(?:kku)?|nalaikku", "giu")],
  [0, words("today|tonight|aaj|आज|இன்று|இன்னைக்கு|innaikku", "giu")],
];
const NOW = words("(?:right\\s+)?now|right\\s+away|asap|immediately|abhi|अभी|இப்போது|இப்பவே|உடனே", "giu");
const IN_DAYS = words("(?:in|after)\\s+(\\d)\\s+days?|(\\d)\\s+din\\s+(?:ke\\s+)?(?:baad|mein|me)|(\\d)\\s+दिन\\s+(?:के\\s+)?(?:बाद|में)|(\\d)\\s+நாட்கள்\\s+கழித்து", "giu");
const NEXT = "next|agle|अगले|அடுத்த";
const NEXT_WEEK = words("next\\s+week|agle\\s+ha?fte|अगले\\s+हफ़?्ते|அடுத்த\\s+வாரம்", "giu");
const WEEKDAYS = [
  "sunday|sun|itwar|ravivar|रविवार|इतवार|ஞாயிறு|ஞாயிற்றுக்கிழமை",
  "monday|mon|somwar|somvar|सोमवार|திங்கள்|திங்கட்கிழமை",
  "tuesday|tues?|mangalwar|mangalvar|मंगलवार|செவ்வாய்|செவ்வாய்க்கிழமை",
  "wednesday|wed|budhwar|budhvar|बुधवार|புதன்|புதன்கிழமை",
  "thursday|thurs?|guruwar|guruvar|गुरुवार|வியாழன்|வியாழக்கிழமை",
  "friday|fri|shukrawar|shukravar|शुक्रवार|வெள்ளி|வெள்ளிக்கிழமை",
  "saturday|sat|shaniwar|shanivar|शनिवार|சனி|சனிக்கிழமை",
].map((names) => words(`((?:${NEXT})\\s+)?(?:${names})`, "giu"));

const MONTHS = [
  "jan(?:uary)?|जनवरी|ஜனவரி", "feb(?:ruary)?|फ़रवरी|फरवरी|பிப்ரவரி", "mar(?:ch)?|मार्च|மார்ச்", "apr(?:il)?|अप्रैल|ஏப்ரல்", "may|मई|மே", "june?|जून|ஜூன்",
  "july?|जुलाई|ஜூலை", "aug(?:ust)?|अगस्त|ஆகஸ்ட்", "sept?(?:ember)?|सितंबर|செப்டம்பர்", "oct(?:ober)?|अक्टूबर|அக்டோபர்", "nov(?:ember)?|नवंबर|நவம்பர்", "dec(?:ember)?|दिसंबर|டிசம்பர்",
];
const MONTH = MONTHS.join("|");
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const DAY_MONTH = words(`${DAY}\\s*(?:of\\s+)?(${MONTH})`, "giu");
const MONTH_DAY = words(`(${MONTH})\\s+${DAY}`, "giu");
const DAY_NUMBER = words("(\\d{1,2})(?:\\s*(?:tare?e?kh|तारीख|ஆம்\\s+தேதி|தேதி)|(?:st|nd|rd|th))", "giu");
// These look like house numbers too, so they count only where nothing but a time is mentioned.
const SLASHED = /(?<![\p{L}\p{M}\p{N}/-])(\d{1,2})[/-](\d{1,2})(?![\p{L}\p{M}\p{N}/-])/gu;

const SLOTS: [Slot, RegExp][] = [
  ["morning", new RegExp(`${START}(?:(?<!good\\s)morn(?:in)?g?|subah|savere|सुबह|सवेरे|காலை(?:யில்)?|kaalai)${END}`, "giu")],
  ["afternoon", new RegExp(`${START}(?:(?<!good\\s)after\\s?noon|noon|dopah[ae]r|दोपहर|மதியம்|மதியத்தில்|பிற்பகல்|madh?iyam)${END}`, "giu")],
  ["evening", new RegExp(`${START}(?:(?<!good\\s)eve|eve?n?in?g|evng|shaam|sham|शाम|மாலை(?:யில்)?|சாயங்காலம்|maalai|saayangalam)${END}`, "giu")],
];
const CLOCK = words("(\\d{1,2})(?:[:.]\\d{2})?\\s*(?:([ap])\\.?m|baje|bje|बजे|o'?\\s?clock|மணி(?:க்கு)?)", "giu");
const ANY_TIME = words(
  "any\\s?time|any\\s+day|when\\s?ever|kabhi\\s+bhi|kisi\\s+bhi\\s+(?:din|time|samay)|कभी\\s+भी|किसी\\s+भी\\s+(?:दिन|समय)|எப்போது\\s+வேண்டுமானாலும்|எப்ப\\s+வேணாலும்",
  "giu",
);

// "Kal" also means yesterday: "kal ghar pe nahi tha" is not a request for tomorrow.
const PAST_KAL = /(?<![\p{L}\p{M}])(?:kal|कल)(?![\p{L}\p{M}])(?=[^,.;।!?]*(?<![\p{L}\p{M}])(?:tha|thi|the|gaya|gayi|था|थी|थे|गया|गयी|गई)(?![\p{L}\p{M}]))/giu;

const PATTERNS = [
  DAY_MONTH, MONTH_DAY, IN_DAYS, NEXT_WEEK, ...RELATIVE_DAYS.map(([, pattern]) => pattern), NOW, ...WEEKDAYS, CLOCK,
  ...SLOTS.map(([, pattern]) => pattern), ANY_TIME, DAY_NUMBER,
];
// What people put around a time: "please come on Friday after 6".
const AROUND = words(
  "(?:after|before|by|around|at|till|until|from)\\s+\\d{1,2}|on|at|in|the|by|for|to|after|before|around|about|from|till|until|between|and|or|come|deliver|delivery|it|please|pls|plz|" +
    "you|can|send|make|change|again|then|only|this|next|ok|okay|time|ko|mein|me|pe|par|tak|ke|baad|pehle|aana|aao|aa|jao|jaana|aaiye|aaiyega|bhejo|bhej|do|dena|dijiye|karo|kar|karna|theek|thik|hai|" +
    "को|में|के|बाद|पहले|आना|आओ|आइए|आ|जाओ|जाना|भेजो|भेज|दो|देना|दीजिए|तक|ही|ठीक|है|அன்று|வாருங்கள்|வாங்க|அனுப்புங்கள்|பிறகு",
  "giu",
);

function normalise(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[‘’]/g, "'")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6));
}

/** The message without its days and times. */
export function withoutTimes(text: string): string {
  return PATTERNS.reduce((rest, pattern) => rest.replace(pattern, " "), normalise(text));
}

/** Whether part of a message only says when to come, such as "30 december morning". */
export function isOnlyTime(text: string): boolean {
  const before = normalise(text).replace(SLASHED, (match, day, month) => (day <= 31 && month >= 1 && month <= 12 ? " " : match));
  const rest = withoutTimes(before);
  return (rest !== normalise(text) || new RegExp(AROUND, "iu").test(text) && /\d/.test(text) && !/\d/.test(text.replace(AROUND, " "))) && !/[\p{L}\p{N}]/u.test(rest.replace(AROUND, " "));
}

const TIME_TAIL = new RegExp(
  `(?:[\\s-]+(?:please|pls|deliver(?:\\s+it)?|come|send(?:\\s+it)?|on|at|by|in\\s+the|${NEXT}))*[\\s-]+(?:` +
    [...RELATIVE_DAYS.map(([, p]) => p), DAY_MONTH, CLOCK, ...SLOTS.map(([, p]) => p)].map((p) => p.source).join("|") +
    ")(?:\\s+(?:ko|mein|me|को|में|please|pls|aana|aao|आना|bhejo|भेजो))*$",
  "iu",
);

/** Cuts a time off the end of an address: "House 9 Gandhi Road tomorrow evening". */
export function withoutTimeAtEnd(text: string): string {
  for (let rest = text; ; ) {
    const shorter = rest.replace(TIME_TAIL, "");
    if (shorter === rest) return rest;
    rest = shorter;
  }
}

export function readWhen(message: string, now: Date): WhenRequest {
  const wantedDates = new Set<string>();
  const wantedSlots = new Set<Slot>();
  const ruledOut: WhenRequest["ruledOut"] = { dates: [], slots: [] };
  let flexible = false;
  let rightNow = false;

  for (const { text, negative } of clauses(normalise(message).replace(PAST_KAL, " "))) {
    const dates = readDates(text, now);
    const slots = readSlots(text);
    if (negative) {
      ruledOut.dates.push(...dates);
      ruledOut.slots.push(...slots);
    } else {
      dates.forEach((date) => wantedDates.add(date));
      slots.forEach((slot) => wantedSlots.add(slot));
      if (new RegExp(ANY_TIME, "iu").test(text)) flexible = true;
      if (new RegExp(NOW, "iu").test(text)) rightNow = true;
    }
  }
  // "Cash is ready now, come tomorrow" is about tomorrow.
  if (rightNow && wantedDates.size === 0) wantedDates.add(istDate(now));
  // Two different days or slots: leave it out, so the agent asks.
  const [date] = wantedDates;
  const [slot] = wantedSlots;
  return {
    wanted: { ...(date && wantedDates.size === 1 && { date }), ...(slot && wantedSlots.size === 1 && { slot }) },
    ruledOut,
    flexible,
  };
}

// Refusals that follow the day, so the message is cut after them: "kal nahi, parso", "tomorrow won't work".
const REFUSED_BEFORE = words(
  "(?:not|n't|cannot|can't|wont|won't|doesn't|doesnt|isn't)\\s+(?:be\\s+)?(?:possible|work|working|good|ok|okay|convenient|suitable|suit)(?:\\s+(?:for\\s+)?me)?|" +
    "nahi|nahin|mat|नहीं|मत|வேண்டாம்|முடியாது|இல்லை",
  "giu",
);
// Refusals that come first: "I won't be home tomorrow", "don't come tomorrow", "any day except Friday".
const REFUSED = words(
  "(?<!(?:was|were|did|have|has|had|why\\s+do)\\s)not|won't|wont|can't|cant|cannot|isn't|(?<!why\\s)don't|(?<!why\\s)dont|never|unavailable|busy|except|other\\s+than|apart\\s+from|" +
    "out\\s+of\\s+(?:town|station)|away|nahi|nahin|mat|नहीं|मत|வேண்டாம்|முடியாது|இல்லை",
);
// "I won't be home until evening" asks for the evening.
const NOT_UNTIL = words("until|till|before|unless|se\\s+pehle|tak|से\\s+पहले|तक");
const CLAUSE_END = new RegExp(
  `[,.;।|!?\\n]+|${START}(?:but|so|instead|then|please|lekin|magar|isliye|लेकिन|मगर|इसलिए|ஆனால்)${END}|` +
    `${START}(?<!(?:not|don't|dont|never|can't|cant|cannot|won't|wont|to|can|you|and)\\s)(?=(?:come|deliver|make\\s+it|any\\s?time|any\\s+day|except|other\\s+than|apart\\s+from)${END})`,
  "giu",
);
// The day can still follow the refusal: "nahi aa sakta kal", "mat aana kal".
const DAY_FOLLOWS = /^\s*(?:aa\s+(?:sak|pa)|aana|aao|aaiye|rah(?:unga|ungi|enge)|mil(?:unga|ungi|enge)|आ\s+(?:सक|पा)|आना|आओ|रह(?:ूँगा|ूंगा|ूँगी|ूंगी)|மிल)/iu;

/** Cuts a message into parts that each either ask for a time or rule one out. */
function clauses(message: string): { text: string; negative: boolean }[] {
  const out: { text: string; negative: boolean }[] = [];
  for (const clause of message.split(CLAUSE_END)) {
    if (!clause?.trim()) continue;
    if (NOT_UNTIL.test(clause)) {
      out.push({ text: clause, negative: false });
      continue;
    }
    let start = 0;
    let carried = false;
    for (const match of clause.matchAll(REFUSED_BEFORE)) {
      const end = match.index + match[0].length;
      const text = clause.slice(start, end);
      const mentionsTime = withoutTimes(text) !== text;
      out.push({ text, negative: true });
      carried = !mentionsTime && (/\s/.test(match[0]) || DAY_FOLLOWS.test(clause.slice(end)));
      start = end;
    }
    const rest = clause.slice(start);
    out.push({ text: rest, negative: carried || REFUSED.test(rest) });
  }
  return out;
}

function readDates(message: string, now: Date): Set<string> {
  const dates = new Set<string>();
  const today = istDate(now);
  let text = message;
  const take = (pattern: RegExp, read: (match: RegExpMatchArray) => string | undefined) => {
    // Removed once read, so "day after tomorrow" does not also count as "tomorrow".
    for (const match of text.matchAll(pattern)) {
      const date = read(match);
      if (date) dates.add(date);
    }
    text = text.replace(pattern, " ");
  };

  const month = (name: string) => MONTHS.findIndex((names) => new RegExp(`^(?:${names})$`, "iu").test(name));
  if (isOnlyTime(message)) {
    take(SLASHED, ([, day, number]) => nextCalendarDate(Number(day), Number(number) - 1, today));
  }
  take(DAY_MONTH, ([, day, name]) => nextCalendarDate(Number(day), month(name!), today));
  take(MONTH_DAY, ([, name, day]) => nextCalendarDate(Number(day), month(name!), today));
  take(IN_DAYS, (match) => istDate(now, Number(match.slice(1).find(Boolean))));
  take(NEXT_WEEK, () => istDate(now, 7));
  for (const [days, pattern] of RELATIVE_DAYS) take(pattern, () => istDate(now, days));
  const weekday = new Date(today).getUTCDay();
  WEEKDAYS.forEach((pattern, day) => {
    // On a Monday, "Monday" is today but "next Monday" is a week away.
    take(pattern, ([, next]) => istDate(now, (day - weekday + 7) % 7 || (next ? 7 : 0)));
  });
  // "2nd Cross" is a street, so a day number needs "on", "to" or nothing else around it.
  if (isOnlyTime(message) || words("(?:on|to|by|for)\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)(?!\\s+(?:cross|floor|street|main|road|lane|block|phase|stage|avenue|sector))").test(message)) {
    take(DAY_NUMBER, ([, day]) => {
      const thisMonth = Number(today.slice(5, 7)) - 1;
      return [thisMonth, (thisMonth + 1) % 12].map((m) => nextCalendarDate(Number(day), m, today)).filter((date) => date !== undefined).toSorted()[0];
    });
  }
  return dates;
}

/** The next time this day comes round: in December, "2 January" is next year. Undefined for "31 February". */
function nextCalendarDate(day: number, month: number, today: string): string | undefined {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const date = new Date(Date.UTC(y, month, day));
    const text = date.toISOString().slice(0, 10);
    if (date.getUTCMonth() === month && date.getUTCDate() === day && text >= today) return text;
  }
  return undefined;
}

function readSlots(text: string): Slot[] {
  const slots = SLOTS.filter(([, pattern]) => text.replace(pattern, "") !== text).map(([slot]) => slot);
  if (slots.length) return slots;
  const found = new Set<Slot>();
  for (const [, digits, half] of text.matchAll(CLOCK)) {
    const hour = Number(digits);
    if (half) {
      const hours = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
      found.add(hours < 12 ? "morning" : hours < 17 ? "afternoon" : "evening");
    } else if (hour === 10 || hour === 11) found.add("morning");
    else if (hour === 12 || (hour >= 1 && hour <= 4)) found.add("afternoon");
    else if (hour === 5 || hour === 6) found.add("evening");
    // "8 baje" could be either end of the day, so the agent asks.
  }
  return [...found];
}
