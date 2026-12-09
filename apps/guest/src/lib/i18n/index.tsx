import { getLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { pickLocale, translate, type Locale, type MessageKey, type Params } from "./translate";

export type { Locale, MessageKey };

const LOCALE_KEY = "resovia.guest.locale";

type I18n = {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, params?: Params) => string;
};

const Ctx = createContext<I18n | null>(null);

/** Language: the one chosen in Account, else the phone's (Bangla or English). */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setState] = useState<Locale>(() => {
    const saved = SecureStore.getItem(LOCALE_KEY);
    if (saved === "bn" || saved === "en") return saved;
    return pickLocale(getLocales().map((l) => l.languageTag));
  });
  const setLocale = useCallback((l: Locale) => {
    SecureStore.setItem(LOCALE_KEY, l);
    setState(l);
  }, []);
  const value = useMemo<I18n>(
    () => ({ locale, setLocale, t: (key, params) => translate(locale, key, params) }),
    [locale, setLocale],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = (): I18n => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
};

export const useT = () => useI18n().t;
