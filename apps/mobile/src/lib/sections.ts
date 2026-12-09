import type { StaffAppSection } from "@resovia/core/mobile";

/** Where each section of the app lives (expo-router paths). */
export const SECTION_PATH: Record<StaffAppSection, string> = {
  housekeeping: "/housekeeping",
  waiter: "/waiter",
  front_desk: "/desk",
  attendance: "/attendance",
  manager: "/manager",
};
