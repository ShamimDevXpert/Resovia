import type { Feature } from "../entitlements";
import type { Permission } from "../roles";

/** Owner holds "*". Every AI check goes through this. */
export const hasPermission = (held: readonly string[], p: Permission): boolean =>
  held.includes("*") || held.includes(p);

export const featureOn = (features: ReadonlySet<Feature> | readonly Feature[], f: Feature) =>
  Array.isArray(features) ? features.includes(f) : (features as ReadonlySet<Feature>).has(f);
