import type { Feature, RoleKey } from "@resovia/core";

/*
 * The parts of /api/v1 responses the Staff app reads. The server sends more;
 * these stay small on purpose so the app keeps working when fields are added.
 */

export type Me = {
  user: { id: string; name: string; email: string; phoneNumber: string | null; locale: string };
  memberships: { tenantId: string; tenantName: string; role: string }[];
  current: {
    tenantId: string;
    tenantName: string;
    role: RoleKey;
    permissions: string[];
    features: Feature[];
    properties: { id: string; name: string; type: string; timezone: string }[];
    billing: { readOnly: boolean };
  } | null;
};

export type Person = { id: string; name: string };

export type HkStatus =
  "pending" | "assigned" | "cleaning" | "awaiting_inspection" | "ready" | "cancelled";
export type HkType = "checkout" | "stay_over" | "deep_clean" | "touch_up";

export type HkTask = {
  id: string;
  roomId: string;
  roomNumber: string;
  roomTypeName: string;
  floor: number | null;
  type: HkType;
  status: HkStatus;
  dueAt: string;
  assignee: Person | null;
  inspectionNote: string | null;
  failCount: number;
  note: string | null;
  guestArriving: boolean;
  checklist: { done: number; total: number };
  version: number;
};

export type HkTaskDetail = HkTask & {
  items: { id: string; label: string; done: boolean }[];
};

export type HkBoard = {
  businessDate: string;
  timeZone: string;
  summary: { pending: number; cleaning: number; awaitingInspection: number; readyRooms: number };
  tasks: HkTask[];
};

export type TableState = "free" | "queued" | "preparing" | "served" | "needs_approval" | "closed";

export type MenuItem = {
  id: string;
  name: string;
  nameBn: string | null;
  pricePaisa: number;
  modifiers: { id: string; name: string; nameBn: string | null; priceDeltaPaisa: number }[];
};
export type MenuCategory = { id: string; name: string; nameBn: string | null; items: MenuItem[] };

export type OrderItem = {
  id: string;
  name: string;
  nameBn: string | null;
  quantity: number;
  lineTotalPaisa: number;
  note: string | null;
  kdsStatus: "queued" | "preparing" | "ready" | "served" | "void";
  awaitingApproval: boolean;
  modifiers: { id: string; name: string }[];
};

export type Order = {
  id: string;
  code: string;
  type: string;
  status: string;
  state: TableState | null;
  readyCount: number;
  pendingCount: number;
  table: { id: string; name: string } | null;
  room: { id: string; number: string } | null;
  guestName: string | null;
  covers: number | null;
  subtotalPaisa: number;
  discountPaisa: number;
  serviceChargePaisa: number;
  vatPaisa: number;
  totalPaisa: number;
  minutesOpen: number;
  version: number;
  items: OrderItem[];
};

export type PosBoard = {
  outlet: { id: string; name: string };
  tables: {
    id: string;
    name: string;
    seats: number;
    area: string | null;
    state: TableState;
    order: {
      id: string;
      code: string;
      minutesOpen: number;
      totalPaisa: number;
      readyCount: number;
    } | null;
  }[];
  orders: Order[];
  menu: MenuCategory[];
};

export type Outlet = { id: string; name: string; kind: string; isActive: boolean };

export type BookingStatus =
  "tentative" | "confirmed" | "checked_in" | "checked_out" | "cancelled" | "no_show";

export type DeskRow = {
  id: string;
  code: string;
  status: BookingStatus;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guestName: string;
  guestPhone: string | null;
  rooms: string[];
  total: number;
  paid: number;
  balance: number;
  version: number;
};

export type DeskDay = {
  date: string;
  arrivals: DeskRow[];
  departures: DeskRow[];
  inHouse: DeskRow[];
};

export type GuestHit = {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  isVip: boolean;
};

export type DayState = "present" | "half_day" | "absent" | "leave" | "off" | "not_marked";
export type Remark = { kind: string; minutes?: number };

export type MyAttendance = {
  staff: { id: string; employeeCode: string; name: string } | null;
  today: string;
  timeZone: string;
  settings: {
    selfCheckIn: boolean;
    hasFence: boolean;
    radiusM: number;
    outsideFence: "flag" | "refuse";
    requireLocation: boolean;
  };
  day: {
    state: DayState;
    checkIn: string | null;
    checkOut: string | null;
    shift: { name: string; startTime: string; endTime: string } | null;
    remarks: Remark[];
  } | null;
  open: { workDate: string; checkInAt: string } | null;
  recent: { date: string; state: DayState; checkIn: string | null; checkOut: string | null }[];
};

export type SelfCheckResult = {
  action: "in" | "out";
  clock: string;
  lateMinutes: number;
  inside: boolean | null;
  distanceM: number | null;
};

export type AttendanceDay = {
  date: string;
  today: string;
  mode: "easy" | "full";
  summary: { present: number; absent: number; notMarked: number; leave: number };
  rows: {
    staff: { id: string; employeeCode: string; name: string; designation: string | null };
    state: DayState;
    checkIn: string | null;
    checkOut: string | null;
    remarks: Remark[];
    record: { id: string; version: number } | null;
    edit: "direct" | "correction";
  }[];
};

export type Correction = {
  id: string;
  staff: { id: string; name: string };
  date: string;
  before: { status: DayState; checkIn: string | null; checkOut: string | null } | null;
  requested: { status: DayState; checkIn: string | null; checkOut: string | null };
  reason: string;
  requestedBy: Person;
};

export type LeaveRequest = {
  id: string;
  staff: { id: string; name: string };
  leaveType: { name: string; nameBn: string | null };
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: string;
  requestedBy: Person;
  version: number;
};

export type SelfCheckSettings = {
  selfCheckIn: boolean;
  fence: { lat: number; lng: number; radiusM: number } | null;
  radiusM: number;
  outsideFence: "flag" | "refuse";
  requireLocation: boolean;
};

export type BookingDetail = {
  id: string;
  code: string;
  status: BookingStatus;
  version: number;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  notes: string | null;
  today: string;
  guest: {
    id: string;
    fullName: string;
    phone: string | null;
    email: string | null;
    isVip: boolean;
  };
  rooms: { lineId: string; roomTypeName: string; roomNumber: string | null; nights: number }[];
  totals: { total: number; paid: number; balance: number };
};
