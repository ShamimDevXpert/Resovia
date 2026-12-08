/**
 * Tailwind v4 reads Resovia's theme from `@resovia/ui/styles.css` (CSS-first).
 * This JS mirror exists for tools that still want a config object
 * (e.g. charts or email templates that need raw token names).
 */
export const resoviaTokens = {
  colors: [
    "background",
    "foreground",
    "card",
    "popover",
    "muted",
    "muted-foreground",
    "border",
    "input",
    "ring",
    "primary",
    "primary-foreground",
    "secondary",
    "secondary-foreground",
    "accent",
    "accent-foreground",
    "destructive",
    "success",
    "warning",
    "danger",
    "info",
    "neutral",
    "highlight",
  ],
  radius: "0.875rem",
  fonts: { sans: "Inter", bangla: "Hind Siliguri" },
} as const;

export const resoviaPreset = {
  theme: {
    extend: {
      colors: Object.fromEntries(resoviaTokens.colors.map((c) => [c, `var(--${c})`])),
      borderRadius: { xl: "var(--radius)" },
      fontFamily: { sans: ["var(--font-sans)"], bangla: ["var(--font-bangla)"] },
    },
  },
};

export default resoviaPreset;
