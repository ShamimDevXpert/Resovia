/** Shapes returned by /api/v1/properties/:propertyId/... for the Rooms and Rates screens. */
export type RoomStatus = "vacant_clean" | "vacant_dirty" | "occupied" | "out_of_order";
export type HousekeepingStatus = "clean" | "dirty" | "inspected" | "in_progress" | "do_not_disturb";
export type BlockReason = "maintenance" | "renovation" | "deep_cleaning" | "owner_use" | "other";

export type RoomType = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  baseRatePaisa: number;
  extraBedRatePaisa: number;
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  bedType: string | null;
  sizeSqm: number | null;
  amenities: string[];
  sortOrder: number;
  isActive: boolean;
  roomCount: number;
};

export type Room = {
  id: string;
  roomTypeId: string;
  number: string;
  floor: number | null;
  features: string[];
  status: RoomStatus;
  housekeepingStatus: HousekeepingStatus;
  notes: string | null;
  isActive: boolean;
};

export type RoomBlock = {
  id: string;
  roomId: string;
  startDate: string;
  endDate: string | null;
  reason: BlockReason;
  note: string | null;
};

export type AvailabilityDay = {
  date: string;
  total: number;
  blocked: number;
  booked: number;
  free: number;
  oversold: number;
  price: number;
  priceSource: "override" | "seasonal" | "weekend" | "base";
  closed: boolean;
  minStay: number;
};
export type AvailabilityRow = { roomTypeId: string; roomTypeName: string; days: AvailabilityDay[] };

export type RatePlan = {
  id: string;
  kind: "seasonal" | "weekend";
  name: string;
  roomTypeId: string | null;
  startDate: string | null;
  endDate: string | null;
  daysOfWeek: number[];
  adjustmentMode: "fixed" | "amount" | "percent";
  adjustmentValue: number;
  priority: number;
  isActive: boolean;
};

export type Discount = {
  id: string;
  name: string;
  type: "percent" | "fixed";
  value: number;
  roomTypeIds: string[];
  validFrom: string | null;
  validTo: string | null;
  minNights: number;
  maxDiscountPaisa: number | null;
  autoApply: boolean;
  isActive: boolean;
  promoCodeCount: number;
};

export type PromoCode = {
  id: string;
  discountId: string;
  code: string;
  maxUses: number | null;
  usedCount: number;
  perGuestLimit: number | null;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
};

export const ROOM_STATUSES: RoomStatus[] = [
  "vacant_clean",
  "vacant_dirty",
  "occupied",
  "out_of_order",
];
export const HK_STATUSES: HousekeepingStatus[] = [
  "clean",
  "dirty",
  "inspected",
  "in_progress",
  "do_not_disturb",
];
export const BLOCK_REASONS: BlockReason[] = [
  "maintenance",
  "renovation",
  "deep_cleaning",
  "owner_use",
  "other",
];
export const AMENITIES = [
  "wifi",
  "ac",
  "tv",
  "hot_water",
  "minibar",
  "balcony",
  "sea_view",
  "garden_view",
  "kitchenette",
  "sofa_bed",
  "bathtub",
  "safe",
  "work_desk",
  "breakfast",
] as const;

export const STATUS_TONE = {
  vacant_clean: "success",
  vacant_dirty: "warning",
  occupied: "info",
  out_of_order: "danger",
} as const;
export const HK_TONE = {
  clean: "success",
  dirty: "warning",
  inspected: "primary",
  in_progress: "info",
  do_not_disturb: "neutral",
} as const;

/** "2027-03-05" → "5 Mar 2027" (or Bangla), never shifted by the browser's zone. */
export function formatDate(date: string, locale: "en" | "bn", withYear = true): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
