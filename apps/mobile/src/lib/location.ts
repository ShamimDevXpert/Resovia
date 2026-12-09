import * as Location from "expo-location";

export type Fix = { lat: number; lng: number; accuracyM: number | null };

export type FixResult = { ok: true; fix: Fix } | { ok: false; reason: "denied" | "unavailable" };

/**
 * The phone's position for a check-in. Uses a fresh fix when it comes within
 * 15 s, else the last known one (indoors GPS can be slow).
 */
export const currentFix = async (): Promise<FixResult> => {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== "granted") return { ok: false, reason: "denied" };
  const toFix = (p: Location.LocationObject): Fix => ({
    lat: p.coords.latitude,
    lng: p.coords.longitude,
    accuracyM: p.coords.accuracy ?? null,
  });
  try {
    const fresh = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
    ]);
    if (fresh) return { ok: true, fix: toFix(fresh) };
    const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
    if (last) return { ok: true, fix: toFix(last) };
  } catch {
    // fall through
  }
  return { ok: false, reason: "unavailable" };
};
