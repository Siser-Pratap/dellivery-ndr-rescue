import type { Language } from "../conversation/language.ts";
import type { GuardResult } from "./guard.ts";

// Fixed wording, so the LLM can never promise a discount or argue with an angry customer.
// The Hindi, Hinglish and Tamil still need a check by a native speaker.
const REPLIES: Record<GuardResult, Record<Language, string>> = {
  opt_out: {
    en: "You won't get any more messages from us about this delivery. Thank you.",
    hi: "अब आपको इस डिलीवरी के बारे में हमारी ओर से कोई और मैसेज नहीं आएगा। धन्यवाद।",
    hinglish: "Ab aapko is delivery ke baare mein hamari taraf se koi aur message nahi aayega. Dhanyavaad.",
    ta: "இந்த டெலிவரி பற்றி இனி எங்களிடமிருந்து எந்தச் செய்தியும் வராது. நன்றி.",
  },
  opt_out_unclear: {
    en: "Would you like us to stop messaging you? Reply STOP and we won't message again.",
    hi: "क्या आप चाहते हैं कि हम आपको मैसेज न करें? STOP लिखकर भेजें, हम दोबारा मैसेज नहीं करेंगे।",
    hinglish: "Kya aap chahte hain ki hum aapko message na karein? STOP likhkar bhejein, hum dobara message nahi karenge.",
    ta: "நாங்கள் உங்களுக்குச் செய்தி அனுப்புவதை நிறுத்த வேண்டுமா? STOP என்று பதில் அனுப்பினால், மீண்டும் செய்தி அனுப்ப மாட்டோம்.",
  },
  abuse: {
    en: "We're sorry for the trouble. If you need help with this delivery, please contact our team at {contact}.",
    hi: "आपको हुई परेशानी के लिए हमें खेद है। इस डिलीवरी में मदद के लिए हमारी टीम से संपर्क करें: {contact}",
    hinglish: "Aapko hui pareshani ke liye humein khed hai. Is delivery mein madad ke liye hamari team se contact karein: {contact}",
    ta: "ஏற்பட்ட சிரமத்திற்கு வருந்துகிறோம். இந்த டெலிவரி தொடர்பான உதவிக்கு எங்கள் குழுவைத் தொடர்பு கொள்ளுங்கள்: {contact}",
  },
  discount: {
    en: "We can't offer a discount or refund. Shall we deliver it again, or return the order?",
    hi: "हम छूट या रिफंड नहीं दे सकते। क्या हम इसे दोबारा डिलीवर करें, या ऑर्डर वापस भेज दें?",
    hinglish: "Hum discount ya refund nahi de sakte. Kya hum ise dobara deliver karein, ya order wapas bhej dein?",
    ta: "எங்களால் தள்ளுபடி அல்லது பணத்தைத் திரும்பத் தர இயலாது. மீண்டும் டெலிவரி செய்யலாமா, அல்லது ஆர்டரைத் திருப்பி அனுப்பலாமா?",
  },
};

export function guardReply(result: GuardResult, language: Language, opsContact: string): string {
  return REPLIES[result][language].replace("{contact}", () => opsContact);
}
