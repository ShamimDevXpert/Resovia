import {
  canApproveDraft,
  checkDraft,
  checkGuestReply,
  DRAFT_RULES,
  nextDraftStatus,
  type DraftKind,
  type DraftPayloads,
  type ReplyAllowList,
} from "@resovia/core/ai";
import { and, count, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { Tx } from "../client";
import { sendStaffChat } from "../communication/chat";
import { createTask } from "../housekeeping/tasks";
import { createTicket } from "../housekeeping/maintenance";
import { createExpense, listExpenseCategories } from "../operations/expenses";
import {
  createPurchaseOrder,
  getPurchaseOrder,
  receivePurchaseOrder,
} from "../operations/inventory";
import { aiDraftEvents, aiDrafts, type AiDraftSource } from "../schema/ai";
import { n, propertyFacts, rows, type AiActor } from "./common";
import { AiError } from "./errors";

/**
 * Drafts the assistant prepared. Saving one changes nothing else. Approve
 * re-checks the approver's permission, re-checks the payload strictly, and
 * runs the module's own write in the same transaction, so a draft can never
 * do more than the approver could do by hand. Every step writes an
 * append-only ai_draft_events row.
 */

export type DraftRow = typeof aiDrafts.$inferSelect;

/** Links, phones and amounts a guest reply may carry: the property's and the booking's own. */
export const replyAllowList = async (
  tx: Tx,
  propertyId: string,
  bookingId: string,
  rootDomain: string,
): Promise<ReplyAllowList> => {
  const f = await propertyFacts(tx, propertyId);
  const [b] = rows<{ total: string; paid: string; deposit: string }>(
    await tx.execute(sql`
      select total_paisa as total, deposit_due_paisa as deposit,
        coalesce((select sum(p.amount_paisa) from payments p where p.booking_id = b.id), 0) as paid
      from bookings b where b.id = ${bookingId} and b.property_id = ${propertyId}`),
  );
  if (!b) throw new AiError("not_found", "Booking not found.");
  const total = n(b.total);
  const paid = n(b.paid);
  return {
    hosts: [
      ...(f.site ? [`${f.site.subdomain}.${rootDomain}`] : []),
      ...(f.site?.customDomain ? [f.site.customDomain] : []),
    ],
    phones: f.phone ? [f.phone] : [],
    amountsPaisa: [total, paid, total - paid, n(b.deposit)].filter((x) => x > 0),
  };
};

const flagsFor = async (
  tx: Tx,
  propertyId: string,
  kind: DraftKind,
  payload: unknown,
  rootDomain: string,
): Promise<string[]> => {
  if (kind !== "guest_reply") return [];
  const p = payload as DraftPayloads["guest_reply"];
  return checkGuestReply(p.body, await replyAllowList(tx, propertyId, p.bookingId, rootDomain));
};

const event = (
  tx: Tx,
  actor: AiActor,
  draftId: string,
  ev: "created" | "edited" | "approved" | "rejected" | "failed",
  payload?: unknown,
  note?: string | null,
) =>
  tx.insert(aiDraftEvents).values({
    tenantId: actor.tenantId,
    draftId,
    event: ev,
    actorUserId: actor.userId,
    payload: (payload ?? null) as Record<string, unknown> | null,
    note: note ?? null,
  });

export type NewDraft = {
  propertyId: string;
  kind: DraftKind;
  source: AiDraftSource;
  summary: string;
  payload: unknown;
  extracted?: Record<string, unknown> | null;
  conversationId?: string | null;
  aiCallId?: string | null;
  receiptKey?: string | null;
  /** Hostname sites live under (SITE_ROOT_DOMAIN), for guest-reply link checks. */
  rootDomain: string;
};

export const createDraft = async (tx: Tx, actor: AiActor, input: NewDraft): Promise<DraftRow> => {
  const checked = checkDraft(input.kind, input.payload, { strict: false });
  if (!checked.ok)
    throw new AiError("invalid_request", "The draft is missing something.", checked.problems);
  const flags = await flagsFor(tx, input.propertyId, input.kind, checked.value, input.rootDomain);
  const summary = input.summary.trim().slice(0, 200) || DRAFT_RULES[input.kind].label.en;
  const strict = checkDraft(input.kind, checked.value, { strict: true });
  const [row] = await tx
    .insert(aiDrafts)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      kind: input.kind,
      source: input.source,
      summary,
      payload: checked.value as Record<string, unknown>,
      flags,
      problems: strict.problems,
      extracted: input.extracted ?? null,
      bookingId:
        input.kind === "guest_reply"
          ? (checked.value as DraftPayloads["guest_reply"]).bookingId
          : null,
      conversationId: input.conversationId ?? null,
      aiCallId: input.aiCallId ?? null,
      receiptKey: input.receiptKey ?? null,
      createdBy: actor.userId,
    })
    .returning();
  await event(tx, actor, row!.id, "created", row!.payload);
  return row!;
};

/** Drafts this member can see: ones they made, and ones they could approve. */
const visible = (actor: AiActor): SQL | undefined => {
  const kinds = (Object.keys(DRAFT_RULES) as DraftKind[]).filter((k) =>
    canApproveDraft(actor.permissions, k),
  );
  return kinds.length
    ? or(eq(aiDrafts.createdBy, actor.userId), inArray(aiDrafts.kind, kinds))
    : eq(aiDrafts.createdBy, actor.userId);
};

export const listDrafts = async (
  tx: Tx,
  actor: AiActor,
  propertyId: string,
  filter: { status?: "pending" | "decided" } = {},
) => {
  const where: SQL[] = [eq(aiDrafts.propertyId, propertyId)];
  if (filter.status === "pending") where.push(eq(aiDrafts.status, "pending"));
  if (filter.status === "decided") where.push(sql`${aiDrafts.status} <> 'pending'`);
  const v = visible(actor);
  if (v) where.push(v);
  const list = await tx
    .select()
    .from(aiDrafts)
    .where(and(...where))
    .orderBy(desc(aiDrafts.createdAt))
    .limit(100);
  const [pending] = await tx
    .select({ c: count() })
    .from(aiDrafts)
    .where(and(eq(aiDrafts.propertyId, propertyId), eq(aiDrafts.status, "pending"), v));
  return {
    drafts: list.map((d) => ({ ...d, canApprove: canApproveDraft(actor.permissions, d.kind) })),
    pendingCount: n(pending?.c),
  };
};

export const getDraft = async (tx: Tx, actor: AiActor, propertyId: string, draftId: string) => {
  const v = visible(actor);
  const [row] = await tx
    .select()
    .from(aiDrafts)
    .where(and(eq(aiDrafts.id, draftId), eq(aiDrafts.propertyId, propertyId), v));
  if (!row) throw new AiError("not_found", "Draft not found.");
  const events = await tx
    .select()
    .from(aiDraftEvents)
    .where(eq(aiDraftEvents.draftId, row.id))
    .orderBy(aiDraftEvents.createdAt);
  return { ...row, canApprove: canApproveDraft(actor.permissions, row.kind), events };
};

const lock = async (
  tx: Tx,
  actor: AiActor,
  propertyId: string,
  draftId: string,
  version?: number,
) => {
  const [row] = await tx
    .select()
    .from(aiDrafts)
    .where(and(eq(aiDrafts.id, draftId), eq(aiDrafts.propertyId, propertyId), visible(actor)))
    .for("update");
  if (!row) throw new AiError("not_found", "Draft not found.");
  if (version != null && version !== row.version)
    throw new AiError("stale_version", "Someone else changed this draft. Refresh and try again.", {
      version: row.version,
    });
  return row;
};

export const editDraft = async (
  tx: Tx,
  actor: AiActor,
  input: {
    propertyId: string;
    draftId: string;
    payload: unknown;
    summary?: string;
    version?: number;
    rootDomain: string;
  },
) => {
  const row = await lock(tx, actor, input.propertyId, input.draftId, input.version);
  if (!nextDraftStatus(row.status, "edit"))
    throw new AiError("transition_refused", `This draft is already ${row.status}.`);
  if (row.createdBy !== actor.userId && !canApproveDraft(actor.permissions, row.kind))
    throw new AiError("forbidden", "Only the person who made it or an approver can edit it.");
  const checked = checkDraft(row.kind, input.payload, { strict: false });
  if (!checked.ok)
    throw new AiError("invalid_request", "Check the highlighted fields.", checked.problems);
  if (
    row.kind === "guest_reply" &&
    (checked.value as DraftPayloads["guest_reply"]).bookingId !== row.bookingId
  )
    throw new AiError("invalid_request", "A reply stays with its booking.");
  const flags = await flagsFor(tx, row.propertyId, row.kind, checked.value, input.rootDomain);
  const strict = checkDraft(row.kind, checked.value, { strict: true });
  const [updated] = await tx
    .update(aiDrafts)
    .set({
      payload: checked.value as Record<string, unknown>,
      summary: input.summary?.trim().slice(0, 200) || row.summary,
      flags,
      problems: strict.problems,
      version: row.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(aiDrafts.id, row.id))
    .returning();
  await event(tx, actor, row.id, "edited", checked.value);
  return updated!;
};

export const rejectDraft = async (
  tx: Tx,
  actor: AiActor,
  input: { propertyId: string; draftId: string; note?: string | null; version?: number },
) => {
  const row = await lock(tx, actor, input.propertyId, input.draftId, input.version);
  if (!nextDraftStatus(row.status, "reject"))
    throw new AiError("transition_refused", `This draft is already ${row.status}.`);
  if (row.createdBy !== actor.userId && !canApproveDraft(actor.permissions, row.kind))
    throw new AiError("forbidden", "Your role can't decide this draft.");
  const now = new Date();
  const [updated] = await tx
    .update(aiDrafts)
    .set({
      status: "rejected",
      decidedBy: actor.userId,
      decidedAt: now,
      updatedAt: now,
      version: row.version + 1,
    })
    .where(eq(aiDrafts.id, row.id))
    .returning();
  await event(tx, actor, row.id, "rejected", null, input.note?.slice(0, 500));
  return updated!;
};

type Result = { entity: string; id: string; label: string };

/** Run the module write a draft stands for, as the approver. */
const execute = async (
  tx: Tx,
  actor: AiActor,
  row: DraftRow,
  extra: { cashboxId?: string },
): Promise<Result> => {
  const ctx = { tenantId: actor.tenantId, userId: actor.userId };
  switch (row.kind) {
    case "hk_task": {
      const p = row.payload as DraftPayloads["hk_task"];
      const t = await createTask(tx, ctx, {
        propertyId: row.propertyId,
        roomId: p.roomId,
        type: p.type,
        source: "manual",
        note: p.note ?? null,
      });
      return { entity: "hk_task", id: t.id, label: t.id };
    }
    case "maintenance_ticket": {
      const p = row.payload as DraftPayloads["maintenance_ticket"];
      const t = await createTicket(tx, ctx, { propertyId: row.propertyId, ...p });
      return { entity: "maintenance_ticket", id: t.id, label: t.number };
    }
    case "guest_reply": {
      const p = row.payload as DraftPayloads["guest_reply"];
      const m = await sendStaffChat(tx, ctx, row.propertyId, p.bookingId, p.body);
      return { entity: "chat_message", id: String(m.id), label: String(m.id) };
    }
    case "expense": {
      const p = row.payload as DraftPayloads["expense"];
      // No category picked: Other (created with the defaults on first use).
      const categoryId =
        p.categoryId ??
        (await listExpenseCategories(tx, ctx, row.propertyId)).find((c) => c.code === "other")?.id;
      const e = await createExpense(
        tx,
        { ...ctx, now: actor.now },
        {
          propertyId: row.propertyId,
          description: p.description,
          amountPaisa: p.amountPaisa,
          paidFrom: p.paidFrom,
          expenseDate: p.expenseDate ?? undefined,
          categoryId,
          supplierId: p.supplierId ?? null,
          reference: p.reference ?? null,
          cashboxId: extra.cashboxId,
          receipt: p.receipt ?? null,
        },
      );
      return { entity: "expense", id: e.id, label: e.code };
    }
    case "stock_in": {
      const p = row.payload as DraftPayloads["stock_in"];
      const po = await createPurchaseOrder(
        tx,
        { ...ctx, now: actor.now },
        {
          propertyId: row.propertyId,
          supplierId: p.supplierId!,
          note: p.note ?? "From a receipt (Resovia AI)",
          lines: p.lines.map((l) => ({
            itemId: l.itemId!,
            quantityMilli: l.quantityMilli,
            unitCostPaisa: l.unitCostPaisa,
          })),
          place: true,
        },
      );
      await receivePurchaseOrder(
        tx,
        { ...ctx, now: actor.now },
        {
          propertyId: row.propertyId,
          poId: po.id,
          note: "Received from a receipt (Resovia AI)",
          lines: po.lines.map((l) => ({ lineId: l.id, quantityMilli: l.quantityMilli })),
        },
      );
      const after = await getPurchaseOrder(tx, row.propertyId, po.id);
      return { entity: "purchase_order", id: after.id, label: after.code };
    }
  }
};

/**
 * Approve: the approver's own permission for the write, a strict payload
 * check, no open flags; then the write runs in this transaction. If the
 * write refuses (a room already has a task, no drawer is open), the error
 * goes back to the approver and the draft stays pending.
 */
export const approveDraft = async (
  tx: Tx,
  actor: AiActor,
  input: { propertyId: string; draftId: string; version?: number; cashboxId?: string },
) => {
  const row = await lock(tx, actor, input.propertyId, input.draftId, input.version);
  if (!nextDraftStatus(row.status, "approve"))
    throw new AiError("transition_refused", `This draft is already ${row.status}.`);
  if (!canApproveDraft(actor.permissions, row.kind))
    throw new AiError("forbidden", `Approving needs ${DRAFT_RULES[row.kind].permission}.`, {
      required: DRAFT_RULES[row.kind].permission,
    });
  if (row.flags.length > 0)
    throw new AiError("not_ready", "Edit the draft to clear its warnings first.", {
      flags: row.flags,
    });
  const strict = checkDraft(row.kind, row.payload, { strict: true });
  if (!strict.ok)
    throw new AiError("not_ready", "Fill in what's missing before approving.", strict.problems);
  const result = await execute(
    tx,
    actor,
    { ...row, payload: strict.value as Record<string, unknown> },
    input,
  );
  const now = new Date();
  const [updated] = await tx
    .update(aiDrafts)
    .set({
      status: "approved",
      decidedBy: actor.userId,
      decidedAt: now,
      updatedAt: now,
      resultEntity: result.entity,
      resultId: result.id,
      version: row.version + 1,
    })
    .where(eq(aiDrafts.id, row.id))
    .returning();
  await event(tx, actor, row.id, "approved", { result });
  return { draft: updated!, result };
};

export const pendingDraftCount = async (tx: Tx, actor: AiActor, propertyId: string) =>
  (await listDrafts(tx, actor, propertyId, { status: "pending" })).pendingCount;
