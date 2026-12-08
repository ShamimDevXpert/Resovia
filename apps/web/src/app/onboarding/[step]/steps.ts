export const ONBOARDING_STEPS = ["type", "details", "settings", "invite"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
