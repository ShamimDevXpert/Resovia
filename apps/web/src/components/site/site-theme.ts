import type { Localized } from "@resovia/core/website";

export const pick = (l: Localized, locale: "en" | "bn") => l[locale] || l.en || l.bn;

/** Theme look: class names per element. Three original layouts, one accent colour. */
export const THEME = {
  coastal: {
    page: "bg-[#f6fafa] text-slate-900",
    heading: "font-semibold tracking-tight",
    card: "rounded-2xl bg-white shadow-sm",
    hero: "min-h-[70vh] text-white",
    button: "rounded-full",
  },
  heritage: {
    page: "bg-[#faf6ef] text-[#2b2118]",
    heading: "font-serif font-semibold",
    card: "rounded-md border border-[#e6dccb] bg-[#fffdf8]",
    hero: "min-h-[60vh] text-white text-center",
    button: "rounded-md",
  },
  minimal: {
    page: "bg-white text-slate-900",
    heading: "font-semibold tracking-tight",
    card: "rounded-none border border-slate-200 bg-white",
    hero: "min-h-[50vh] text-slate-900",
    button: "rounded-none",
  },
} as const;
