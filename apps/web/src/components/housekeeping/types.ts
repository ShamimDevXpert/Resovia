import type {
  HkTaskSource,
  HkTaskStatus,
  HkTaskType,
  MaintenanceCategory,
  MaintenancePriority,
  MaintenanceStatus,
  TeamState,
} from "@resovia/core/housekeeping";

export type Person = { id: string; name: string };

export type HkTask = {
  id: string;
  roomId: string;
  roomNumber: string;
  roomTypeName: string;
  floor: number | null;
  type: HkTaskType;
  status: HkTaskStatus;
  source: HkTaskSource;
  businessDate: string;
  dueAt: string;
  assignee: Person | null;
  startedAt: string | null;
  finishedAt: string | null;
  inspectedAt: string | null;
  inspector: Person | null;
  inspectionNote: string | null;
  failCount: number;
  note: string | null;
  guestArriving: boolean;
  checklist: { done: number; total: number };
  version: number;
  updatedAt: string;
};

export type HkTaskDetail = HkTask & {
  items: {
    id: string;
    label: string;
    done: boolean;
    doneBy: Person | null;
    doneAt: string | null;
  }[];
};

export type HkBoard = {
  businessDate: string;
  timeZone: string;
  summary: { pending: number; cleaning: number; awaitingInspection: number; readyRooms: number };
  arrivingNotReady: string[];
  team: (Person & { state: TeamState })[];
  staff: Person[];
  rooms: { id: string; number: string; status: string; roomTypeName: string }[];
  tasks: HkTask[];
};

export type HkHistory = { page: number; pageSize: number; total: number; items: HkTask[] };

export type ChecklistTemplate = {
  id: string;
  taskType: HkTaskType;
  roomTypeId: string | null;
  roomTypeName: string | null;
  name: string;
  items: { label: string }[];
  isActive: boolean;
  version: number;
  updatedAt: string;
};

export type Ticket = {
  id: string;
  number: string;
  room: { id: string; number: string } | null;
  location: string | null;
  title: string;
  description: string | null;
  category: MaintenanceCategory;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  reportedBy: Person;
  assignee: Person | null;
  blocksRoom: boolean;
  createdAt: string;
  startedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: Person | null;
  resolutionNote: string | null;
  version: number;
};

export type TicketList = {
  staff: Person[];
  tickets: Ticket[];
  counts: { open: number; inProgress: number; blockingRooms: number };
};

/** What the signed-in member may do on these screens. */
export type HkAbilities = {
  userId: string;
  canWrite: boolean;
  /** Supervisor: inspect, assign anyone, cancel, run stay-over, edit checklists. */
  canInspect: boolean;
};
