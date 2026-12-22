import type { ExpoConfig } from "expo/config";

/*
 * Resovia (guest app). Set these before a build (see README.md):
 *   EXPO_PUBLIC_API_URL  where the web app runs, e.g. https://app.resovia.app
 *   EAS_PROJECT_ID       from `eas init`
 * Payments come back to the app on resovia-guest://trips/<id>?payment=<outcome>.
 */
const config: ExpoConfig = {
  name: "Resovia",
  slug: "resovia-guest",
  scheme: "resovia-guest",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  ios: { bundleIdentifier: "app.resovia.guest", supportsTablet: true },
  android: {
    package: "app.resovia.guest",
    permissions: [],
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      monochromeImage: "./assets/monochrome-icon.png",
      backgroundColor: "#ffffff",
    },
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-localization",
    "expo-web-browser",
    [
      "expo-splash-screen",
      { image: "./assets/splash.png", imageWidth: 140, backgroundColor: "#f6f8fb" },
    ],
    "expo-font",
  ],
  experiments: { typedRoutes: false },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000",
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
};

export default config;
