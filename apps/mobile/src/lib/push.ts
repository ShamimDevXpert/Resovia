import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";
import type { Api } from "./api";
import { APP_VERSION, EAS_PROJECT_ID } from "./config";
import { getPref, setPref } from "./db";
import type { Locale } from "./i18n/translate";

/*
 * Push notifications: the phone gets an Expo push token, registers it with
 * POST /me/push-devices for the current business, and opens the right screen
 * when a notification is tapped. Needs an EAS project id and a real device.
 */

/** Must match PUSH_CHANNEL on the server (packages/api/src/lib/push.ts). */
export const PUSH_CHANNEL = "work";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type PushState = "on" | "off" | "unsupported";

export const pushState = async (): Promise<PushState> => {
  if (!Device.isDevice || !EAS_PROJECT_ID) return "unsupported";
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? "on" : "off";
};

/**
 * Ask for permission (when `ask`), get the token and register it. Safe to call
 * on every start: the server refreshes the same row.
 */
export const registerForPush = async (
  api: Api,
  locale: Locale,
  opts: { ask: boolean },
): Promise<PushState> => {
  if (!Device.isDevice || !EAS_PROJECT_ID) return "unsupported";
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(PUSH_CHANNEL, {
      name: "Work",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: "#00747a",
    });
  }
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && opts.ask && perm.canAskAgain) {
    perm = await Notifications.requestPermissionsAsync();
  }
  if (!perm.granted) return "off";
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
  await api.request("POST", "/me/push-devices", {
    body: {
      token,
      platform: Platform.OS === "ios" ? "ios" : "android",
      locale,
      appVersion: APP_VERSION,
    },
  });
  setPref("pushToken", token);
  return "on";
};

/** On sign-out: stop this phone getting the last person's notifications. */
export const unregisterPush = async (api: Api) => {
  const token = getPref("pushToken");
  if (!token) return;
  try {
    await api.request("POST", "/me/push-devices/remove", { body: { token } });
  } catch {
    // Offline: the server disables the token when Expo reports it gone.
  }
  setPref("pushToken", null);
};

/** Where a tapped notification goes (data.screen set by the server). */
export const routeForPush = (data: Record<string, unknown> | undefined): string | null => {
  const screen = typeof data?.screen === "string" ? data.screen : null;
  const id = typeof data?.id === "string" ? data.id : null;
  if (screen === "hk_task" && id) return `/housekeeping/${id}`;
  if (screen === "approvals") return "/manager";
  return null;
};

/** Open the screen for notifications tapped while the app runs or that launched it. */
export const listenForTaps = () => {
  const open = (r: Notifications.NotificationResponse | null) => {
    const to = routeForPush(r?.notification.request.content.data);
    if (to) router.push(to as never);
  };
  void Notifications.getLastNotificationResponseAsync().then(open);
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
};
