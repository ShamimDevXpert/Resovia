import { bn } from "./bn";
import { en, type MessageKey } from "./en";

export type Locale = "en" | "bn";
export type { MessageKey };
export type Params = Record<string, string | number>;

const DICTS: Record<Locale, Record<MessageKey, string>> = { en, bn };

/** Look up a string; missing params stay as {name} so a gap is visible, not silent. */
export const translate = (locale: Locale, key: MessageKey, params?: Params): string => {
  const template = DICTS[locale][key] ?? en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) =>
    params[k] === undefined ? m : String(params[k]),
  );
};

/** The phone's language, if it is one we have. */
export const pickLocale = (tags: readonly (string | null | undefined)[]): Locale => {
  for (const tag of tags) {
    const lang = tag?.toLowerCase().split(/[-_]/)[0];
    if (lang === "bn") return "bn";
    if (lang === "en") return "en";
  }
  return "en";
};
