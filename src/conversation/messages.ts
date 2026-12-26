import type { Slot } from "../tms/types.ts";
import type { Language } from "./language.ts";

// Fixed wording: no discounts, refunds or free delivery are ever promised.
// The Hindi, Hinglish and Tamil still need a check by a native speaker.
const MESSAGES = {
  openNotReachable: {
    en: "Hi, we tried to deliver your {brand} order but couldn't reach you. Which day and time suits you: morning, afternoon or evening?",
    hi: "नमस्ते, हम आपका {brand} ऑर्डर देने आए थे पर आपसे संपर्क नहीं हो पाया। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?",
    hinglish: "Namaste, hum aapka {brand} order dene aaye the par aapse baat nahi ho payi. Kaun sa din aur time theek rahega: subah, dopahar ya shaam?",
    ta: "வணக்கம், உங்கள் {brand} ஆர்டரை டெலிவரி செய்ய முயன்றோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
  },
  openLater: {
    en: "Hi, you asked us to deliver your {brand} order later. Which day and time suits you: morning, afternoon or evening?",
    hi: "नमस्ते, आपने {brand} ऑर्डर बाद में देने को कहा था। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?",
    hinglish: "Namaste, aapne {brand} order baad mein dene ko kaha tha. Kaun sa din aur time theek rahega: subah, dopahar ya shaam?",
    ta: "வணக்கம், உங்கள் {brand} ஆர்டரைப் பிறகு டெலிவரி செய்யச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
  },
  openCod: {
    en: "Hi, we couldn't deliver your {brand} order because cash wasn't ready. Would you like to pay online, or pick a day for us to come again?",
    hi: "नमस्ते, नकद तैयार न होने से आपका {brand} ऑर्डर नहीं दिया जा सका। क्या आप ऑनलाइन भुगतान करेंगे, या हम किसी और दिन आएँ?",
    hinglish: "Namaste, cash ready nahi hone se aapka {brand} order deliver nahi ho paya. Kya aap online pay karenge, ya hum kisi aur din aayein?",
    ta: "வணக்கம், பணம் தயாராக இல்லாததால் உங்கள் {brand} ஆர்டரை டெலிவரி செய்ய முடியவில்லை. ஆன்லைனில் பணம் செலுத்துகிறீர்களா, அல்லது வேறொரு நாள் வரலாமா?",
  },
  openAddress: {
    en: "Hi, we couldn't find the address for your {brand} order. Please send the house number and street, a landmark and the 6-digit pincode.",
    hi: "नमस्ते, हमें आपके {brand} ऑर्डर का पता नहीं मिला। कृपया मकान नंबर और गली, एक लैंडमार्क और 6 अंकों का पिनकोड भेजें।",
    hinglish: "Namaste, humein aapke {brand} order ka address nahi mila. Please ghar ka number aur gali, ek landmark aur 6 digit ka pincode bhejein.",
    ta: "வணக்கம், உங்கள் {brand} ஆர்டருக்கான முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், தெரு, ஒரு அடையாள இடம், 6 இலக்க பின்கோடு ஆகியவற்றை அனுப்புங்கள்.",
  },
  openRefused: {
    en: "Hi, your {brand} order was not accepted at the door. Shall we deliver it again, or return it?",
    hi: "नमस्ते, आपका {brand} ऑर्डर दरवाज़े पर नहीं लिया गया। क्या हम इसे दोबारा डिलीवर करें, या वापस भेज दें?",
    hinglish: "Namaste, aapka {brand} order door par accept nahi hua. Kya hum ise dobara deliver karein, ya wapas bhej dein?",
    ta: "வணக்கம், உங்கள் {brand} ஆர்டர் வாசலில் ஏற்கப்படவில்லை. மீண்டும் டெலிவரி செய்யலாமா, அல்லது திருப்பி அனுப்பலாமா?",
  },
  askWhen: {
    en: "Which day should we come: morning, afternoon or evening? We can come within the next 3 days, except Sunday.",
    hi: "हम किस दिन आएँ: सुबह, दोपहर या शाम? हम अगले 3 दिनों में आ सकते हैं, रविवार को छोड़कर।",
    hinglish: "Hum kis din aayein: subah, dopahar ya shaam? Hum agle 3 din mein aa sakte hain, Sunday chhodkar.",
    ta: "எந்த நாள் வரலாம்: காலை, மதியம் அல்லது மாலை? ஞாயிற்றுக்கிழமை தவிர அடுத்த 3 நாட்களுக்குள் வரலாம்.",
  },
  askDay: {
    en: "Which day should we come? We can come within the next 3 days, except Sunday.",
    hi: "हम किस दिन आएँ? हम अगले 3 दिनों में आ सकते हैं, रविवार को छोड़कर।",
    hinglish: "Hum kis din aayein? Hum agle 3 din mein aa sakte hain, Sunday chhodkar.",
    ta: "எந்த நாள் வரலாம்? ஞாயிற்றுக்கிழமை தவிர அடுத்த 3 நாட்களுக்குள் வரலாம்.",
  },
  askSlot: {
    en: "What time suits you: morning, afternoon or evening?",
    hi: "कौन सा समय ठीक रहेगा: सुबह, दोपहर या शाम?",
    hinglish: "Kaun sa time theek rahega: subah, dopahar ya shaam?",
    ta: "எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
  },
  confirmSlot: {
    en: "We'll deliver on {date} in the {slot}. Is that correct?",
    hi: "हम {date} को {slot} में डिलीवर करेंगे। क्या यह सही है?",
    hinglish: "Hum {date} ko {slot} mein deliver karenge. Kya yeh sahi hai?",
    ta: "{date} அன்று {slot} டெலிவரி செய்வோம். இது சரியா?",
  },
  offerInstead: {
    en: "We can't come at the time you asked for. We can deliver on {date} in the {slot} instead. Is that OK?",
    hi: "आपके बताए समय पर हम नहीं आ सकते। इसके बजाय हम {date} को {slot} में डिलीवर कर सकते हैं। क्या यह ठीक है?",
    hinglish: "Aapke bataye time par hum nahi aa sakte. Uski jagah hum {date} ko {slot} mein deliver kar sakte hain. Kya yeh theek hai?",
    ta: "நீங்கள் கேட்ட நேரத்தில் வர முடியாது. அதற்குப் பதிலாக {date} அன்று {slot} டெலிவரி செய்யலாம். இது சரியா?",
  },
  confirmAddress: {
    en: "New address: {line1}, landmark {landmark}, {city}, {pincode}. Is that correct?",
    hi: "नया पता: {line1}, लैंडमार्क {landmark}, {city}, {pincode}। क्या यह सही है?",
    hinglish: "Naya address: {line1}, landmark {landmark}, {city}, {pincode}. Kya yeh sahi hai?",
    ta: "புதிய முகவரி: {line1}, அடையாளம் {landmark}, {city}, {pincode}. இது சரியா?",
  },
  confirmPrepaid: {
    en: "We'll switch this order to online payment and you'll get a payment link. Is that correct?",
    hi: "हम इस ऑर्डर को ऑनलाइन भुगतान में बदल देंगे और आपको भुगतान लिंक मिलेगा। क्या यह सही है?",
    hinglish: "Hum is order ko online payment mein badal denge aur aapko payment link milega. Kya yeh sahi hai?",
    ta: "இந்த ஆர்டரை ஆன்லைன் கட்டணத்திற்கு மாற்றுவோம், உங்களுக்குக் கட்டண இணைப்பு வரும். இது சரியா?",
  },
  confirmRto: {
    en: "We'll return this order and won't deliver it. Is that correct?",
    hi: "हम यह ऑर्डर वापस भेज देंगे और डिलीवर नहीं करेंगे। क्या यह सही है?",
    hinglish: "Hum yeh order wapas bhej denge aur deliver nahi karenge. Kya yeh sahi hai?",
    ta: "இந்த ஆர்டரை டெலிவரி செய்யாமல் திருப்பி அனுப்புவோம். இது சரியா?",
  },
  askAddress: {
    en: "Please send the house number and street, a landmark and the 6-digit pincode.",
    hi: "कृपया मकान नंबर और गली, एक लैंडमार्क और 6 अंकों का पिनकोड भेजें।",
    hinglish: "Please ghar ka number aur gali, ek landmark aur 6 digit ka pincode bhejein.",
    ta: "வீட்டு எண், தெரு, ஒரு அடையாள இடம், 6 இலக்க பின்கோடு ஆகியவற்றை அனுப்புங்கள்.",
  },
  askLine1: {
    en: "Please send the house number and street together, for example: House 14, Gandhi Road.",
    hi: "कृपया मकान नंबर और गली एक साथ भेजें, जैसे: मकान नंबर 14, गांधी रोड।",
    hinglish: "Please ghar ka number aur gali ek saath bhejein, jaise: House 14, Gandhi Road.",
    ta: "வீட்டு எண்ணையும் தெருவையும் சேர்த்து அனுப்புங்கள், எடுத்துக்காட்டு: வீட்டு எண் 14, காந்தி தெரு.",
  },
  askLandmark: {
    en: "What is a well-known place near you, such as a shop, school or temple?",
    hi: "आपके पास कौन सी जानी-मानी जगह है, जैसे दुकान, स्कूल या मंदिर?",
    hinglish: "Aapke paas kaun si jaani-maani jagah hai, jaise dukaan, school ya mandir?",
    ta: "உங்கள் அருகில் உள்ள தெரிந்த இடம் எது, எடுத்துக்காட்டாகக் கடை, பள்ளி அல்லது கோவில்?",
  },
  askPincode: {
    en: "What is your 6-digit pincode?",
    hi: "आपका 6 अंकों का पिनकोड क्या है?",
    hinglish: "Aapka 6 digit ka pincode kya hai?",
    ta: "உங்கள் 6 இலக்க பின்கோடு என்ன?",
  },
  badPincode: {
    en: "{pincode} isn't a valid pincode. Please send the 6-digit pincode.",
    hi: "{pincode} सही पिनकोड नहीं है। कृपया 6 अंकों का पिनकोड भेजें।",
    hinglish: "{pincode} sahi pincode nahi hai. Please 6 digit ka pincode bhejein.",
    ta: "{pincode} சரியான பின்கோடு அல்ல. 6 இலக்க பின்கோடை அனுப்புங்கள்.",
  },
  notServed: {
    en: "We don't deliver to {pincode}. Please check the pincode and send it again.",
    hi: "हम {pincode} पर डिलीवर नहीं करते। कृपया पिनकोड जाँचकर दोबारा भेजें।",
    hinglish: "Hum {pincode} par deliver nahi karte. Please pincode check karke dobara bhejein.",
    ta: "{pincode} பகுதிக்கு நாங்கள் டெலிவரி செய்வதில்லை. பின்கோடைச் சரிபார்த்து மீண்டும் அனுப்புங்கள்.",
  },
  doneSlot: {
    en: "Done. We'll deliver on {date} in the {slot}.",
    hi: "हो गया। हम {date} को {slot} में डिलीवर करेंगे।",
    hinglish: "Ho gaya. Hum {date} ko {slot} mein deliver karenge.",
    ta: "முடிந்தது. {date} அன்று {slot} டெலிவரி செய்வோம்.",
  },
  doneAddress: { en: "Your address is updated.", hi: "आपका पता बदल दिया गया है।", hinglish: "Aapka address update ho gaya hai.", ta: "உங்கள் முகவரி மாற்றப்பட்டது." },
  donePrepaid: {
    en: "Your order is switched to online payment. You'll get a payment link.",
    hi: "आपका ऑर्डर ऑनलाइन भुगतान में बदल दिया गया है। आपको भुगतान लिंक मिलेगा।",
    hinglish: "Aapka order online payment mein badal diya gaya hai. Aapko payment link milega.",
    ta: "உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. உங்களுக்குக் கட்டண இணைப்பு வரும்.",
  },
  doneRto: { en: "Done. We'll return this order.", hi: "हो गया। हम यह ऑर्डर वापस भेज देंगे।", hinglish: "Ho gaya. Hum yeh order wapas bhej denge.", ta: "முடிந்தது. இந்த ஆர்டரைத் திருப்பி அனுப்புவோம்." },
  redirect: { en: "I can only help with your delivery.", hi: "मैं केवल आपकी डिलीवरी में मदद कर सकता हूँ।", hinglish: "Main sirf aapki delivery mein madad kar sakta hoon.", ta: "உங்கள் டெலிவரி தொடர்பாக மட்டுமே என்னால் உதவ முடியும்." },
  deliverOrReturn: {
    en: "Shall we deliver this order again, or return it?",
    hi: "क्या हम यह ऑर्डर दोबारा डिलीवर करें, या वापस भेज दें?",
    hinglish: "Kya hum yeh order dobara deliver karein, ya wapas bhej dein?",
    ta: "இந்த ஆர்டரை மீண்டும் டெலிவரி செய்யலாமா, அல்லது திருப்பி அனுப்பலாமா?",
  },
  payOrLater: {
    en: "Would you like to pay online, or pick a day for us to come again?",
    hi: "क्या आप ऑनलाइन भुगतान करेंगे, या हम किसी और दिन आएँ?",
    hinglish: "Kya aap online pay karenge, ya hum kisi aur din aayein?",
    ta: "ஆன்லைனில் பணம் செலுத்துகிறீர்களா, அல்லது வேறொரு நாள் வரலாமா?",
  },
  whatToChange: { en: "OK. What should we change?", hi: "ठीक है। क्या बदलना है?", hinglish: "Theek hai. Kya badalna hai?", ta: "சரி. எதை மாற்ற வேண்டும்?" },
  handover: {
    en: "Our team will look at this and get back to you.",
    hi: "हमारी टीम इसे देखकर आपसे संपर्क करेगी।",
    hinglish: "Hamari team ise dekhkar aapse contact karegi.",
    ta: "எங்கள் குழு இதைப் பார்த்து உங்களைத் தொடர்பு கொள்ளும்.",
  },
  reminder: { en: "A quick reminder about your delivery.", hi: "आपकी डिलीवरी के बारे में एक याद दिलाना है।", hinglish: "Aapki delivery ke baare mein ek reminder.", ta: "உங்கள் டெலிவரி பற்றிய ஒரு நினைவூட்டல்." },
} satisfies Record<string, Record<Language, string>>;

export type MessageKey = keyof typeof MESSAGES;

export function say(key: MessageKey, language: Language, values: Record<string, string> = {}): string {
  return MESSAGES[key][language].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Message ${key} needs {${name}}`);
    return value;
  });
}

const SLOT_NAMES: Record<Language, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
};
const LOCALES: Record<Language, string> = { en: "en-IN", hi: "hi-IN", hinglish: "en-IN", ta: "ta-IN" };

export function slotValues(date: string, slot: Slot, language: Language): { date: string; slot: string } {
  const day = new Intl.DateTimeFormat(LOCALES[language], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return { date: day.format(new Date(date)), slot: SLOT_NAMES[language][slot] };
}
