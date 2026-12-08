import { sideOf, type CashCategory, type CashDirection } from "@resovia/core/cashbox";
import { and, eq } from "drizzle-orm";
import type { Tx } from "../client";
import { cashboxEntries, cashboxes, cashboxSessions } from "../schema/cashbox";
import { CashboxError, pgError } from "./errors";
import { expectedForSession } from "./totals";

export type CashActor = { tenantId: string; userId: string };

/**
 * The open session of a property's front desk drawer (or of `cashboxId`).
 * Payments call this before taking cash: no open drawer, no cash payment.
 */
export const requireOpenCashboxSession = async (
  tx: Tx,
  input: { propertyId: string; cashboxId?: string },
): Promise<{ sessionId: string; cashboxId: string }> => {
  const [row] = await tx
    .select({ sessionId: cashboxSessions.id, cashboxId: cashboxes.id })
    .from(cashboxes)
    .innerJoin(
      cashboxSessions,
      and(eq(cashboxSessions.cashboxId, cashboxes.id), eq(cashboxSessions.status, "open")),
    )
    .where(
      and(
        eq(cashboxes.propertyId, input.propertyId),
        input.cashboxId ? eq(cashboxes.id, input.cashboxId) : eq(cashboxes.kind, "front_desk"),
      ),
    )
    .limit(1);
  if (!row) {
    throw new CashboxError(
      "cashbox_not_open",
      "Open the cashbox before taking or paying out cash.",
    );
  }
  return row;
};

export type PostEntryInput = {
  sessionId: string;
  direction: CashDirection;
  category: CashCategory;
  amountPaisa: number;
  note?: string | null;
  /** What caused the movement, e.g. sourceType "payment" with the payment id. */
  sourceType?: string | null;
  sourceId?: string | null;
  handoverId?: string | null;
};

/**
 * Appends one cash movement to an open session. Money going out may not take
 * the drawer below zero. Used by payments, refunds, manual cash in/out and
 * handovers; reversals go through reverseCashboxEntry.
 */
export const postCashboxEntry = async (
  tx: Tx,
  input: PostEntryInput,
  actor: CashActor,
): Promise<{ entryId: string }> => {
  if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0)
    throw new CashboxError("invalid_request", "Amount must be more than zero.");
  if (sideOf(input.category) !== input.direction)
    throw new CashboxError("invalid_request", "That category does not go with this direction.");
  if ((input.sourceType == null) !== (input.sourceId == null))
    throw new CashboxError("invalid_request", "Give both a source type and a source id.");

  // Lock the session row: a close waits for us, and two payouts cannot both
  // spend the same cash.
  const [session] = await tx
    .select()
    .from(cashboxSessions)
    .where(eq(cashboxSessions.id, input.sessionId))
    .for("update");
  if (!session) throw new CashboxError("not_found", "Cashbox session not found.");
  if (session.status !== "open")
    throw new CashboxError("session_closed", "This cashbox day is already closed.");

  if (input.direction === "out") {
    const inDrawer = await expectedForSession(tx, session.id, session.openingFloatPaisa);
    if (input.amountPaisa > inDrawer) {
      throw new CashboxError("insufficient_cash", "There is not that much cash in the drawer.", {
        expectedPaisa: inDrawer,
      });
    }
  }

  try {
    const [row] = await tx
      .insert(cashboxEntries)
      .values({
        tenantId: actor.tenantId,
        propertyId: session.propertyId,
        cashboxId: session.cashboxId,
        sessionId: session.id,
        direction: input.direction,
        category: input.category,
        amountPaisa: input.amountPaisa,
        note: input.note?.trim() || null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        handoverId: input.handoverId ?? null,
        createdBy: actor.userId,
      })
      .returning({ id: cashboxEntries.id });
    return { entryId: row!.id };
  } catch (err) {
    if (pgError(err)?.constraint === "cashbox_entries_session_open")
      throw new CashboxError("session_closed", "This cashbox day is already closed.");
    throw err;
  }
};
