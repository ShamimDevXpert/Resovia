/**
 * Which language a question is in. Bangla script → "bn"; Bangla written in
 * Latin letters ("ajke koyta arrival?") → "banglish"; otherwise "en".
 * The assistant answers in the same language the question was asked in.
 */

export const AI_LANGUAGES = ["en", "bn", "banglish"] as const;
export type AiLanguage = (typeof AI_LANGUAGES)[number];

// Bangla letters, signs and digits; not the taka sign (৳), which English text uses too.
const BANGLA_CHAR = /[\u0980-\u09EF]/g;
const LATIN_CHAR = /[A-Za-z]/g;

/** Common Bangla words as people type them in Latin letters. */
export const BANGLISH_WORDS: ReadonlySet<string> = new Set([
  "aj",
  "ajke",
  "ajker",
  "kal",
  "kalke",
  "gotokal",
  "agamikal",
  "koyta",
  "koto",
  "kotojon",
  "koyjon",
  "ache",
  "achhe",
  "nai",
  "nei",
  "ki",
  "kivabe",
  "kibhabe",
  "kemne",
  "korbo",
  "kori",
  "korte",
  "korben",
  "dekhao",
  "dekhan",
  "bolo",
  "bolen",
  "amar",
  "amader",
  "hobe",
  "hoise",
  "hoyeche",
  "jonno",
  "theke",
  "porjonto",
  "ghor",
  "rum",
  "khali",
  "nongra",
  "poriskar",
  "taka",
  "khoroch",
  "khorch",
  "joma",
  "baki",
  "kotha",
  "kar",
  "kader",
  "keno",
  "ekhon",
  "shob",
  "sob",
  "lagbe",
  "dorkar",
  "jabe",
  "asbe",
  "ashbe",
  "gechhe",
  "geche",
  "chole",
  "uposthit",
  "onuposthit",
  "hajira",
  "mal",
  "stok",
  "kom",
  "beshi",
  "plz",
  "bhai",
  "apni",
  "tumi",
  "ami",
  "eta",
  "ota",
  "kono",
  "ar",
  "o",
  "na",
  "hae",
  "ha",
]);

const ENGLISH_ONLY = new Set(["a", "i", "is", "the", "to", "how", "what", "do", "many"]);

export const detectLanguage = (text: string): AiLanguage => {
  const bangla = text.match(BANGLA_CHAR)?.length ?? 0;
  const latin = text.match(LATIN_CHAR)?.length ?? 0;
  if (bangla > 0 && bangla >= latin * 0.3) return "bn";
  const words = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return bangla > 0 ? "bn" : "en";
  const hits = words.filter((w) => BANGLISH_WORDS.has(w) && !ENGLISH_ONLY.has(w)).length;
  // "o" and "na" alone are weak; ask for two hits in long text, one in short text.
  const strong = words.filter((w) => BANGLISH_WORDS.has(w) && w.length > 2).length;
  if (strong >= 1 && (hits >= 2 || words.length <= 4)) return "banglish";
  return "en";
};

/** The UI locale the answer's numbers and dates are formatted in. */
export const uiLocaleFor = (lang: AiLanguage): "en" | "bn" => (lang === "bn" ? "bn" : "en");

/** One line for the model on how to reply. */
export const replyInstruction = (lang: AiLanguage): string =>
  lang === "bn"
    ? "Reply in Bangla (Bangla script)."
    : lang === "banglish"
      ? "Reply in Banglish: Bangla words written in English letters, like the question."
      : "Reply in English.";
