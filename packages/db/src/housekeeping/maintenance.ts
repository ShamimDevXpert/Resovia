import {
  compareTickets,
  endBlock,
  nextTicketStatus,
  type MaintenanceAction,
  type MaintenanceCategory,
  type MaintenancePriority,
  type MaintenanceStatus,
} from "@resovia/core/housekeeping";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { documentCounters } from "../schema/folios";
import { maintenanceTickets } from "../schema/housekeeping";
import { roomBlocks, rooms } from "../schema/rooms";
import { sql } from "drizzle-orm";
import type { HkCtx, Language } from "./checklists";
import { HkError } from "./errors";
import { blockFrom, propertyClock, syncRoomStatus } from "./room-status";
import { MAINTENANCE_ROLES, listStaff, namesOf } from "./staff";
import { createTask, openTaskFor } from "./tasks";

type TicketRow = typeof maintenanceTickets.$inferSelect;

const emitTicket = (tx: Tx, ctx: HkCtx, t: Pick<TicketRow, "id" | "propertyId" | "version">) =>
  appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: t.propertyId,
    topic: "maintenance.ticket_changed",
    entityId: t.id,
    version: t.version,
    actorUserId: ctx.userId,
  });

const nextTicketNumber = async (tx: Tx, ctx: HkCtx, propertyId: string) => {
  const [row] = await tx
    .insert(documentCounters)
    .values({ tenantId: ctx.tenantId, propertyId, kind: "maintenance", lastValue: 1 })
    .onConflictDoUpdate({
      target: [documentCounters.tenantId, documentCounters.propertyId, documentCounters.kind],
      set: { lastValue: sql`${documentCounters.lastValue} + 1` },
    })
    .returning({ value: documentCounters.lastValue });
  return `MT-${String(row!.value).padStart(4, "0")}`;
};

const assertMaintenanceStaff = async (tx: Tx, propertyId: string, userId: string) => {
  const staff = await listStaff(tx, propertyId, [...MAINTENANCE_ROLES, "manager", "owner"]);
  if (!staff.some((s) => s.id === userId)) {
    throw new HkError("not_assignable", "That person cannot take maintenance work here.");
  }
};

/**
 * Puts the ticket's room out of order from today until the ticket closes.
 * room_blocks stays the single source of truth; the room's status follows it.
 */
const blockRoomFor = async (tx: Tx, ctx: HkCtx, ticket: TicketRow, today: string) => {
  const [room] = await tx.select().from(rooms).where(eq(rooms.id, ticket.roomId!));
  if (!room) throw new HkError("not_found", "Room not found.");
  if (room.status === "occupied") {
    throw new HkError(
      "room_occupied",
      `Room ${room.number} has a guest in it. Move the guest before blocking the room.`,
    );
  }
  if (await blockFrom(tx, room.id, today)) {
    throw new HkError(
      "room_already_blocked",
      `Room ${room.number} is already out of order. Log the ticket without blocking, or end the other block first.`,
    );
  }
  const [block] = await tx
    .insert(roomBlocks)
    .values({
      tenantId: ctx.tenantId,
      propertyId: ticket.propertyId,
      roomId: room.id,
      startDate: today,
      endDate: null,
      reason: "maintenance",
      note: `${ticket.number}: ${ticket.title}`,
      createdBy: ctx.userId,
    })
    .returning();
  await syncRoomStatus(tx, room.id, today);
  return block!;
};

/** Ends or removes the ticket's block; returns true when the room came back. */
const releaseBlock = async (tx: Tx, ticket: TicketRow, today: string) => {
  if (!ticket.roomBlockId) return false;
  const [block] = await tx.select().from(roomBlocks).where(eq(roomBlocks.id, ticket.roomBlockId));
  if (!block) return false;
  if (block.endDate !== null && block.endDate <= today) return false;
  const how = endBlock(block, today);
  if (how.kind === "end") {
    await tx
      .update(roomBlocks)
      .set({ endDate: how.endDate, updatedAt: new Date() })
      .where(eq(roomBlocks.id, block.id));
  } else {
    await tx.delete(roomBlocks).where(eq(roomBlocks.id, block.id));
  }
  await syncRoomStatus(tx, block.roomId, today);
  return true;
};

export const createTicket = async (
  tx: Tx,
  ctx: HkCtx,
  input: {
    propertyId: string;
    roomId?: string | null;
    location?: string | null;
    title: string;
    description?: string | null;
    category: MaintenanceCategory;
    priority: MaintenancePriority;
    assignedTo?: string | null;
    blockRoom?: boolean;
  },
) => {
  const title = input.title.trim();
  if (!title) throw new HkError("invalid_request", "Give the problem a short title.");
  if (!input.roomId && !input.location?.trim()) {
    throw new HkError("invalid_request", "Pick a room or say where the problem is.");
  }
  if (input.blockRoom && !input.roomId) {
    throw new HkError("invalid_request", "Only a room can be blocked.");
  }
  if (input.roomId) {
    const [room] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.id, input.roomId), eq(rooms.propertyId, input.propertyId)));
    if (!room) throw new HkError("not_found", "Room not found.");
  }
  if (input.assignedTo) await assertMaintenanceStaff(tx, input.propertyId, input.assignedTo);
  const { today } = await propertyClock(tx, input.propertyId);
  const [ticket] = await tx
    .insert(maintenanceTickets)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      number: await nextTicketNumber(tx, ctx, input.propertyId),
      roomId: input.roomId ?? null,
      location: input.location?.trim() || null,
      title,
      description: input.description?.trim() || null,
      category: input.category,
      priority: input.priority,
      reportedBy: ctx.userId,
      assignedTo: input.assignedTo ?? null,
    })
    .returning();
  let row = ticket!;
  if (input.blockRoom) {
    const block = await blockRoomFor(tx, ctx, row, today);
    [row] = (await tx
      .update(maintenanceTickets)
      .set({ roomBlockId: block.id })
      .where(eq(maintenanceTickets.id, row.id))
      .returning()) as [TicketRow];
  }
  await emitTicket(tx, ctx, row);
  return row;
};

const lockTicket = async (
  tx: Tx,
  propertyId: string,
  ticketId: string,
  expectedVersion?: number,
) => {
  const [t] = await tx
    .select()
    .from(maintenanceTickets)
    .where(and(eq(maintenanceTickets.id, ticketId), eq(maintenanceTickets.propertyId, propertyId)))
    .for("update");
  if (!t) throw new HkError("not_found", "Ticket not found.");
  if (expectedVersion !== undefined && expectedVersion !== t.version) {
    throw new HkError("stale_version", "This ticket changed a moment ago. Reload and try again.");
  }
  return t;
};

const saveTicket = async (
  tx: Tx,
  ctx: HkCtx,
  before: TicketRow,
  set: Partial<typeof maintenanceTickets.$inferInsert>,
) => {
  const [after] = await tx
    .update(maintenanceTickets)
    .set({ ...set, version: before.version + 1, updatedAt: new Date() })
    .where(eq(maintenanceTickets.id, before.id))
    .returning();
  await emitTicket(tx, ctx, after!);
  return { before, after: after! };
};

/**
 * Start, resolve or cancel. Closing a ticket ends its room block; a room that
 * comes back gets a touch-up cleaning task (it must be inspected before sale).
 */
export const changeTicket = async (
  tx: Tx,
  ctx: HkCtx & { language?: Language },
  input: {
    propertyId: string;
    ticketId: string;
    action: MaintenanceAction;
    note?: string | null;
    expectedVersion?: number;
  },
) => {
  const ticket = await lockTicket(tx, input.propertyId, input.ticketId, input.expectedVersion);
  const status = nextTicketStatus(ticket.status, input.action);
  if (!status) {
    throw new HkError(
      "transition_refused",
      `A ${ticket.status.replace("_", " ")} ticket cannot ${input.action}.`,
    );
  }
  const now = new Date();
  const note = input.note?.trim() || null;
  if (input.action === "resolve" && !note) {
    throw new HkError("invalid_request", "Say what was done.");
  }
  const set: Partial<typeof maintenanceTickets.$inferInsert> =
    input.action === "start"
      ? {
          status,
          startedAt: now,
          ...(ticket.assignedTo ? {} : { assignedTo: ctx.userId }),
        }
      : input.action === "resolve"
        ? { status, resolvedAt: now, resolvedBy: ctx.userId, resolutionNote: note }
        : { status, cancelledAt: now, resolutionNote: note };
  let touchUpTaskId: string | null = null;
  if (status === "resolved" || status === "cancelled") {
    const { today } = await propertyClock(tx, input.propertyId);
    const released = await releaseBlock(tx, ticket, today);
    if (released && status === "resolved" && ticket.roomId) {
      const open = await openTaskFor(tx, ticket.roomId);
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, ticket.roomId));
      if (!open && room?.status === "vacant_dirty") {
        const task = await createTask(tx, ctx, {
          propertyId: input.propertyId,
          roomId: ticket.roomId,
          type: "touch_up",
          source: "maintenance",
          sourceId: ticket.id,
          note: `${ticket.number}: ${ticket.title}`,
        });
        touchUpTaskId = task.id;
      }
    }
  }
  const res = await saveTicket(tx, ctx, ticket, set);
  return { ...res, touchUpTaskId };
};

export const assignTicket = async (
  tx: Tx,
  ctx: HkCtx,
  input: { propertyId: string; ticketId: string; userId: string | null; expectedVersion?: number },
) => {
  const ticket = await lockTicket(tx, input.propertyId, input.ticketId, input.expectedVersion);
  if (ticket.status === "resolved" || ticket.status === "cancelled") {
    throw new HkError("transition_refused", "This ticket is closed.");
  }
  if (input.userId) await assertMaintenanceStaff(tx, input.propertyId, input.userId);
  return saveTicket(tx, ctx, ticket, { assignedTo: input.userId });
};

/** Blocks the room of an open ticket that was logged without a block. */
export const blockTicketRoom = async (
  tx: Tx,
  ctx: HkCtx,
  input: { propertyId: string; ticketId: string },
) => {
  const ticket = await lockTicket(tx, input.propertyId, input.ticketId);
  if (ticket.status === "resolved" || ticket.status === "cancelled") {
    throw new HkError("transition_refused", "This ticket is closed.");
  }
  if (!ticket.roomId) throw new HkError("invalid_request", "Only a room can be blocked.");
  if (ticket.roomBlockId) return { before: ticket, after: ticket };
  const { today } = await propertyClock(tx, input.propertyId);
  const block = await blockRoomFor(tx, ctx, ticket, today);
  return saveTicket(tx, ctx, ticket, { roomBlockId: block.id });
};

export type TicketView = {
  id: string;
  number: string;
  room: { id: string; number: string } | null;
  location: string | null;
  title: string;
  description: string | null;
  category: MaintenanceCategory;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  reportedBy: { id: string; name: string };
  assignee: { id: string; name: string } | null;
  blocksRoom: boolean;
  createdAt: string;
  startedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
  resolutionNote: string | null;
  version: number;
};

export const listTickets = async (
  tx: Tx,
  propertyId: string,
  f: { status?: "open" | "closed" | "all"; q?: string } = {},
) => {
  const statuses: MaintenanceStatus[] =
    f.status === "closed"
      ? ["resolved", "cancelled"]
      : f.status === "all"
        ? ["open", "in_progress", "resolved", "cancelled"]
        : ["open", "in_progress"];
  const rows = await tx
    .select({ t: maintenanceTickets, roomNumber: rooms.number, blockEnd: roomBlocks.endDate })
    .from(maintenanceTickets)
    .leftJoin(rooms, eq(rooms.id, maintenanceTickets.roomId))
    .leftJoin(roomBlocks, eq(roomBlocks.id, maintenanceTickets.roomBlockId))
    .where(
      and(
        eq(maintenanceTickets.propertyId, propertyId),
        inArray(maintenanceTickets.status, statuses),
      ),
    );
  const names = await namesOf(
    tx,
    rows.flatMap((r) => [r.t.reportedBy, r.t.assignedTo, r.t.resolvedBy]),
  );
  const who = (id: string | null) => (id ? { id, name: names.get(id) ?? "—" } : null);
  const { today } = await propertyClock(tx, propertyId);
  const needle = f.q?.trim().toLowerCase() ?? "";
  const views: TicketView[] = rows.map(({ t, roomNumber, blockEnd }) => ({
    id: t.id,
    number: t.number,
    room: t.roomId ? { id: t.roomId, number: roomNumber ?? "?" } : null,
    location: t.location,
    title: t.title,
    description: t.description,
    category: t.category as MaintenanceCategory,
    priority: t.priority,
    status: t.status,
    reportedBy: who(t.reportedBy)!,
    assignee: who(t.assignedTo),
    blocksRoom: Boolean(t.roomBlockId) && (blockEnd === null || (blockEnd ?? "") > today),
    createdAt: t.createdAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    resolvedBy: who(t.resolvedBy),
    resolutionNote: t.resolutionNote,
    version: t.version,
  }));
  const staff = await listStaff(tx, propertyId, MAINTENANCE_ROLES);
  return {
    staff: staff.map((s) => ({ id: s.id, name: s.name })),
    tickets: views
      .filter(
        (v) =>
          !needle ||
          [v.number, v.title, v.room?.number ?? "", v.location ?? "", v.assignee?.name ?? ""].some(
            (s) => s.toLowerCase().includes(needle),
          ),
      )
      .sort(compareTickets),
    counts: {
      open: views.filter((v) => v.status === "open").length,
      inProgress: views.filter((v) => v.status === "in_progress").length,
      blockingRooms: views.filter((v) => v.blocksRoom).length,
    },
  };
};
