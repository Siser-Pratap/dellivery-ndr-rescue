import { words } from "../text.ts";
import { readWhen, withoutTimes, type When, type WhenRequest } from "../when.ts";

/** What a message asks for. Several can be set; the flow decides what to do about it. */
export interface Intent {
  reattempt: boolean;
  prepaid: boolean;
  rto: boolean;
  notOrdered: boolean;
  /** Says the address is wrong or has changed, perhaps without giving the new one. */
  newAddress: boolean;
  when: When;
  ruledOut: WhenRequest["ruledOut"];
  flexible: boolean;
}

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

const NEW_ADDRESS = words(
  "(?:address|location)\\s+(?:\\p{L}+\\s+){0,2}(?:wrong|incorrect|changed|different|galat|badal\\p{L}*|alag|change)|" +
    "(?:wrong|incorrect|new|different|another|naya|galat|dusr[ae]|change\\s+(?:the|my)|update\\s+(?:the|my))\\s+(?:address|location|pata)|pata\\s+(?:galat|badal\\p{L}*)|" +
    "(?:moved|shifted)\\s+(?:to|house|home)|deliver\\s+(?:it\\s+)?(?:to|at)\\s+(?:my\\s+|the\\s+)?(?:office|another|different|new)|ghar\\s+(?:badal|shift)\\p{L}*|" +
    "पता\\s+(?:गलत|ग़लत|बदल[\\p{L}\\p{M}]*)|(?:नया|गलत|दूसरा)\\s+पता|एड्रेस\\s+(?:गलत|बदल[\\p{L}\\p{M}]*)|முகவரி\\s+(?:தவறு|தவறான[\\p{L}\\p{M}]*|மாற்ற[\\p{L}\\p{M}]*|மாறி[\\p{L}\\p{M}]*)|(?:புதிய|தவறான)\\s+முகவரி",
);
const ADDRESS_FINE = words("(?:not|isn't|nahi|नहीं)\\s+(?:wrong|incorrect|changed|galat|गलत)|(?:galat|गलत)\\s+(?:nahi|नहीं)");

export function readIntent(message: string, now: Date): Intent {
  const text = message.normalize("NFC").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  const notOrdered = NOT_ORDERED.test(text);
  const { wanted, ruledOut, flexible } = readWhen(text, now);
  return {
    // Without the return phrases, because "send it back" is not "send it".
    reattempt: REATTEMPT.test(text.replace(new RegExp(RTO, "giu"), " ")),
    prepaid: PREPAID.test(text),
    rto: notOrdered || RTO.test(text.replace(KEEP_ORDER, " ")) || RETURN_ONLY.test(text),
    notOrdered,
    newAddress: NEW_ADDRESS.test(text) && !ADDRESS_FINE.test(text),
    when: wanted,
    ruledOut,
    flexible,
  };
}

const NO = words("no|nope|nah|not|don'?t|wrong|incorrect|nahi|nahin|galat|mat|नहीं|गलत|ग़लत|मत|இல்லை|தவறு|வேண்டாம்");
const YES = "ye+s+|yep|yeah|ya|yup|y|correct|right|ok|okay|k|sure|confirm(?:ed)?|perfect|done|haan|han|haa|ha|ji|sahi|theek|thik|bilkul|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|ओके|ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|aama|aamam|seri";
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

// "Deliver it" only repeats what a re-attempt already means.
const DELIVER_IT = words(
  "deliver(?:y)?|send|come|on|at|in|the|by|(?:bhej|aa|kar)\\s+(?:do|dena|dijiye|jao|jaana|jaiye)|bhejo|aao|aana|ko|mein|me|भेज\\s+(?:दो|दीजिए)|आ\\s+जाओ|को|में|வாருங்கள்|அனுப்புங்கள்",
  "giu",
);

/** A yes to a re-attempt that also repeats it: "yes, please deliver tomorrow evening". */
export function confirmsReattempt(message: string, offered: { date: string; slot: string }, { when, rto, prepaid, newAddress, ruledOut }: Intent): boolean {
  if (rto || prepaid || newAddress || ruledOut.dates.length || ruledOut.slots.length) return false;
  if ((when.date && when.date !== offered.date) || (when.slot && when.slot !== offered.slot)) return false;
  return readAnswer(withoutTimes(message).replace(DELIVER_IT, " ")) === "yes";
}

const COURTESY = words(
  "thanks|thank\\s+you|thank\\s?u|thx|tysm|ty|great|good|nice|super|cool|fine|welcome|bye|so\\s+much|very\\s+much|a\\s+lot|no\\s+(?:problem|thanks|issues?)|sir|madam|bhai|bhaiya|ji|bahut|" +
    "shukriya|dhanyava?a?d|dhanyawad|accha|achha|धन्यवाद|शुक्रिया|बहुत|अच्छा|நன்றி|மிக்க|நல்லது|nandri",
  "giu",
);

/** Thanks, "ok" or an emoji: nothing that needs a reply. */
export function isCourtesy(message: string): boolean {
  const rest = message.normalize("NFC").replace(COURTESY, " ").replace(/[^\p{L}\p{M}\p{N}']/gu, " ").trim();
  return (!rest && !/^[\s?]*\?[\s?]*$/.test(message)) || readAnswer(rest) === "yes";
}
