import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string };

/** The web app's origin (it serves /api/v1 and /api/auth). Set EXPO_PUBLIC_API_URL. */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? "http://localhost:3000";

export const APP_VERSION: string = Constants.expoConfig?.version ?? "1.0.0";
