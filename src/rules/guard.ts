import { words } from "../text.ts";

/**
 * - `opt_out`: call the TMS opt-out endpoint, confirm once, never message again.
 * - `opt_out_unclear`: may be an opt-out, so ask. Opting out can't be undone.
 * - `abuse`: close politely with the ops contact. No TMS write and no reminder.
 * - `discount`: promise nothing, offer a re-attempt or a return. No TMS write.
 */
export type GuardResult = "opt_out" | "opt_out_unclear" | "abuse" | "discount";

/** Checks a customer message before anything else handles it. Null means carry on as normal. */
export function guard(message: string): GuardResult | null {
  const text = message.normalize("NFC").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  if (isStopAlone(text)) return STOP_IT.test(text) && REQUEST.test(text) ? "opt_out_unclear" : "opt_out";
  // "Don't text, call me" still wants the delivery sorted out, so check before opting out.
  if (OPT_OUT.some((pattern) => pattern.test(text))) return CALL_INSTEAD.test(text) ? "opt_out_unclear" : "opt_out";
  if (STRONG_ABUSE.test(text) || (INSULT.test(text) && !REQUEST.test(text))) return "abuse";
  if (MAYBE_OPT_OUT.test(text.replace(OTHER_STOP, " "))) return "opt_out_unclear";
  // Safety net for opt-outs worded in a way the patterns above don't know.
  if (ANY_MESSAGE.test(text) && ANY_NO.test(text) && !NOT_RECEIVED.test(text)) return "opt_out_unclear";
  if (DISCOUNT.test(text.replace(NO_DISCOUNT, " "))) return "discount";
  return null;
}

const STOP = "sto+p+|स्टॉप|ஸ்டாப்";
const MESSAGE = "messag(?:e|es|ing)|msgs?|texts?|texting|sms|whatsapp|spam(?:ming)?|contact(?:ing)?|मैसेज|मेसेज|संदेश|मैसेज़|மெசேஜ்|செய்தி(?:கள்)?";
const SENDING = "bhejna|bhejo|bhejiye|bhejein|karna|karo|kare|karein|kariye|kijiye|भेजना|भेजो|भेजिए|भेजें|करना|करो|कीजिए|करें";

// A sentence that is only STOP, give or take a courtesy: "STOP", "Please stop!", "stop it now".
const STOP_ALONE = new RegExp(
  `^(?:please|pls|plz|ok|sorry|just|कृपया)?\\s*(?:${STOP})(?:\\s+(?:${STOP}|it|this|now|please|pls|plz|karo|kar\\s+do|करो|कर\\s+दो|all))*$|` +
    `^no\\s+(?:more\\s+)?(?:${MESSAGE})(?:\\s+(?:please|pls|plz))?$`,
  "iu",
);
// "Stop it, I said deliver tomorrow" is annoyance, not necessarily an opt-out.
const STOP_IT = words(`(?:${STOP})\\s+(?:it|this)`);
const CALL_INSTEAD = words("call\\s+(?:me|karo|kar\\s+lo|kijiye|kariye)|(?:only|just)\\s+call|कॉल\\s+(?:करो|करें|कीजिए|कर\\s+लो)");
const OPT_OUT = [
  words("unsubscribe|opt(?:ed|ing)?[\\s-]?(?:me\\s+)?out|remove\\s+(?:me|my\\s+number)|block\\s+me"),
  words(`(?:${STOP})\\s+(?:(?:sending|to)\\s+)?(?:(?:me|us|these|those|the|all|your|any|more)\\s+)*(?:${MESSAGE})`),
  words(`(?:do\\s+not|don'?t|dont|never|no\\s+more)\\s+(?:(?:want|need|send|me|us|any|more|these|ever|again|to|get|receive|your)\\s+)*(?:${MESSAGE})(?!\\s+(?:my|the|him|her|them))`),
  words(`(?:${MESSAGE})\\s+(?:(?:bhejna|karna|भेजना|करना)\\s+)?(?:band|bandh|बंद|बन्द|stop|mat|मत|na|ना|न)\\s+(?:${SENDING})`),
  words(`(?:${MESSAGE})\\s+(?:nahi|nahin|नहीं)\\s+(?:chahiye|चाहिए)`),
  words(`(?:mat|मत)\\s+(?:${SENDING})\\s+(?:${MESSAGE})`),
  words("(?:do\\s+not|don'?t|dont)\\s+send\\s+(?:me\\s+)?anything"),
  words(`(?:bhejna|भेजना)\\s+(?:band|bandh|बंद|बन्द)\\s+(?:${SENDING}|kar\\s+do|कर\\s+दो)`),
  words("(?:மெசேஜ்|செய்தி(?:கள்)?)\\s+(?:அனுப்ப(?=\\s+(?:வேண்டாம்|கூடாது))|அனுப்பாதீர்கள்|அனுப்பாதீங்க|அனுப்பாதே|வேண்டாம்|அனுப்புவதை)"),
];

function isStopAlone(text: string): boolean {
  const sentences = text.split(/[.,!?;।|\n]+/u).map((s) => s.replace(/[^\p{L}\p{M}\p{N}\s]/gu, "").trim());
  return sentences.some((s) => STOP_ALONE.test(s));
}

// Uses of "stop" that are about something else.
const OTHER_STOP = words(
  "(?:bus|metro|auto|tram|last|next|non)[\\s-]stop|nonstop|stop\\s+(?:sign(?:al)?s?|light|wasting|by|at|near|(?:sending\\s+)?(?:the\\s+|my\\s+|this\\s+)?(?:delivery|order|parcel|package|shipment|return))",
  "giu",
);
const MAYBE_OPT_OUT = words(
  `${STOP}|bas\\s+karo|बस\\s+करो|roko|ruko|रोको|रुको|நிறுத்து(?:ங்கள்|ங்க)?|(?:band|bandh|बंद|बन्द)\\s+(?:karo|kariye|करो|करें|कीजिए)|leave\\s+me\\s+alone|(?:do\\s+not|don'?t|dont)\\s+(?:call|disturb|bother)|call\\s+(?:mat|na)\\s+(?:karo|karna|kariye)|` +
    "pareshan\\s+(?:mat|na)\\s+(?:karo|karna|kariye)|कॉल\\s+(?:मत|ना|न)\\s+(?:करो|करना|करें|कीजिए)|परेशान\\s+(?:मत|ना|न)\\s+(?:करो|करना|करें|कीजिए)|" +
    "தொல்லை\\s+செய்யாதீர்கள்|தொந்தரவு\\s+செய்யாதீர்கள்",
);

const ANY_MESSAGE = words(MESSAGE);
const ANY_NO = words("no|not|never|don'?t|dont|nahi|nahin|na|mat|band|bandh|enough|नहीं|मत|ना|न|बंद|बन्द|வேண்டாம்|கூடாது|நிறுத்[\\p{L}\\p{M}]*");
const NOT_RECEIVED = words("got|get|gets|getting|receive[ds]?|came|come|aaya|aayi|mila|mili|आया|आयी|मिला|மெசேஜ்\\s+வரவில்லை|வரவில்லை");

const STRONG_ABUSE = words(
  "idiots?|morons?|bastards?|bloody|scammers?|fuck\\w*|shit\\w*|bullshit|assholes?|bitch(?:es)?|go\\s+to\\s+hell|shut\\s+up|" +
    "chuti?ya\\w*|chutiy\\w*|bh?enchod|bhosd\\w*|madar?chod|gand[ui]|harami|haramkhor|kamin[aeo]|wtf|ter[aei]\\s+baap|(?:saal[aeo]|kutt[aeo])\\s+(?:chor|kamin[aeo]|harami|company|log|ke\\s+pille)|bewa[ck]oof(?!\\s+(?:order|parcel|tshirt|t-shirt|ka|ki|se))|" +
    "चूतिया|चूतिये|हरामी|हरामखोर|कमीन[ाेो]|(?:साल[ाेो]|कुत्त[ाेो])\\s+(?:चोर|कमीन[ाेो]|लोग)|बेवकूफ|बेवकूफ़|மு(?:ட்|ட)டாள்(?:கள்|களே)?|நாயே|நாய்களே|லூசு",
);
// Milder words also turn up in real requests: "bekaar service, kal subah bhejo".
const INSULT = words(
  "useless|stupid|worst|pathetic|rubbish|garbage|frauds?|cheats?|thie(?:f|ves)|nonsense|bek(?:aa|a)r|pagal|faltu|chor|dimaa?g\\s+(?:mat|na)\\s+khao|" +
    "बेकार|पागल|घटिया|फालतू|फ़ालतू|चोर|दिमाग\\s+मत\\s+खाओ|பயனற்ற\\p{L}*[\\p{L}\\p{M}]*|மோசமான|திருடர்கள்",
);
const REQUEST = words(
  "order(?:ed)?|ऑर्डर|ஆர்டர்|deliver(?:y|ed)?|re-?deliver|tomorrow|today|return|cancel|refund|discount|address|pin\\s?code|\\d{6}|near|online|upi|pay|link|" +
    "kal|parso|aaj|bhej\\s?(?:o|do|na)|wapas|le\\s+jao|ke\\s+paas|chahiye|" +
    "कल|परसों|आज|भेज(?:ो|िए|\\s+दो|\\s+दीजिए)|वापस|रद्द|पता|के\\s+पास|चाहिए|ऑनलाइन|छूट|" +
    "நாளை|இன்று|அனுப்புங்கள்|வாருங்கள்|திருப்பி|ரத்து|முகவரி|அருகில்|வேண்டும்|ஆன்லைனில்|தள்ளுபடி",
);

const DISCOUNT_WORD = "discounts?|cash\\s?back|refunds?|coupons?|डिस्काउंट|छूट|रिफंड|कैशबैक|தள்ளுபடி|டிஸ்கவுண்ட்|ரீஃபண்ட்|பணத்தைத்\\s+திருப்பி";
const DISCOUNT = words(
  `${DISCOUNT_WORD}|\\d+\\s?(?:%|percent|rs|rupees|rupaye|₹)\\s*(?:off|less|kam|कम)|(?:₹|rs\\.?)\\s?\\d+\\s+(?:off|less|kam|कम)|` +
    "(?:any|some|koi|कोई)\\s+(?:offer|ऑफर)|(?:offer|ऑफर)\\s+(?:hai|है)|free\\s+(?:delivery(?!\\s+boy)|shipping|(?:mein|me)\\s+(?:do|de|dedo|chahiye|bhejo))|muft|मुफ़्त|मुफ्त|இலவச[\\p{L}\\p{M}]*|" +
    "sasta|सस्ता|(?:kuch|kuchh|thoda|कुछ|थोड़ा)\\s+(?:kam|कम)|\\d+\\s+(?:mein|me|में)\\s+(?:doge|do|de\\s+do|दोगे|दो)|give\\s+(?:it\\s+|me\\s+)*(?:for|at)\\s+(?:₹|rs\\.?\\s?)?\\d+|" +
    "money\\s+back|(?:paisa|paise|पैसा|पैसे)\\s+(?:wapas|vapas|वापस)|(?:reduce|lower|less)\\s+(?:the\\s+)?(?:price|amount|rate)|" +
    "(?:price|rate|paisa|paise|daam|amount|दाम|कीमत|पैसे|रेट)\\s+(?:thoda\\s+|थोड़ा\\s+)?(?:kam|कम)|chh?oo?t\\s+(?:do|de|dedo|dijiye|milega|milegi)|" +
    "விலை(?:யை)?\\s+குறை[\\p{L}\\p{M}]*",
);
const NO_DISCOUNT = words(
  `(?:no|don'?t\\s+(?:need|want)|without|not\\s+asking\\s+for)\\s+(?:a\\s+|any\\s+)?(?:${DISCOUNT_WORD})|(?:${DISCOUNT_WORD})\\s+(?:nahi|नहीं)\\s+(?:chahiye|चाहिए)|(?:${DISCOUNT_WORD})\\s+வேண்டாம்`,
  "giu",
);
