import type { Feature } from "../entitlements";
import { PAID_FROM, type PaidFrom } from "../expenses";
import {
  HK_TASK_TYPES,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_PRIORITIES,
  type HkTaskType,
  type MaintenanceCategory,
  type MaintenancePriority,
} from "../housekeeping";
import { MAX_QTY_MILLI, moveValue } from "../inventory";
import type { Permission } from "../roles";
import { hasPermission } from "./permissions";

/**
 * Drafts are work the assistant prepared for a person to approve. A draft
 * changes nothing; Approve runs the module's own write with the approver's
 * permission. The payload is checked twice: loosely when the draft is saved
 * (a receipt may not match a stock item yet) and strictly before approval.
 */

export const DRAFT_KINDS = [
  "hk_task",
  "maintenance_ticket",
  "guest_reply",
  "expense",
  "stock_in",
] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const DRAFT_STATUSES = ["pending", "approved", "rejected", "failed"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export type DraftRule = {
  /** Needed to approve, and to propose from chat. */
  permission: Permission;
  feature: Feature;
  /** The chat may propose it (receipts come from an upload instead). */
  fromChat: boolean;
  label: { en: string; bn: string };
};

export const DRAFT_RULES: Record<DraftKind, DraftRule> = {
  hk_task: {
    permission: "housekeeping:write",
    feature: "housekeeping",
    fromChat: true,
    label: { en: "Housekeeping task", bn: "হাউসকিপিং কাজ" },
  },
  maintenance_ticket: {
    permission: "housekeeping:write",
    feature: "housekeeping",
    fromChat: true,
    label: { en: "Maintenance ticket", bn: "রক্ষণাবেক্ষণ টিকিট" },
  },
  guest_reply: {
    permission: "guests:write",
    feature: "guests",
    fromChat: true,
    label: { en: "Guest reply", bn: "অতিথিকে উত্তর" },
  },
  expense: {
    permission: "expenses:write",
    feature: "expenses",
    fromChat: false,
    label: { en: "Expense", bn: "খরচ" },
  },
  stock_in: {
    permission: "inventory:write",
    feature: "inventory",
    fromChat: false,
    label: { en: "Stock in", bn: "স্টক ইন" },
  },
};

export const isDraftKind = (v: string): v is DraftKind =>
  (DRAFT_KINDS as readonly string[]).includes(v);

export const canApproveDraft = (permissions: readonly string[], kind: DraftKind) =>
  hasPermission(permissions, DRAFT_RULES[kind].permission);

export type DraftAction = "edit" | "approve" | "reject" | "fail";

/** Only a pending draft moves; approved, rejected and failed are final. */
export const nextDraftStatus = (status: DraftStatus, action: DraftAction): DraftStatus | null => {
  if (status !== "pending") return null;
  switch (action) {
    case "edit":
      return "pending";
    case "approve":
      return "approved";
    case "reject":
      return "rejected";
    case "fail":
      return "failed";
  }
};

/* ---------- payloads ---------- */

export type HkTaskPayload = { roomId: string; type: HkTaskType; note?: string | null };
export type MaintenancePayload = {
  roomId?: string | null;
  location?: string | null;
  title: string;
  description?: string | null;
  category: MaintenanceCategory;
  priority: MaintenancePriority;
  blockRoom?: boolean;
};
export type GuestReplyPayload = { bookingId: string; body: string };
export type ReceiptRef = { key: string; contentType: string };
export type ExpensePayload = {
  description: string;
  amountPaisa: number;
  paidFrom: PaidFrom;
  expenseDate?: string | null;
  categoryId?: string | null;
  supplierId?: string | null;
  reference?: string | null;
  receipt?: ReceiptRef | null;
};
export type StockInLine = {
  /** Null until matched to a stock item. */
  itemId: string | null;
  name: string;
  quantityMilli: number;
  unitCostPaisa: number;
};
export type StockInPayload = {
  supplierId: string | null;
  note?: string | null;
  lines: StockInLine[];
  receipt?: ReceiptRef | null;
};

export type DraftPayloads = {
  hk_task: HkTaskPayload;
  maintenance_ticket: MaintenancePayload;
  guest_reply: GuestReplyPayload;
  expense: ExpensePayload;
  stock_in: StockInPayload;
};

export type DraftProblem = { field: string; code: string };
export type CheckResult<K extends DraftKind> =
  | { ok: true; value: DraftPayloads[K]; problems: DraftProblem[] }
  | { ok: false; problems: DraftProblem[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null;
const optStr = (v: unknown, max: number): string | null | undefined =>
  v == null || v === "" ? null : (str(v, max) ?? undefined);
const isPaisa = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 1_000_000_000_00;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const receiptOf = (v: unknown, problems: DraftProblem[]): ReceiptRef | null => {
  if (v == null) return null;
  if (isObj(v) && typeof v.key === "string" && typeof v.contentType === "string")
    return { key: v.key, contentType: v.contentType };
  problems.push({ field: "receipt", code: "invalid" });
  return null;
};

const checkers: {
  [K in DraftKind]: (p: Record<string, unknown>, strict: boolean) => CheckResult<K>;
} = {
  hk_task: (p) => {
    const problems: DraftProblem[] = [];
    if (!isUuid(p.roomId)) problems.push({ field: "roomId", code: "required" });
    if (!(HK_TASK_TYPES as readonly unknown[]).includes(p.type))
      problems.push({ field: "type", code: "invalid" });
    const note = optStr(p.note, 500);
    if (note === undefined) problems.push({ field: "note", code: "too_long" });
    if (problems.length) return { ok: false, problems };
    return {
      ok: true,
      problems,
      value: { roomId: p.roomId as string, type: p.type as HkTaskType, note: note ?? null },
    };
  },
  maintenance_ticket: (p) => {
    const problems: DraftProblem[] = [];
    const title = str(p.title, 120);
    if (!title) problems.push({ field: "title", code: "required" });
    const roomId = p.roomId == null ? null : isUuid(p.roomId) ? p.roomId : undefined;
    if (roomId === undefined) problems.push({ field: "roomId", code: "invalid" });
    const location = optStr(p.location, 120);
    if (!roomId && !location) problems.push({ field: "location", code: "required" });
    const description = optStr(p.description, 1000);
    if (description === undefined) problems.push({ field: "description", code: "too_long" });
    if (!(MAINTENANCE_CATEGORIES as readonly unknown[]).includes(p.category))
      problems.push({ field: "category", code: "invalid" });
    if (!(MAINTENANCE_PRIORITIES as readonly unknown[]).includes(p.priority))
      problems.push({ field: "priority", code: "invalid" });
    const blockRoom = p.blockRoom === true;
    if (blockRoom && !roomId) problems.push({ field: "blockRoom", code: "needs_room" });
    if (problems.length) return { ok: false, problems };
    return {
      ok: true,
      problems,
      value: {
        roomId: roomId ?? null,
        location: location ?? null,
        title: title!,
        description: description ?? null,
        category: p.category as MaintenanceCategory,
        priority: p.priority as MaintenancePriority,
        blockRoom,
      },
    };
  },
  guest_reply: (p) => {
    const problems: DraftProblem[] = [];
    if (!isUuid(p.bookingId)) problems.push({ field: "bookingId", code: "required" });
    const body = str(p.body, 2000);
    if (!body) problems.push({ field: "body", code: "required" });
    if (problems.length) return { ok: false, problems };
    return { ok: true, problems, value: { bookingId: p.bookingId as string, body: body! } };
  },
  expense: (p, strict) => {
    const problems: DraftProblem[] = [];
    const description = str(p.description, 200);
    if (!description) problems.push({ field: "description", code: "required" });
    if (!isPaisa(p.amountPaisa)) problems.push({ field: "amountPaisa", code: "invalid" });
    if (!(PAID_FROM as readonly unknown[]).includes(p.paidFrom))
      problems.push({ field: "paidFrom", code: "invalid" });
    const expenseDate =
      p.expenseDate == null
        ? null
        : typeof p.expenseDate === "string" && ISO.test(p.expenseDate)
          ? p.expenseDate
          : undefined;
    if (expenseDate === undefined) problems.push({ field: "expenseDate", code: "invalid" });
    for (const f of ["categoryId", "supplierId"] as const)
      if (p[f] != null && !isUuid(p[f])) problems.push({ field: f, code: "invalid" });
    const reference = optStr(p.reference, 100);
    if (reference === undefined) problems.push({ field: "reference", code: "too_long" });
    const receipt = receiptOf(p.receipt, problems);
    const hard = problems.filter((x) => strict || x.field !== "amountPaisa");
    if (hard.length) return { ok: false, problems };
    return {
      ok: true,
      problems,
      value: {
        description: description!,
        amountPaisa: p.amountPaisa as number,
        paidFrom: p.paidFrom as PaidFrom,
        expenseDate: expenseDate ?? null,
        categoryId: (p.categoryId as string | null | undefined) ?? null,
        supplierId: (p.supplierId as string | null | undefined) ?? null,
        reference: reference ?? null,
        receipt,
      },
    };
  },
  stock_in: (p, strict) => {
    const problems: DraftProblem[] = [];
    const supplierId =
      p.supplierId == null ? null : isUuid(p.supplierId) ? p.supplierId : undefined;
    if (supplierId === undefined) problems.push({ field: "supplierId", code: "invalid" });
    if (strict && !supplierId) problems.push({ field: "supplierId", code: "required" });
    const note = optStr(p.note, 500);
    if (note === undefined) problems.push({ field: "note", code: "too_long" });
    const receipt = receiptOf(p.receipt, problems);
    const lines: StockInLine[] = [];
    if (!Array.isArray(p.lines) || p.lines.length === 0 || p.lines.length > 100) {
      problems.push({ field: "lines", code: "required" });
    } else {
      p.lines.forEach((raw, i) => {
        if (!isObj(raw)) return problems.push({ field: `lines.${i}`, code: "invalid" });
        const itemId = raw.itemId == null ? null : isUuid(raw.itemId) ? raw.itemId : undefined;
        if (itemId === undefined) problems.push({ field: `lines.${i}.itemId`, code: "invalid" });
        if (strict && !itemId) problems.push({ field: `lines.${i}.itemId`, code: "required" });
        const name = str(raw.name, 120) ?? "";
        const q = raw.quantityMilli;
        const qtyOk =
          typeof q === "number" && Number.isSafeInteger(q) && q > 0 && q <= MAX_QTY_MILLI;
        if (!qtyOk) problems.push({ field: `lines.${i}.quantityMilli`, code: "invalid" });
        const c = raw.unitCostPaisa;
        const costOk = typeof c === "number" && Number.isSafeInteger(c) && c >= 0;
        if (!costOk) problems.push({ field: `lines.${i}.unitCostPaisa`, code: "invalid" });
        lines.push({
          itemId: itemId ?? null,
          name,
          quantityMilli: qtyOk ? (q as number) : 0,
          unitCostPaisa: costOk ? (c as number) : 0,
        });
      });
    }
    const hard = strict
      ? problems
      : problems.filter(
          (x) =>
            x.code === "invalid" &&
            !x.field.endsWith("quantityMilli") &&
            !x.field.endsWith("unitCostPaisa"),
        );
    if (hard.length) return { ok: false, problems };
    return {
      ok: true,
      problems,
      value: { supplierId: supplierId ?? null, note: note ?? null, lines, receipt },
    };
  },
};

/**
 * Check a payload. `strict` is for approval: every id matched, every amount
 * set. Loose mode keeps a receipt draft that still needs a person's edits and
 * reports what is missing in `problems`.
 */
export const checkDraft = <K extends DraftKind>(
  kind: K,
  payload: unknown,
  opts: { strict: boolean },
): CheckResult<K> => {
  if (!isObj(payload)) return { ok: false, problems: [{ field: "payload", code: "invalid" }] };
  return checkers[kind](payload, opts.strict) as CheckResult<K>;
};

/** Ready to approve: strict check passes and nothing is flagged. */
export const readyToApprove = (kind: DraftKind, payload: unknown, flags: readonly string[]) =>
  flags.length === 0 && checkDraft(kind, payload, { strict: true }).ok;

export const stockInTotal = (lines: readonly StockInLine[]): number =>
  lines.reduce((s, l) => s + moveValue(l.quantityMilli, l.unitCostPaisa), 0);
