import type { ExpoConfig } from "expo/config";

/*
 * Resovia Staff. Set these before a build (see README.md):
 *   EXPO_PUBLIC_API_URL  where the web app runs, e.g. https://app.resovia.app
 *   EAS_PROJECT_ID       from `eas init` (needed for push tokens)
 */
const config: ExpoConfig = {
  name: "Resovia Staff",
  slug: "resovia-staff",
  scheme: "resovia-staff",
  version: "1.0.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  ios: {
    bundleIdentifier: "app.resovia.staff",
    supportsTablet: true,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        "Resovia records where you are when you check in or out of work.",
    },
  },
  android: {
    package: "app.resovia.staff",
    permissions: ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "POST_NOTIFICATIONS"],
    blockedPermissions: ["ACCESS_BACKGROUND_LOCATION"],
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    "expo-localization",
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "Resovia records where you are when you check in or out of work.",
      },
    ],
    ["expo-notifications", { color: "#00747a" }],
    ["expo-splash-screen", { backgroundColor: "#f4f7f9" }],
    "expo-font",
  ],
  experiments: { typedRoutes: false },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000",
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
};

export default config;
