/*
 * Resovia tokens for React Native, converted from packages/ui/styles.css
 * (light theme): indigo primary and violet accent from the logo, light page,
 * white cards, hairline borders.
 */
export const colors = {
  background: "#f6f8fb",
  foreground: "#111b36",
  card: "#ffffff",
  muted: "#eef1f7",
  mutedForeground: "#5f6678",
  border: "#e1e4ec",
  input: "#d7dae5",
  primary: "#4851d5",
  primaryForeground: "#fbfcff",
  secondary: "#e9eeff",
  secondaryForeground: "#283085",
  accent: "#b897f0",
  accentForeground: "#3c1979",
  success: "#1a8a51",
  warning: "#d6810c",
  danger: "#d4302e",
  info: "#0573aa",
  neutral: "#6d717e",
  rating: "#f2ab19",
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
      return { bg: "#e1f0f8", fg: colors.info };
    case "accent":
      return { bg: "#ede5fc", fg: colors.accentForeground };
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
