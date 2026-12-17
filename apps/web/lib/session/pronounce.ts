/**
 * How names are said aloud. "Svaad" is the written brand, but it is said
 * "swaad" (स्वाद, taste); read literally, speech engines say "S-vaad". Every
 * line Svaad speaks passes through here before text-to-speech; the written
 * text on screen and in books is unchanged.
 */
export function forSpeech(text: string, lang: "hi" | "en" | "hinglish"): string {
  const hindi = lang !== "en";
  return text
    .replace(/\bSvaad(?:\.ai|\s+AI)\b/gi, hindi ? "स्वाद एआई" : "Swaad A.I.")
    .replace(/\bSvaad\b/gi, hindi ? "स्वाद" : "Swaad");
}
