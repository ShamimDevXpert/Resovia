import type { PlanCode, RoleKey } from "@resovia/core";
import type {
  AttendanceStatus,
  CorrectionStatus,
  DayState,
  DaySummary,
  EmploymentType,
  HrMode,
  LeaveStatus,
  PayrollLine,
  Remark,
  SalaryBasis,
  StaffStatus,
} from "@resovia/core/staff";

export type ModeState = {
  mode: HrMode;
  storedMode: HrMode;
  today: string;
  timeZone: string;
  fullHrInPlan: boolean;
  fullHrPlan: PlanCode;
  pending: { corrections: number; leave: number };
};

export type StaffAbilities = {
  userId: string;
  canWrite: boolean;
  canApprove: boolean;
  canPayroll: boolean;
  canChangeRoles: boolean;
};

export type StaffRef = {
  id: string;
  employeeCode: string;
  name: string;
  department: string | null;
  designation: string | null;
};

export type Shift = {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  graceMinutes: number;
  color: string;
  isActive: boolean;
  version: number;
};

export type Department = {
  id: string;
  name: string;
  nameBn: string | null;
  sort: number;
  isActive: boolean;
  headcount: number;
  version: number;
};

export type Person = {
  id: string;
  employeeCode: string;
  name: string;
  phone: string | null;
  email: string | null;
  department: { id: string; name: string } | null;
  designation: string | null;
  propertyId: string | null;
  employmentType: EmploymentType;
  joinedOn: string | null;
  leftOn: string | null;
  status: StaffStatus;
  userId: string | null;
  role: RoleKey | null;
  membershipStatus: string | null;
  defaultShiftId: string | null;
  weeklyOff: number[];
  salary: { basis: SalaryBasis; basePaisa: number } | null;
  notes: string | null;
  version: number;
};

export type PeopleData = { people: Person[]; departments: Department[]; shifts: Shift[] };

export type AttendanceRow = {
  staff: StaffRef;
  state: DayState;
  checkIn: string | null;
  checkOut: string | null;
  shift: { id: string; name: string; startTime: string; endTime: string } | null;
  remarks: Remark[];
  leaveType: string | null;
  note: string | null;
  record: { id: string; source: string; version: number } | null;
  edit: "direct" | "correction";
};

export type AttendanceDay = {
  date: string;
  today: string;
  timeZone: string;
  mode: HrMode;
  summary: DaySummary;
  pendingCorrections: number;
  rows: AttendanceRow[];
};

export type Correction = {
  id: string;
  staff: StaffRef;
  date: string;
  status: CorrectionStatus;
  before: { status: AttendanceStatus; checkIn: string | null; checkOut: string | null } | null;
  requested: { status: AttendanceStatus; checkIn: string | null; checkOut: string | null };
  reason: string;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

export type History = {
  month: string;
  dates: string[];
  today: string;
  rows: {
    staff: StaffRef;
    days: (DayState | null)[];
    late: number[];
    totals: {
      present: number;
      halfDays: number;
      absent: number;
      leave: number;
      off: number;
      notMarked: number;
      lateDays: number;
    };
  }[];
};

export type Overview = {
  today: string;
  timeZone: string;
  mode: HrMode;
  storedMode: HrMode;
  headcount: number;
  withLogin: number;
  summary: DaySummary;
  departments: { name: string; headcount: number; present: number }[];
  late: { id: string; name: string; employeeCode: string; minutes: number }[];
  onLeave: {
    id: string;
    name: string;
    employeeCode: string;
    until: string | null;
    type: string | null;
  }[];
  upcomingLeave: { id: string; name: string; startDate: string; endDate: string; type: string }[];
  pending: { corrections: number; leave: number };
};

export type ScheduleCell = {
  date: string;
  shiftId: string | null;
  off: boolean;
  explicit: boolean;
  leave: boolean;
};

export type WeekSchedule = {
  weekStart: string;
  dates: string[];
  today: string;
  shifts: Shift[];
  rows: {
    staff: { id: string; employeeCode: string; name: string; department: string | null };
    defaultShiftId: string | null;
    cells: (ScheduleCell | null)[];
    minutes: number;
  }[];
  coverage: Record<string, Record<string, number>>;
};

export type LeaveType = {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  paid: boolean;
  annualDays: number;
  isActive: boolean;
};

export type LeaveRequest = {
  id: string;
  staff: { id: string; employeeCode: string; name: string; department: string | null };
  leaveType: { id: string; name: string; nameBn: string | null; paid: boolean };
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: LeaveStatus;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  version: number;
};

export type LeaveOverview = {
  today: string;
  year: number;
  types: LeaveType[];
  requests: LeaveRequest[];
  counts: Record<LeaveStatus, number>;
  balances: {
    staff: { id: string; employeeCode: string; name: string };
    balances: {
      leaveTypeId: string;
      entitled: number;
      used: number;
      pending: number;
      remaining: number | null;
    }[];
  }[];
};

export type PayrollPreview = {
  month: string;
  from: string;
  to: string;
  days: number;
  complete: boolean;
  totalPaisa: number;
  rows: (PayrollLine & {
    staffId: string;
    employeeCode: string;
    name: string;
    department: string | null;
    designation: string | null;
  })[];
};

export type RoleInfo = {
  key: RoleKey;
  name: { en: string; bn: string };
  permissions: string[];
  members: { id: string; name: string; employeeCode: string }[];
};
