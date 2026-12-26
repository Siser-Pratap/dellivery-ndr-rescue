import { words } from "../text.ts";

export type Language = "en" | "hi" | "hinglish" | "ta";

const CITY_LANGUAGE: Record<string, Language> = {
  Mumbai: "hi", Delhi: "hi", Jaipur: "hi", Lucknow: "hi", Patna: "hi",
  Bengaluru: "en", Pune: "en", Hyderabad: "en",
  Chennai: "ta", Coimbatore: "ta",
};

/** The feed's language, or the city's usual one when the feed is blank. */
export function openingLanguage(preferred: string | null, city: string): Language {
  if (preferred === "en" || preferred === "hi" || preferred === "hinglish" || preferred === "ta") return preferred;
  return CITY_LANGUAGE[city] ?? "en";
}

const HINGLISH = words(
  "hai|hain|haan|nahi|nahin|kal|parso|aaj|subah|shaam|dopahar|karo|kar|bhej|bhejo|chahiye|mujhe|mera|meri|main|ghar|theek|kya|aap|paas|ko|ka|ki|tha|thi|wapas|bhai|bhaiya|abhi|lunga|do",
  "giu",
);
const ENGLISH = words(
  "the|is|it|i|my|please|yes|deliver|tomorrow|today|morning|evening|afternoon|want|can|you|not|don'?t|this|near|address|wrong|correct|will|pay",
  "giu",
);

/** The language a customer wrote in. Null when it is too short to tell, such as "ok" or a pincode. */
export function detectLanguage(text: string): Language | null {
  if (/\p{Script=Tamil}/u.test(text)) return "ta";
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  const hinglish = text.match(HINGLISH)?.length ?? 0;
  const english = text.match(ENGLISH)?.length ?? 0;
  if (hinglish === english) return null;
  return hinglish > english ? "hinglish" : "en";
}
