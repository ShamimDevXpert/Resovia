import {
  DEFAULT_CHECKLISTS,
  HK_TASK_TYPES,
  type ChecklistItemTemplate,
  type HkTaskType,
} from "@resovia/core/housekeeping";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { checklistTemplates } from "../schema/housekeeping";
import { roomTypes } from "../schema/rooms";
import { HkError } from "./errors";

export type HkCtx = { tenantId: string; userId: string };
export type Language = "en" | "bn";

const MAX_ITEMS = 50;
const MAX_LABEL = 200;

/**
 * Creates the default checklist for every task type the property has none for
 * (property-wide templates only), in the language of whoever opens it first.
 * Safe to repeat.
 */
export const ensureChecklistTemplates = async (
  tx: Tx,
  ctx: HkCtx,
  propertyId: string,
  language: Language = "en",
) => {
  const existing = await tx
    .select({ taskType: checklistTemplates.taskType })
    .from(checklistTemplates)
    .where(
      and(eq(checklistTemplates.propertyId, propertyId), isNull(checklistTemplates.roomTypeId)),
    );
  const have = new Set(existing.map((r) => r.taskType));
  const missing = HK_TASK_TYPES.filter((t) => !have.has(t));
  if (missing.length === 0) return;
  await tx
    .insert(checklistTemplates)
    .values(
      missing.map((taskType) => ({
        tenantId: ctx.tenantId,
        propertyId,
        taskType,
        name: DEFAULT_CHECKLISTS[taskType].name[language],
        items: DEFAULT_CHECKLISTS[taskType].items.map((i) => ({ label: i[language] })),
      })),
    )
    .onConflictDoNothing();
};

/** The template a new task copies: the room type's own, else the property-wide one. */
export const templateFor = async (
  tx: Tx,
  propertyId: string,
  taskType: HkTaskType,
  roomTypeId: string,
) => {
  const rows = await tx
    .select()
    .from(checklistTemplates)
    .where(
      and(
        eq(checklistTemplates.propertyId, propertyId),
        eq(checklistTemplates.taskType, taskType),
        eq(checklistTemplates.isActive, true),
        sql`(${checklistTemplates.roomTypeId} is null or ${checklistTemplates.roomTypeId} = ${roomTypeId})`,
      ),
    );
  return rows.find((r) => r.roomTypeId === roomTypeId) ?? rows.find((r) => r.roomTypeId === null);
};

export const listChecklistTemplates = async (tx: Tx, propertyId: string) => {
  const rows = await tx
    .select({ t: checklistTemplates, roomTypeName: roomTypes.name })
    .from(checklistTemplates)
    .leftJoin(roomTypes, eq(roomTypes.id, checklistTemplates.roomTypeId))
    .where(eq(checklistTemplates.propertyId, propertyId))
    .orderBy(asc(checklistTemplates.taskType), asc(checklistTemplates.createdAt));
  return rows.map(({ t, roomTypeName }) => ({
    id: t.id,
    taskType: t.taskType,
    roomTypeId: t.roomTypeId,
    roomTypeName: roomTypeName ?? null,
    name: t.name,
    items: t.items,
    isActive: t.isActive,
    version: t.version,
    updatedAt: t.updatedAt.toISOString(),
  }));
};

const cleanItems = (items: ChecklistItemTemplate[]): ChecklistItemTemplate[] => {
  const out = items.map((i) => ({ label: i.label.trim() })).filter((i) => i.label !== "");
  if (out.length === 0) throw new HkError("invalid_request", "Add at least one checklist item.");
  if (out.length > MAX_ITEMS) {
    throw new HkError("invalid_request", `A checklist can have at most ${MAX_ITEMS} items.`);
  }
  if (out.some((i) => i.label.length > MAX_LABEL)) {
    throw new HkError("invalid_request", `Keep each item under ${MAX_LABEL} characters.`);
  }
  return out;
};

export const createChecklistTemplate = async (
  tx: Tx,
  ctx: HkCtx,
  input: {
    propertyId: string;
    taskType: HkTaskType;
    roomTypeId?: string | null;
    name: string;
    items: ChecklistItemTemplate[];
  },
) => {
  if (input.roomTypeId) {
    const [rt] = await tx
      .select({ id: roomTypes.id })
      .from(roomTypes)
      .where(and(eq(roomTypes.id, input.roomTypeId), eq(roomTypes.propertyId, input.propertyId)));
    if (!rt) throw new HkError("not_found", "Room type not found.");
  }
  const [dupe] = await tx
    .select({ id: checklistTemplates.id })
    .from(checklistTemplates)
    .where(
      and(
        eq(checklistTemplates.propertyId, input.propertyId),
        eq(checklistTemplates.taskType, input.taskType),
        input.roomTypeId
          ? eq(checklistTemplates.roomTypeId, input.roomTypeId)
          : isNull(checklistTemplates.roomTypeId),
      ),
    );
  if (dupe) {
    throw new HkError(
      "invalid_request",
      "There is already a checklist for this task and room type.",
    );
  }
  const [row] = await tx
    .insert(checklistTemplates)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      taskType: input.taskType,
      roomTypeId: input.roomTypeId ?? null,
      name: input.name.trim() || "Checklist",
      items: cleanItems(input.items),
    })
    .returning();
  return row!;
};

export const updateChecklistTemplate = async (
  tx: Tx,
  input: {
    propertyId: string;
    templateId: string;
    expectedVersion?: number;
    name?: string;
    items?: ChecklistItemTemplate[];
    isActive?: boolean;
  },
) => {
  const [before] = await tx
    .select()
    .from(checklistTemplates)
    .where(
      and(
        eq(checklistTemplates.id, input.templateId),
        eq(checklistTemplates.propertyId, input.propertyId),
      ),
    )
    .for("update");
  if (!before) throw new HkError("not_found", "Checklist not found.");
  if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
    throw new HkError(
      "stale_version",
      "Someone else changed this checklist. Reload and try again.",
    );
  }
  const [after] = await tx
    .update(checklistTemplates)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() || before.name } : {}),
      ...(input.items !== undefined ? { items: cleanItems(input.items) } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      version: before.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(checklistTemplates.id, before.id))
    .returning();
  return { before, after: after! };
};

/**
 * Removes a room-type checklist. Property-wide checklists cannot be removed
 * (every task type needs one); edit or deactivate them instead.
 */
export const deleteChecklistTemplate = async (tx: Tx, propertyId: string, templateId: string) => {
  const [row] = await tx
    .select()
    .from(checklistTemplates)
    .where(
      and(eq(checklistTemplates.id, templateId), eq(checklistTemplates.propertyId, propertyId)),
    );
  if (!row) throw new HkError("not_found", "Checklist not found.");
  if (row.roomTypeId === null) {
    throw new HkError(
      "invalid_request",
      "The main checklist for a task type cannot be removed. Edit it instead.",
    );
  }
  await tx.delete(checklistTemplates).where(eq(checklistTemplates.id, row.id));
  return row;
};
