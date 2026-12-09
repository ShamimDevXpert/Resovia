/**
 * Housekeeping rules shared by the database layer, the API and the screens.
 *
 * A task moves pending → assigned → cleaning → awaiting_inspection → ready.
 * A room becomes Ready (vacant_clean) only when an inspector passes it; a fail
 * sends the task back to cleaning with a note. Stay-over tasks are for rooms
 * with a guest in them, so they finish straight to ready (nobody sells an
 * occupied room, and there is nothing to inspect it for).
 */
import { addDays, type IsoDate } from "../rates/dates";
import type { RoomStatus } from "../rates/types";

export const HK_TASK_TYPES = ["checkout", "stay_over", "deep_clean", "touch_up"] as const;
export type HkTaskType = (typeof HK_TASK_TYPES)[number];

export const HK_TASK_STATUSES = [
  "pending",
  "assigned",
  "cleaning",
  "awaiting_inspection",
  "ready",
  "cancelled",
] as const;
export type HkTaskStatus = (typeof HK_TASK_STATUSES)[number];

/** Where a task came from. */
export const HK_TASK_SOURCES = ["checkout", "night_audit", "maintenance", "manual"] as const;
export type HkTaskSource = (typeof HK_TASK_SOURCES)[number];

export const OPEN_STATUSES: readonly HkTaskStatus[] = [
  "pending",
  "assigned",
  "cleaning",
  "awaiting_inspection",
];
export const isOpenStatus = (s: HkTaskStatus): boolean => OPEN_STATUSES.includes(s);

/** Minutes a task usually takes; the due time is based on it. */
export const STANDARD_MINUTES: Record<HkTaskType, number> = {
  checkout: 45,
  stay_over: 30,
  deep_clean: 120,
  touch_up: 20,
};

export const needsInspection = (type: HkTaskType): boolean => type !== "stay_over";

/* ---------- state machine ---------- */

export type HkAction = "assign" | "unassign" | "start" | "finish" | "pass" | "fail" | "cancel";

const FROM: Record<HkAction, readonly HkTaskStatus[]> = {
  assign: ["pending", "assigned"],
  unassign: ["assigned"],
  start: ["pending", "assigned"],
  finish: ["cleaning"],
  pass: ["awaiting_inspection"],
  fail: ["awaiting_inspection"],
  cancel: ["pending", "assigned", "cleaning", "awaiting_inspection"],
};

/** The status after `action`, or null when the action is not allowed from `status`. */
export const nextStatus = (
  status: HkTaskStatus,
  action: HkAction,
  type: HkTaskType,
): HkTaskStatus | null => {
  if (!FROM[action].includes(status)) return null;
  switch (action) {
    case "assign":
      return "assigned";
    case "unassign":
      return "pending";
    case "start":
      return "cleaning";
    case "finish":
      return needsInspection(type) ? "awaiting_inspection" : "ready";
    case "pass":
      return "ready";
    case "fail":
      return "cleaning";
    case "cancel":
      return "cancelled";
  }
};

/** Finishing needs every checklist item ticked. */
export const canFinish = (items: readonly { done: boolean }[]): boolean =>
  items.every((i) => i.done);

export const checklistProgress = (items: readonly { done: boolean }[]) => ({
  done: items.filter((i) => i.done).length,
  total: items.length,
});

/**
 * The room's housekeeping status and front-desk status after a task reaches
 * `status`. Null fields mean "leave as is".
 */
export const roomStateFor = (
  status: HkTaskStatus,
  type: HkTaskType,
  room: { status: RoomStatus },
): {
  housekeepingStatus: "clean" | "dirty" | "inspected" | "in_progress" | null;
  status: RoomStatus | null;
} => {
  switch (status) {
    case "cleaning":
      return { housekeepingStatus: "in_progress", status: null };
    case "awaiting_inspection":
      return { housekeepingStatus: "clean", status: null };
    case "ready":
      if (type === "stay_over") return { housekeepingStatus: "clean", status: null };
      return {
        housekeepingStatus: "inspected",
        status: room.status === "vacant_dirty" ? "vacant_clean" : null,
      };
    default:
      return { housekeepingStatus: null, status: null };
  }
};

/* ---------- due time ---------- */

/** UTC instant for a wall-clock "HH:MM" on `date` in `timeZone`. */
export const zonedTimeToUtc = (date: IsoDate, hhmm: string, timeZone: string): Date => {
  const guess = new Date(`${date}T${hhmm}:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(guess);
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const asIfUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guess.getTime() - (asIfUtc - guess.getTime()));
};

/**
 * When a task should be done: its standard time from creation, but never
 * later than the check-in time of a guest arriving into the room today.
 */
export const taskDueAt = (input: {
  type: HkTaskType;
  createdAt: Date;
  arrivalToday: boolean;
  businessDate: IsoDate;
  checkInTime: string;
  timeZone: string;
}): Date => {
  const standard = new Date(input.createdAt.getTime() + STANDARD_MINUTES[input.type] * 60_000);
  if (!input.arrivalToday) return standard;
  const checkIn = zonedTimeToUtc(input.businessDate, input.checkInTime, input.timeZone);
  return checkIn < standard && checkIn > input.createdAt ? checkIn : standard;
};

/* ---------- priority ---------- */

export type PriorityTask = {
  id: string;
  status: HkTaskStatus;
  type: HkTaskType;
  roomNumber: string;
  dueAt: string | Date;
  /** A guest checks in to this room today and has not yet arrived. */
  guestArriving: boolean;
};

const TYPE_RANK: Record<HkTaskType, number> = {
  checkout: 0,
  touch_up: 1,
  deep_clean: 2,
  stay_over: 3,
};

const naturalRoom = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });

/**
 * Sort key, lowest first:
 * 1. "Guest arriving, room not ready": open tasks for a room with an arrival today.
 * 2. Open before finished (ready, cancelled).
 * 3. Earlier due time.
 * 4. Checkout before touch-up before deep clean before stay-over.
 * 5. Room number, naturally (101 before 1001).
 */
export const comparePriority = (a: PriorityTask, b: PriorityTask): number => {
  const urgent = (t: PriorityTask) => (t.guestArriving && isOpenStatus(t.status) ? 0 : 1);
  const closed = (t: PriorityTask) => (isOpenStatus(t.status) ? 0 : 1);
  const due = (t: PriorityTask) => new Date(t.dueAt).getTime();
  return (
    urgent(a) - urgent(b) ||
    closed(a) - closed(b) ||
    due(a) - due(b) ||
    TYPE_RANK[a.type] - TYPE_RANK[b.type] ||
    naturalRoom(a.roomNumber, b.roomNumber) ||
    a.id.localeCompare(b.id)
  );
};

export const sortByPriority = <T extends PriorityTask>(tasks: readonly T[]): T[] =>
  [...tasks].sort(comparePriority);

/**
 * Rooms with a guest arriving today that are not ready to sell, in room order.
 * Drives the "Guest arriving, room not ready: 101, 104" banner.
 */
export const arrivingNotReady = (
  rooms: readonly { number: string; status: RoomStatus; guestArriving: boolean }[],
): string[] =>
  rooms
    .filter((r) => r.guestArriving && r.status !== "vacant_clean")
    .map((r) => r.number)
    .sort(naturalRoom);

/* ---------- summary strip ---------- */

export const summarize = (
  tasks: readonly { status: HkTaskStatus }[],
  rooms: readonly { status: RoomStatus; isActive: boolean }[],
) => ({
  pending: tasks.filter((t) => t.status === "pending" || t.status === "assigned").length,
  cleaning: tasks.filter((t) => t.status === "cleaning").length,
  awaitingInspection: tasks.filter((t) => t.status === "awaiting_inspection").length,
  readyRooms: rooms.filter((r) => r.isActive && r.status === "vacant_clean").length,
});

/* ---------- team now ---------- */

export type TeamTask = PriorityTask & {
  assignedTo: string | null;
  finishedAt: string | Date | null;
  checklist: { done: number; total: number };
};

export type TeamState =
  | { kind: "cleaning"; roomNumber: string; done: number; total: number }
  | { kind: "waiting_inspection"; roomNumber: string }
  | { kind: "next"; roomNumber: string }
  | { kind: "free" };

/**
 * One line per housekeeper for the "Team now" strip: what they are cleaning,
 * else the room they finished that waits for inspection, else their next room
 * by priority, else free.
 */
export const teamNow = <S extends { id: string }>(
  staff: readonly S[],
  tasks: readonly TeamTask[],
): (S & { state: TeamState })[] => {
  const ordered = sortByPriority(tasks);
  return staff.map((person) => {
    const mine = ordered.filter((t) => t.assignedTo === person.id);
    const cleaning = mine.find((t) => t.status === "cleaning");
    if (cleaning) {
      return {
        ...person,
        state: {
          kind: "cleaning" as const,
          roomNumber: cleaning.roomNumber,
          ...cleaning.checklist,
        },
      };
    }
    const waiting = mine
      .filter((t) => t.status === "awaiting_inspection")
      .sort(
        (a, b) => new Date(b.finishedAt ?? 0).getTime() - new Date(a.finishedAt ?? 0).getTime(),
      )[0];
    if (waiting) {
      return {
        ...person,
        state: { kind: "waiting_inspection" as const, roomNumber: waiting.roomNumber },
      };
    }
    const next = mine.find((t) => t.status === "assigned" || t.status === "pending");
    if (next) return { ...person, state: { kind: "next" as const, roomNumber: next.roomNumber } };
    return { ...person, state: { kind: "free" as const } };
  });
};

/* ---------- stay-over (night audit seam) ---------- */

/**
 * A stay needs a stay-over clean on `businessDate` when the guest is in house,
 * arrived on an earlier day and is still here tonight (leaves after today).
 * Arrival day gets no service; departure day gets a checkout task instead.
 */
export const needsStayOver = (
  stay: { checkIn: IsoDate; checkOut: IsoDate; bookingStatus: string },
  businessDate: IsoDate,
): boolean =>
  stay.bookingStatus === "checked_in" &&
  stay.checkIn < businessDate &&
  stay.checkOut > businessDate;

/** The business date a night audit run for `closedDate` opens (the next day). */
export const nextBusinessDate = (closedDate: IsoDate): IsoDate => addDays(closedDate, 1);

/* ---------- checklists ---------- */

export type ChecklistItemTemplate = { label: string };

/** Default checklists, created per property the first time housekeeping is used. */
export const DEFAULT_CHECKLISTS: Record<
  HkTaskType,
  { name: { en: string; bn: string }; items: { en: string; bn: string }[] }
> = {
  checkout: {
    name: { en: "Check-out cleaning", bn: "চেক-আউট পরিষ্কার" },
    items: [
      { en: "Strip and remake beds with fresh linen", bn: "নতুন চাদর দিয়ে বিছানা করুন" },
      { en: "Clean and disinfect bathroom", bn: "বাথরুম পরিষ্কার ও জীবাণুমুক্ত করুন" },
      { en: "Replace towels and toiletries", bn: "তোয়ালে ও টয়লেট্রিজ বদলান" },
      { en: "Dust surfaces and furniture", bn: "আসবাব ও তল ধুলামুক্ত করুন" },
      { en: "Vacuum and mop the floor", bn: "মেঝে ভ্যাকুয়াম ও মুছুন" },
      { en: "Empty bins", bn: "ময়লার ঝুড়ি খালি করুন" },
      { en: "Check minibar and restock", bn: "মিনিবার দেখে পূরণ করুন" },
      { en: "Check lights, AC and TV work", bn: "লাইট, এসি ও টিভি চলে কিনা দেখুন" },
    ],
  },
  stay_over: {
    name: { en: "Stay-over cleaning", bn: "অবস্থানকালীন পরিষ্কার" },
    items: [
      { en: "Make the bed", bn: "বিছানা গুছিয়ে দিন" },
      { en: "Clean bathroom", bn: "বাথরুম পরিষ্কার করুন" },
      { en: "Replace used towels", bn: "ব্যবহৃত তোয়ালে বদলান" },
      { en: "Empty bins", bn: "ময়লার ঝুড়ি খালি করুন" },
      { en: "Restock water and amenities", bn: "পানি ও সামগ্রী পূরণ করুন" },
    ],
  },
  deep_clean: {
    name: { en: "Deep cleaning", bn: "গভীর পরিষ্কার" },
    items: [
      { en: "Turn and vacuum mattress", bn: "ম্যাট্রেস উল্টে ভ্যাকুয়াম করুন" },
      { en: "Wash curtains", bn: "পর্দা ধুয়ে দিন" },
      { en: "Clean behind and under furniture", bn: "আসবাবের পেছনে ও নিচে পরিষ্কার করুন" },
      { en: "Descale bathroom fittings", bn: "বাথরুম ফিটিংস থেকে দাগ তুলুন" },
      { en: "Clean AC filter", bn: "এসি ফিল্টার পরিষ্কার করুন" },
      { en: "Wash windows", bn: "জানালা ধুয়ে দিন" },
    ],
  },
  touch_up: {
    name: { en: "Touch-up after maintenance", bn: "রক্ষণাবেক্ষণের পর পরিষ্কার" },
    items: [
      { en: "Remove dust and debris from repair", bn: "মেরামতের ধুলা ও আবর্জনা সরান" },
      { en: "Wipe surfaces", bn: "তল মুছে দিন" },
      { en: "Check the repair works", bn: "মেরামত ঠিক আছে কিনা দেখুন" },
    ],
  },
};

/* ---------- maintenance ---------- */

export const MAINTENANCE_CATEGORIES = [
  "plumbing",
  "electrical",
  "ac",
  "furniture",
  "appliance",
  "internet",
  "other",
] as const;
export type MaintenanceCategory = (typeof MAINTENANCE_CATEGORIES)[number];

export const MAINTENANCE_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type MaintenancePriority = (typeof MAINTENANCE_PRIORITIES)[number];

export const MAINTENANCE_STATUSES = ["open", "in_progress", "resolved", "cancelled"] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

export type MaintenanceAction = "start" | "resolve" | "cancel";

export const nextTicketStatus = (
  status: MaintenanceStatus,
  action: MaintenanceAction,
): MaintenanceStatus | null => {
  if (status === "resolved" || status === "cancelled") return null;
  if (action === "start") return status === "open" ? "in_progress" : null;
  return action === "resolve" ? "resolved" : "cancelled";
};

/**
 * How to end a room block when its ticket closes on `today`: a block that
 * started before today ends today (end is exclusive); one that starts today or
 * later never took effect and is removed.
 */
export const endBlock = (
  block: { startDate: IsoDate },
  today: IsoDate,
): { kind: "end"; endDate: IsoDate } | { kind: "delete" } =>
  block.startDate < today ? { kind: "end", endDate: today } : { kind: "delete" };

const PRIORITY_RANK: Record<MaintenancePriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};
const TICKET_STATUS_RANK: Record<MaintenanceStatus, number> = {
  in_progress: 0,
  open: 1,
  resolved: 2,
  cancelled: 3,
};

/** Open work first, then by urgency, then oldest first. */
export const compareTickets = (
  a: { status: MaintenanceStatus; priority: MaintenancePriority; createdAt: string | Date },
  b: { status: MaintenanceStatus; priority: MaintenancePriority; createdAt: string | Date },
): number =>
  TICKET_STATUS_RANK[a.status] - TICKET_STATUS_RANK[b.status] ||
  PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
  new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
