import type { ChipTone } from "@resovia/core/bookings";
import type { StatusTone } from "@resovia/ui";
import {
  Briefcase,
  Building2,
  Footprints,
  Globe,
  MonitorSmartphone,
  Phone,
  Store,
  type LucideIcon,
} from "lucide-react";

/** Chip colours on the calendar: Resovia tokens only. */
export const CHIP_CLASSES: Record<ChipTone, string> = {
  booked: "border-primary/40 bg-primary/10 text-foreground",
  in_house: "border-success/50 bg-success/15 text-foreground",
  payment_due: "border-danger/50 bg-danger/10 text-foreground",
  needs_cleaning: "border-warning/60 bg-warning/15 text-foreground",
  deal_price: "border-accent bg-accent/25 text-foreground",
  tentative: "border-dashed border-neutral/60 bg-card text-muted-foreground",
};

export const CHIP_DOT: Record<ChipTone, string> = {
  booked: "bg-primary",
  in_house: "bg-success",
  payment_due: "bg-danger",
  needs_cleaning: "bg-warning",
  deal_price: "bg-accent",
  tentative: "bg-neutral",
};

export const CHIP_TONES: ChipTone[] = [
  "booked",
  "in_house",
  "payment_due",
  "needs_cleaning",
  "deal_price",
  "tentative",
];

export const SOURCE_ICONS: Record<string, LucideIcon> = {
  direct: Store,
  walk_in: Footprints,
  phone: Phone,
  website: Globe,
  ota: MonitorSmartphone,
  agent: Briefcase,
  corporate: Building2,
};

export const STATUS_TONE: Record<string, StatusTone> = {
  tentative: "neutral",
  confirmed: "primary",
  checked_in: "success",
  checked_out: "info",
  cancelled: "danger",
  no_show: "warning",
};

export const PAYMENT_TONE: Record<string, StatusTone> = {
  unpaid: "danger",
  deposit_paid: "accent",
  partly_paid: "warning",
  paid: "success",
  overpaid: "info",
};

export const ROOM_STATUS_TONE: Record<string, StatusTone> = {
  vacant_clean: "success",
  vacant_dirty: "warning",
  occupied: "primary",
  out_of_order: "danger",
};
