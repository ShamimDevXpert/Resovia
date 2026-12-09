/*
 * Resovia tokens for React Native, converted from packages/ui/styles.css
 * (light theme): ocean teal primary, warm amber accent, light grey page,
 * white cards, hairline borders.
 */
export const colors = {
  background: "#f4f7f9",
  foreground: "#141b24",
  card: "#ffffff",
  muted: "#ecf1f3",
  mutedForeground: "#606a74",
  border: "#dee4e7",
  input: "#d4dce0",
  primary: "#00747a",
  primaryForeground: "#f8fdfd",
  secondary: "#e4f2f2",
  secondaryForeground: "#003b41",
  accent: "#f6bc5d",
  accentForeground: "#43260a",
  success: "#1a8a51",
  warning: "#d6810c",
  danger: "#d4302e",
  info: "#2971c6",
  neutral: "#6b727a",
  highlight: "#fff4d7",
} as const;

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "accent" | "primary";

/** Soft background and strong text for a status chip. */
export const toneColors = (tone: Tone): { bg: string; fg: string } => {
  switch (tone) {
    case "success":
      return { bg: "#e3f4ea", fg: colors.success };
    case "warning":
      return { bg: "#fdf0dc", fg: "#9a5b00" };
    case "danger":
      return { bg: "#fbe5e4", fg: colors.danger };
    case "info":
      return { bg: "#e5eefa", fg: colors.info };
    case "accent":
      return { bg: colors.highlight, fg: colors.accentForeground };
    case "primary":
      return { bg: colors.secondary, fg: colors.primary };
    default:
      return { bg: colors.muted, fg: colors.neutral };
  }
};

export const radius = 14;
export const space = (n: number) => n * 4;

export const fonts = {
  latin: { regular: "Inter_400Regular", medium: "Inter_500Medium", bold: "Inter_600SemiBold" },
  bangla: {
    regular: "HindSiliguri_400Regular",
    medium: "HindSiliguri_500Medium",
    bold: "HindSiliguri_600SemiBold",
  },
} as const;
