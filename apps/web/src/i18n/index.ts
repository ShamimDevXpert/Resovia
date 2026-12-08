import en from "../../messages/en.json";
import bn from "../../messages/bn.json";

export const LOCALES = ["en", "bn"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "locale";

export type Messages = typeof en;
const DICTS: Record<Locale, Messages> = { en, bn };

export function isLocale(v: unknown): v is Locale {
  return v === "en" || v === "bn";
}

export function getMessages(locale: Locale): Messages {
  return DICTS[locale];
}

type Path<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Path<T[K], `${P}${K}.`>;
}[keyof T & string];
export type MessageKey = Path<Messages>;

/** Translator: t("onboarding.step", { n: 2 }). Falls back to English, then the key. */
export function createT(locale: Locale) {
  return (key: MessageKey, vars?: Record<string, string | number>): string => {
    const read = (dict: Messages) =>
      key
        .split(".")
        .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
    const raw = read(DICTS[locale]) ?? read(en);
    let out = typeof raw === "string" ? raw : key;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  };
}
export type T = ReturnType<typeof createT>;
