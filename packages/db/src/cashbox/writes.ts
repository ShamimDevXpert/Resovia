import {
  closeCheck,
  CountError,
  isCashCategory,
  isManualCategory,
  isValidPin,
  normaliseCount,
  type CashCategory,
  type CashDirection,
  type CloseCheck,
  type DenominationCount,
} from "@resovia/core/cashbox";
import { roleHasPermission, isRoleKey, type Permission } from "@resovia/core/roles";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { propertyToday } from "../bookings/context";
import { approvalPins, cashboxEntries, cashboxes, cashboxSessions } from "../schema/cashbox";
import { memberships, outlets, properties, roles } from "../schema/tenancy";
import { CashboxError, pgError } from "./errors";
import { hashPin, verifyPinHash } from "./pin";
import { postCashboxEntry, requireOpenCashboxSession, type CashActor } from "./seam";
import { expectedForSession } from "./totals";

/* ---------- drawers ---------- */

/**
 * Makes sure the property has its drawers: one at the front desk (not for a
 * restaurant-only property) and one per active outlet. Safe to run again.
 */
export const setupCashboxes = async (tx: Tx, propertyId: string, actor: CashActor) => {
  const [property] = await tx
    .select({ type: properties.type })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!property) throw new CashboxError("not_found", "Property not found.");
  const created: string[] = [];
  if (property.type !== "restaurant") {
    const rows = await tx
      .insert(cashboxes)
      .values({
        tenantId: actor.tenantId,
        propertyId,
        kind: "front_desk",
        name: "Front desk",
      })
      .onConflictDoNothing()
      .returning({ id: cashboxes.id });
    created.push(...rows.map((r) => r.id));
  }
  const outletRows = await tx
    .select({ id: outlets.id, name: outlets.name })
    .from(outlets)
    .where(and(eq(outlets.propertyId, propertyId), eq(outlets.isActive, true)));
  for (const o of outletRows) {
    const rows = await tx
      .insert(cashboxes)
      .values({
        tenantId: actor.tenantId,
        propertyId,
        kind: "restaurant",
        outletId: o.id,
        name: o.name,
      })
      .onConflictDoNothing()
      .returning({ id: cashboxes.id });
    created.push(...rows.map((r) => r.id));
  }
  return { created };
};

const loadCashbox = async (tx: Tx, propertyId: string, cashboxId: string) => {
  const [box] = await tx
    .select()
    .from(cashboxes)
    .where(and(eq(cashboxes.id, cashboxId), eq(cashboxes.propertyId, propertyId)));
  if (!box) throw new CashboxError("not_found", "Cashbox not found.");
  return box;
};

/* ---------- open ---------- */

export const openCashboxSession = async (
  tx: Tx,
  input: { propertyId: string; cashboxId: string; floatPaisa: number },
  actor: CashActor,
) => {
  if (!Number.isSafeInteger(input.floatPaisa) || input.floatPaisa < 0)
    throw new CashboxError("invalid_request", "The opening float cannot be negative.");
  const box = await loadCashbox(tx, input.propertyId, input.cashboxId);
  if (!box.isActive) throw new CashboxError("invalid_request", "This cashbox is switched off.");
  const businessDate = await propertyToday(tx, input.propertyId);
  try {
    // A savepoint keeps the request's transaction usable after a unique violation.
    const [row] = await tx.transaction((sp) =>
      sp
        .insert(cashboxSessions)
        .values({
          tenantId: actor.tenantId,
          propertyId: input.propertyId,
          cashboxId: box.id,
          businessDate,
          openingFloatPaisa: input.floatPaisa,
          openedBy: actor.userId,
        })
        .returning(),
    );
    return row!;
  } catch (err) {
    if (pgError(err)?.constraint === "cashbox_sessions_one_open_uq")
      throw new CashboxError("already_open", "This cashbox is already open.");
    throw err;
  }
};

/* ---------- manual cash in / out ---------- */

export const recordCashMovement = async (
  tx: Tx,
  input: {
    propertyId: string;
    cashboxId: string;
    direction: CashDirection;
    category: string;
    amountPaisa: number;
    note?: string | null;
  },
  actor: CashActor,
) => {
  const box = await loadCashbox(tx, input.propertyId, input.cashboxId);
  if (
    !isCashCategory(input.category) ||
    !isManualCategory(box.kind, input.direction, input.category)
  )
    throw new CashboxError("invalid_request", "Pick a category for this kind of movement.");
  const { sessionId } = await requireOpenCashboxSession(tx, {
    propertyId: input.propertyId,
    cashboxId: box.id,
  });
  return postCashboxEntry(
    tx,
    {
      sessionId,
      direction: input.direction,
      category: input.category,
      amountPaisa: input.amountPaisa,
      note: input.note,
    },
    actor,
  );
};

/* ---------- handover ---------- */

/**
 * Restaurant cash reaches the front desk only as a handover: one entry out of
 * the outlet's drawer and one into the front desk drawer, sharing a handover
 * id, in the caller's transaction. Both drawers must be open.
 */
export const handoverToFrontDesk = async (
  tx: Tx,
  input: { propertyId: string; cashboxId: string; amountPaisa: number; note?: string | null },
  actor: CashActor,
) => {
  const box = await loadCashbox(tx, input.propertyId, input.cashboxId);
  if (box.kind !== "restaurant")
    throw new CashboxError("invalid_request", "Only a restaurant cashbox hands cash over.");
  const from = await requireOpenCashboxSession(tx, {
    propertyId: input.propertyId,
    cashboxId: box.id,
  });
  const to = await requireOpenCashboxSession(tx, { propertyId: input.propertyId });
  const handoverId = randomUUID();
  const note = input.note?.trim() || null;
  const out = await postCashboxEntry(
    tx,
    {
      sessionId: from.sessionId,
      direction: "out",
      category: "handover_out",
      amountPaisa: input.amountPaisa,
      note,
      handoverId,
    },
    actor,
  );
  const inn = await postCashboxEntry(
    tx,
    {
      sessionId: to.sessionId,
      direction: "in",
      category: "handover_in",
      amountPaisa: input.amountPaisa,
      note,
      handoverId,
    },
    actor,
  );
  return { handoverId, outEntryId: out.entryId, inEntryId: inn.entryId };
};

/* ---------- reversal ---------- */

const flip = (d: CashDirection): CashDirection => (d === "in" ? "out" : "in");

/**
 * Reverses an entry while its day is open: a new entry with the opposite
 * direction and the same category. A handover is reversed on both sides.
 * Payment entries are corrected by a refund in Payments, not here.
 */
export const reverseCashboxEntry = async (
  tx: Tx,
  input: {
    propertyId: string;
    entryId: string;
    note: string;
    /** Set by Expenses and Other services when they void their own entry. */
    fromSource?: "expense" | "service_order";
  },
  actor: CashActor,
) => {
  const note = input.note.trim();
  if (!note) throw new CashboxError("invalid_request", "Say why the entry is reversed.");
  const [entry] = await tx
    .select()
    .from(cashboxEntries)
    .where(
      and(eq(cashboxEntries.id, input.entryId), eq(cashboxEntries.propertyId, input.propertyId)),
    );
  if (!entry) throw new CashboxError("not_found", "Entry not found.");
  if (entry.reversesId) throw new CashboxError("not_reversible", "A reversal cannot be reversed.");
  if (entry.sourceType === "payment")
    throw new CashboxError(
      "not_reversible",
      "This cash came from a payment. Refund the payment instead.",
    );
  if (
    (entry.sourceType === "expense" || entry.sourceType === "service_order") &&
    input.fromSource !== entry.sourceType
  )
    throw new CashboxError(
      "not_reversible",
      entry.sourceType === "expense"
        ? "This cash paid an expense. Void the expense in Expenses instead."
        : "This cash came from a service sale. Void the sale in Other services instead.",
    );
  if (entry.sourceType === "pos_order")
    throw new CashboxError(
      "not_reversible",
      "This cash came from a restaurant order. It stays with the paid order.",
    );

  const legs = entry.handoverId
    ? await tx
        .select()
        .from(cashboxEntries)
        .where(
          and(eq(cashboxEntries.handoverId, entry.handoverId), isNull(cashboxEntries.reversesId)),
        )
    : [entry];

  const reversalIds: string[] = [];
  // Put money back into the drawer it left first, so neither side dips below zero.
  for (const leg of [...legs].sort(
    (a, b) => (a.direction === "out" ? -1 : 1) - (b.direction === "out" ? -1 : 1),
  )) {
    const [done] = await tx
      .select({ id: cashboxEntries.id })
      .from(cashboxEntries)
      .where(eq(cashboxEntries.reversesId, leg.id));
    if (done) throw new CashboxError("already_reversed", "This entry is already reversed.");
    const [session] = await tx
      .select()
      .from(cashboxSessions)
      .where(eq(cashboxSessions.id, leg.sessionId))
      .for("update");
    if (!session || session.status !== "open")
      throw new CashboxError(
        "session_closed",
        "That day is closed. Record a new cash in or cash out today instead.",
      );
    const direction = flip(leg.direction);
    if (direction === "out") {
      const inDrawer = await expectedForSession(tx, session.id, session.openingFloatPaisa);
      if (leg.amountPaisa > inDrawer)
        throw new CashboxError("insufficient_cash", "There is not that much cash in the drawer.", {
          expectedPaisa: inDrawer,
        });
    }
    try {
      const [row] = await tx.transaction((sp) =>
        sp
          .insert(cashboxEntries)
          .values({
            tenantId: actor.tenantId,
            propertyId: leg.propertyId,
            cashboxId: leg.cashboxId,
            sessionId: leg.sessionId,
            direction,
            category: leg.category,
            amountPaisa: leg.amountPaisa,
            note,
            reversesId: leg.id,
            handoverId: leg.handoverId,
            sourceType: leg.sourceType,
            sourceId: leg.sourceId,
            createdBy: actor.userId,
          })
          .returning({ id: cashboxEntries.id }),
      );
      reversalIds.push(row!.id);
    } catch (err) {
      const pg = pgError(err);
      if (pg?.constraint === "cashbox_entries_reverses_uq")
        throw new CashboxError("already_reversed", "This entry is already reversed.");
      if (pg?.constraint === "cashbox_entries_session_open")
        throw new CashboxError("session_closed", "That day is closed.");
      throw err;
    }
  }
  return { reversalIds };
};

/* ---------- approval PINs ---------- */

const MAX_PIN_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

/**
 * True when the user's role in this tenant may approve: a cash variance by
 * default, or another sign-off (restaurant voids and discounts) by permission.
 */
export const canApproveCash = async (
  tx: Tx,
  userId: string,
  propertyId: string,
  permission: Permission = "cashbox:approve",
) => {
  const [m] = await tx
    .select({ roleKey: roles.key, propertyIds: memberships.propertyIds })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")));
  if (!m || !isRoleKey(m.roleKey)) return false;
  if (m.propertyIds && !m.propertyIds.includes(propertyId)) return false;
  return roleHasPermission(m.roleKey, permission);
};

export const setApprovalPin = async (tx: Tx, pin: string, actor: CashActor) => {
  if (!isValidPin(pin)) throw new CashboxError("invalid_request", "Use a PIN of 4 to 6 digits.");
  const pinHash = await hashPin(pin);
  await tx
    .insert(approvalPins)
    .values({ tenantId: actor.tenantId, userId: actor.userId, pinHash })
    .onConflictDoUpdate({
      target: [approvalPins.tenantId, approvalPins.userId],
      set: { pinHash, failedAttempts: 0, lockedUntil: null, updatedAt: sql`now()` },
    });
};

/**
 * Checks an approver's PIN and returns the refusal instead of throwing it, so
 * the caller can commit the failed-attempt count first and then refuse:
 * `const refused = await tx(verifyApprovalPin); if (refused) throw refused;`
 */
export const verifyApprovalPin = async (
  tx: Tx,
  input: { propertyId: string; approverUserId: string; pin: string; permission?: Permission },
): Promise<CashboxError | null> => {
  if (!(await canApproveCash(tx, input.approverUserId, input.propertyId, input.permission)))
    return new CashboxError(
      "not_approver",
      input.permission && input.permission !== "cashbox:approve"
        ? "That person cannot approve this."
        : "That person cannot approve cash differences.",
    );
  const [row] = await tx
    .select()
    .from(approvalPins)
    .where(eq(approvalPins.userId, input.approverUserId))
    .for("update");
  if (!row) return new CashboxError("pin_invalid", "That manager has not set an approval PIN.");
  if (row.lockedUntil && row.lockedUntil > new Date())
    return new CashboxError("pin_locked", "Too many wrong PINs. Try again in 15 minutes.");
  if (await verifyPinHash(input.pin, row.pinHash)) {
    if (row.failedAttempts > 0)
      await tx
        .update(approvalPins)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(approvalPins.userId, input.approverUserId));
    return null;
  }
  const failed = row.failedAttempts + 1;
  const lock = failed >= MAX_PIN_ATTEMPTS;
  await tx
    .update(approvalPins)
    .set({
      failedAttempts: lock ? 0 : failed,
      lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
    })
    .where(eq(approvalPins.userId, input.approverUserId));
  return new CashboxError("pin_invalid", "Wrong PIN.", {
    attemptsLeft: lock ? 0 : MAX_PIN_ATTEMPTS - failed,
  });
};

/* ---------- close ---------- */

export type CloseInput = {
  propertyId: string;
  cashboxId: string;
  denominations: DenominationCount;
  note?: string | null;
  /** Set once verifyApprovalPin has passed for this approver. */
  approvedBy?: string | null;
};

/** Counts the drawer and closes its day. Over the property's limit, a manager must approve with a note. */
export const closeCashboxSession = async (tx: Tx, input: CloseInput, actor: CashActor) => {
  const box = await loadCashbox(tx, input.propertyId, input.cashboxId);
  const [session] = await tx
    .select()
    .from(cashboxSessions)
    .where(and(eq(cashboxSessions.cashboxId, box.id), eq(cashboxSessions.status, "open")))
    .for("update");
  if (!session) throw new CashboxError("cashbox_not_open", "This cashbox is not open.");
  const [property] = await tx
    .select({ limit: properties.cashVarianceLimitPaisa })
    .from(properties)
    .where(eq(properties.id, input.propertyId));

  let check: CloseCheck;
  try {
    const expected = await expectedForSession(tx, session.id, session.openingFloatPaisa);
    check = closeCheck(input.denominations, expected, property?.limit ?? 0);
  } catch (err) {
    if (err instanceof CountError) throw new CashboxError("invalid_request", err.message);
    throw err;
  }
  const note = input.note?.trim() || null;
  if (check.needsApproval && (!input.approvedBy || !note)) {
    throw new CashboxError(
      "approval_required",
      "The count is off by more than the limit. A manager must approve with their PIN and a note.",
      { ...check, limitPaisa: property?.limit ?? 0 },
    );
  }
  const [closed] = await tx
    .update(cashboxSessions)
    .set({
      status: "closed",
      closedBy: actor.userId,
      closedAt: sql`now()`,
      expectedPaisa: check.expectedPaisa,
      countedPaisa: check.countedPaisa,
      variancePaisa: check.variancePaisa,
      denominations: normaliseCount(input.denominations),
      closeNote: note,
      approvedBy: check.needsApproval ? input.approvedBy! : null,
    })
    .where(eq(cashboxSessions.id, session.id))
    .returning();
  return { session: closed!, check };
};

export type { CashCategory };
