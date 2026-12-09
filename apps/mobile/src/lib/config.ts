import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: string;
  eas?: { projectId?: string };
};

/** The web app's origin (it serves /api/v1 and /api/auth). Set EXPO_PUBLIC_API_URL. */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? "http://localhost:3000";

/** EAS project id; Expo push tokens need it. */
export const EAS_PROJECT_ID: string | undefined =
  extra.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;

export const APP_VERSION: string = Constants.expoConfig?.version ?? "1.0.0";
