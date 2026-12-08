import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { schema } from "@resovia/db";
import { and, asc, count, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { mapConstraintErrors } from "../lib/pg-errors";
import { blockOn, businessDate, syncRoomStatus } from "../lib/room-status";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- schemas ---------- */

const pathId = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathId("propertyId") });
const IsoDate = z.iso.date();
const Paisa = z.number().int().min(0).max(1_000_000_000);

const RoomStatusSchema = z.enum(["vacant_clean", "vacant_dirty", "occupied", "out_of_order"]);
const HousekeepingStatusSchema = z.enum([
  "clean",
  "dirty",
  "inspected",
  "in_progress",
  "do_not_disturb",
]);
const BlockReasonSchema = z.enum([
  "maintenance",
  "renovation",
  "deep_cleaning",
  "owner_use",
  "other",
]);

const RoomTypeSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    baseRatePaisa: z.number().int(),
    extraBedRatePaisa: z.number().int(),
    maxAdults: z.number().int(),
    maxChildren: z.number().int(),
    maxOccupancy: z.number().int(),
    bedType: z.string().nullable(),
    sizeSqm: z.number().int().nullable(),
    amenities: z.array(z.string()),
    sortOrder: z.number().int(),
    isActive: z.boolean(),
    roomCount: z.number().int(),
  })
  .openapi("RoomType");

const RoomTypeFields = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(1000).nullable().optional(),
  baseRatePaisa: Paisa,
  extraBedRatePaisa: Paisa.optional(),
  maxAdults: z.number().int().min(1).max(20).optional(),
  maxChildren: z.number().int().min(0).max(20).optional(),
  maxOccupancy: z.number().int().min(1).max(40).optional(),
  bedType: z.string().trim().max(40).nullable().optional(),
  sizeSqm: z.number().int().min(1).max(10_000).nullable().optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(60).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().optional(),
});
const RoomTypeCreate = RoomTypeFields.openapi("RoomTypeCreate");
const RoomTypeUpdate = RoomTypeFields.partial().openapi("RoomTypeUpdate");

const RoomSchema = z
  .object({
    id: z.uuid(),
    roomTypeId: z.uuid(),
    number: z.string(),
    floor: z.number().int().nullable(),
    features: z.array(z.string()),
    status: RoomStatusSchema,
    housekeepingStatus: HousekeepingStatusSchema,
    notes: z.string().nullable(),
    isActive: z.boolean(),
  })
  .openapi("Room");

const RoomNumber = z.string().trim().min(1).max(12);
const RoomCreate = z
  .object({
    roomTypeId: z.uuid(),
    number: RoomNumber,
    floor: z.number().int().min(-5).max(200).nullable().optional(),
    features: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .openapi("RoomCreate");
const RoomUpdate = RoomCreate.partial()
  .extend({
    /** occupied is set by check-in and check-out, never by hand. */
    status: z.enum(["vacant_clean", "vacant_dirty", "out_of_order"]).optional(),
    housekeepingStatus: HousekeepingStatusSchema.optional(),
    isActive: z.boolean().optional(),
    blockReason: BlockReasonSchema.optional(),
  })
  .openapi("RoomUpdate");
const RoomBulkCreate = z
  .object({
    roomTypeId: z.uuid(),
    floor: z.number().int().min(-5).max(200).nullable().optional(),
    from: z.number().int().min(0).max(99_999),
    to: z.number().int().min(0).max(99_999),
    prefix: z
      .string()
      .trim()
      .max(4)
      .regex(/^[A-Za-z0-9-]*$/)
      .optional(),
  })
  .refine((b) => b.to >= b.from && b.to - b.from < 200, {
    message: "to must be at or after from, at most 200 rooms at once",
    path: ["to"],
  })
  .openapi("RoomBulkCreate");
const RoomBulkStatus = z
  .object({
    roomIds: z.array(z.uuid()).min(1).max(500),
    status: z.enum(["vacant_clean", "vacant_dirty"]).optional(),
    housekeepingStatus: HousekeepingStatusSchema.optional(),
  })
  .refine((b) => b.status || b.housekeepingStatus, { message: "Nothing to change" })
  .openapi("RoomBulkStatus");

const RoomBlockSchema = z
  .object({
    id: z.uuid(),
    roomId: z.uuid(),
    startDate: IsoDate,
    endDate: IsoDate.nullable(),
    reason: BlockReasonSchema,
    note: z.string().nullable(),
  })
  .openapi("RoomBlock");
const RoomBlockFields = z.object({
  roomId: z.uuid(),
  startDate: IsoDate,
  /** Exclusive: the first night the room is back. Null = until further notice. */
  endDate: IsoDate.nullable().optional(),
  reason: BlockReasonSchema.optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
const rangeOk = (b: { startDate?: string; endDate?: string | null }) =>
  !b.startDate || !b.endDate || b.endDate > b.startDate;
const RoomBlockCreate = RoomBlockFields.refine(rangeOk, {
  message: "endDate must be after startDate",
  path: ["endDate"],
}).openapi("RoomBlockCreate");
const RoomBlockUpdate = RoomBlockFields.omit({ roomId: true })
  .partial()
  .refine(rangeOk, { message: "endDate must be after startDate", path: ["endDate"] })
  .openapi("RoomBlockUpdate");

const json = <T extends z.ZodType>(s: T) => ({ content: { "application/json": { schema: s } } });
const ok = <T extends z.ZodType>(s: T, description = "OK") => ({ ...json(s), description });
const body = <T extends z.ZodType>(s: T) => ({ body: { ...json(s), required: true } });
const Deleted = z.object({ id: z.uuid(), deleted: z.literal(true) }).openapi("Deleted");

const BLOCK_ERRORS = {
  room_blocks_no_overlap: [
    409,
    "block_overlap",
    "This room is already out of order for part of those dates.",
  ],
  room_blocks_range_ck: [422, "bad_range", "The end date must be after the start date."],
} as const satisfies Record<string, [409 | 422, string, string]>;
const ROOM_ERRORS = {
  rooms_property_number_uq: [409, "room_number_taken", "That room number is already in use."],
  rooms_room_type_fk: [422, "unknown_room_type", "Room type not found."],
} as const satisfies Record<string, [409 | 422, string, string]>;
const TYPE_ERRORS = {
  room_types_property_code_uq: [409, "code_taken", "That room type code is already in use."],
  room_types_occupancy_ck: [
    422,
    "bad_occupancy",
    "Max occupancy must be at least the number of adults.",
  ],
} as const satisfies Record<string, [409 | 422, string, string]>;

/* ---------- router ---------- */

export const rooms = new OpenAPIHono<AppEnv>();
rooms.use(
  "/properties/:propertyId/room*",
  ...moduleGuard({ read: "rooms:read", write: "rooms:write", feature: "rooms" }),
);

/* Room types */

rooms.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/room-types",
    tags: ["Rooms"],
    summary: "Room types with their room counts",
    request: { params: PropertyParams },
    responses: { 200: ok(z.array(RoomTypeSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const rows = await c.var.tx((tx) =>
      tx
        .select({ type: schema.roomTypes, roomCount: count(schema.rooms.id) })
        .from(schema.roomTypes)
        .leftJoin(
          schema.rooms,
          and(eq(schema.rooms.roomTypeId, schema.roomTypes.id), eq(schema.rooms.isActive, true)),
        )
        .where(eq(schema.roomTypes.propertyId, propertyId))
        .groupBy(schema.roomTypes.id)
        .orderBy(asc(schema.roomTypes.sortOrder), asc(schema.roomTypes.name)),
    );
    return c.json(
      rows.map((r) => toRoomType(r.type, r.roomCount)),
      200,
    );
  },
);

rooms.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/room-types",
    tags: ["Rooms"],
    summary: "Create a room type",
    request: { params: PropertyParams, ...body(RoomTypeCreate) },
    responses: { 201: ok(RoomTypeSchema, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await c.var.tx((tx) =>
      mapConstraintErrors(async () => {
        const [created] = await tx
          .insert(schema.roomTypes)
          .values({
            ...input,
            maxOccupancy: input.maxOccupancy ?? Math.max(2, input.maxAdults ?? 2),
            tenantId: c.var.tenant.tenantId,
            propertyId,
          })
          .returning();
        return created!;
      }, TYPE_ERRORS),
    );
    c.set("audit", { entity: "room_type", entityId: row.id, after: row });
    return c.json(toRoomType(row, 0), 201);
  },
);

rooms.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/room-types/{roomTypeId}",
    tags: ["Rooms"],
    summary: "Update a room type",
    request: {
      params: PropertyParams.extend({ roomTypeId: pathId("roomTypeId") }),
      ...body(RoomTypeUpdate),
    },
    responses: { 200: ok(RoomTypeSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, roomTypeId } = c.req.valid("param");
    const input = c.req.valid("json");
    const { before, after, roomCount } = await c.var.tx(async (tx) => {
      const where = and(
        eq(schema.roomTypes.id, roomTypeId),
        eq(schema.roomTypes.propertyId, propertyId),
      );
      const [before] = await tx.select().from(schema.roomTypes).where(where);
      if (!before) throw new ApiError(404, "room_type_not_found", "Room type not found.");
      const after = await mapConstraintErrors(async () => {
        const [row] = await tx
          .update(schema.roomTypes)
          .set({ ...input, updatedAt: new Date() })
          .where(where)
          .returning();
        return row!;
      }, TYPE_ERRORS);
      const [n] = await tx
        .select({ n: count() })
        .from(schema.rooms)
        .where(and(eq(schema.rooms.roomTypeId, roomTypeId), eq(schema.rooms.isActive, true)));
      return { before, after, roomCount: n?.n ?? 0 };
    });
    c.set("audit", { entity: "room_type", entityId: roomTypeId, before, after });
    return c.json(toRoomType(after, roomCount), 200);
  },
);

rooms.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/room-types/{roomTypeId}",
    tags: ["Rooms"],
    summary: "Delete a room type with no rooms (deactivate it otherwise)",
    request: { params: PropertyParams.extend({ roomTypeId: pathId("roomTypeId") }) },
    responses: { 200: ok(Deleted), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, roomTypeId } = c.req.valid("param");
    const before = await c.var.tx(async (tx) => {
      const [n] = await tx
        .select({ n: count() })
        .from(schema.rooms)
        .where(eq(schema.rooms.roomTypeId, roomTypeId));
      if ((n?.n ?? 0) > 0) {
        throw new ApiError(
          409,
          "room_type_in_use",
          "This room type still has rooms. Move or delete them, or deactivate the type.",
        );
      }
      const [row] = await tx
        .delete(schema.roomTypes)
        .where(
          and(eq(schema.roomTypes.id, roomTypeId), eq(schema.roomTypes.propertyId, propertyId)),
        )
        .returning();
      if (!row) throw new ApiError(404, "room_type_not_found", "Room type not found.");
      return row;
    });
    c.set("audit", { action: "delete", entity: "room_type", entityId: roomTypeId, before });
    return c.json({ id: roomTypeId, deleted: true as const }, 200);
  },
);

/* Rooms */

rooms.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/rooms",
    tags: ["Rooms"],
    summary: "Rooms, ordered by floor and number",
    request: { params: PropertyParams },
    responses: { 200: ok(z.array(RoomSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const rows = await c.var.tx((tx) =>
      tx
        .select()
        .from(schema.rooms)
        .where(eq(schema.rooms.propertyId, propertyId))
        .orderBy(asc(schema.rooms.floor), asc(schema.rooms.number)),
    );
    rows.sort((a, b) => (a.floor ?? 0) - (b.floor ?? 0) || compareRoomNumbers(a.number, b.number));
    return c.json(rows.map(toRoom), 200);
  },
);

rooms.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/rooms",
    tags: ["Rooms"],
    summary: "Create a room",
    request: { params: PropertyParams, ...body(RoomCreate) },
    responses: { 201: ok(RoomSchema, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await c.var.tx(async (tx) => {
      await assertRoomType(tx, propertyId, input.roomTypeId);
      return mapConstraintErrors(async () => {
        const [created] = await tx
          .insert(schema.rooms)
          .values({ ...input, tenantId: c.var.tenant.tenantId, propertyId })
          .returning();
        return created!;
      }, ROOM_ERRORS);
    });
    c.set("audit", { entity: "room", entityId: row.id, after: row });
    return c.json(toRoom(row), 201);
  },
);

rooms.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/rooms/bulk",
    tags: ["Rooms"],
    summary: "Create a run of rooms, e.g. 101 to 120 on floor 1",
    request: { params: PropertyParams, ...body(RoomBulkCreate) },
    responses: { 201: ok(z.array(RoomSchema), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const created = await c.var.tx(async (tx) => {
      await assertRoomType(tx, propertyId, input.roomTypeId);
      const values = Array.from({ length: input.to - input.from + 1 }, (_, i) => ({
        tenantId: c.var.tenant.tenantId,
        propertyId,
        roomTypeId: input.roomTypeId,
        floor: input.floor ?? null,
        number: `${input.prefix ?? ""}${input.from + i}`,
      }));
      return mapConstraintErrors(
        () => tx.insert(schema.rooms).values(values).returning(),
        ROOM_ERRORS,
      );
    });
    c.set("audit", {
      action: "bulk_create",
      entity: "room",
      after: { count: created.length, numbers: created.map((r) => r.number) },
    });
    return c.json(created.map(toRoom), 201);
  },
);

rooms.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/rooms/bulk-status",
    tags: ["Rooms"],
    summary: "Set front-desk or housekeeping status on many rooms",
    request: { params: PropertyParams, ...body(RoomBulkStatus) },
    responses: { 200: ok(z.array(RoomSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const updated = await c.var.tx(async (tx) => {
      const today = await businessDate(tx, propertyId);
      const targets = await tx
        .select()
        .from(schema.rooms)
        .where(
          and(eq(schema.rooms.propertyId, propertyId), inArray(schema.rooms.id, input.roomIds)),
        );
      if (input.status) {
        const stuck = [];
        for (const room of targets) {
          if (room.status === "occupied" || (await blockOn(tx, room.id, today))) stuck.push(room);
        }
        if (stuck.length > 0) {
          throw new ApiError(
            409,
            "status_locked",
            "Some rooms are occupied or out of order and cannot be set to vacant here.",
            { rooms: stuck.map((r) => r.number) },
          );
        }
      }
      if (targets.length === 0) return [];
      return tx
        .update(schema.rooms)
        .set({
          ...(input.status ? { status: input.status } : {}),
          ...(input.housekeepingStatus ? { housekeepingStatus: input.housekeepingStatus } : {}),
          updatedAt: new Date(),
        })
        .where(
          inArray(
            schema.rooms.id,
            targets.map((r) => r.id),
          ),
        )
        .returning();
    });
    c.set("audit", {
      action: "bulk_status",
      entity: "room",
      after: {
        rooms: updated.map((r) => r.number),
        status: input.status,
        housekeepingStatus: input.housekeepingStatus,
      },
    });
    return c.json(updated.map(toRoom), 200);
  },
);

rooms.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/rooms/{roomId}",
    tags: ["Rooms"],
    summary:
      "Update a room. Setting out_of_order opens a block from today; leaving it ends the block.",
    request: { params: PropertyParams.extend({ roomId: pathId("roomId") }), ...body(RoomUpdate) },
    responses: { 200: ok(RoomSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, roomId } = c.req.valid("param");
    const { status, blockReason, ...fields } = c.req.valid("json");
    const { before, after } = await c.var.tx(async (tx) => {
      const before = await findRoom(tx, propertyId, roomId);
      if (fields.roomTypeId) await assertRoomType(tx, propertyId, fields.roomTypeId);
      await mapConstraintErrors(
        () =>
          tx
            .update(schema.rooms)
            .set({ ...fields, updatedAt: new Date() })
            .where(eq(schema.rooms.id, roomId)),
        ROOM_ERRORS,
      );

      if (status && status !== before.status) {
        if (before.status === "occupied") {
          throw new ApiError(409, "room_occupied", "Check the guest out before changing status.");
        }
        const today = await businessDate(tx, propertyId);
        const current = await blockOn(tx, roomId, today);
        if (status === "out_of_order" && !current) {
          await mapConstraintErrors(
            () =>
              tx.insert(schema.roomBlocks).values({
                tenantId: c.var.tenant.tenantId,
                propertyId,
                roomId,
                startDate: today,
                endDate: null,
                reason: blockReason ?? "maintenance",
                createdBy: c.var.tenant.userId,
              }),
            BLOCK_ERRORS,
          );
        } else if (status !== "out_of_order" && current) {
          await endBlockToday(tx, current, today);
        }
        await syncRoomStatus(tx, roomId, today);
        if (status !== "out_of_order") {
          await tx.update(schema.rooms).set({ status }).where(eq(schema.rooms.id, roomId));
        }
      }
      return { before, after: await findRoom(tx, propertyId, roomId) };
    });
    c.set("audit", { entity: "room", entityId: roomId, before, after });
    return c.json(toRoom(after), 200);
  },
);

rooms.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/rooms/{roomId}",
    tags: ["Rooms"],
    summary: "Delete a room (deactivate it instead once it has history)",
    request: { params: PropertyParams.extend({ roomId: pathId("roomId") }) },
    responses: { 200: ok(Deleted), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, roomId } = c.req.valid("param");
    const before = await c.var.tx(async (tx) => {
      const room = await findRoom(tx, propertyId, roomId);
      await mapConstraintErrors(
        () => tx.delete(schema.rooms).where(eq(schema.rooms.id, roomId)),
        {},
      ).catch((err: unknown) => {
        if (err instanceof ApiError && err.code === "invalid_reference") {
          throw new ApiError(409, "room_in_use", "This room has history; deactivate it instead.");
        }
        throw err;
      });
      return room;
    });
    c.set("audit", { action: "delete", entity: "room", entityId: roomId, before });
    return c.json({ id: roomId, deleted: true as const }, 200);
  },
);

/* Out-of-order periods */

rooms.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/room-blocks",
    tags: ["Rooms"],
    summary: "Out-of-order periods. Default: current and upcoming.",
    request: {
      params: PropertyParams,
      query: z.object({
        roomId: z.uuid().optional(),
        include: z.enum(["current", "all"]).optional(),
      }),
    },
    responses: { 200: ok(z.array(RoomBlockSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { roomId, include } = c.req.valid("query");
    const rows = await c.var.tx(async (tx) => {
      const today = await businessDate(tx, propertyId);
      return tx
        .select()
        .from(schema.roomBlocks)
        .where(
          and(
            eq(schema.roomBlocks.propertyId, propertyId),
            roomId ? eq(schema.roomBlocks.roomId, roomId) : undefined,
            include === "all"
              ? undefined
              : or(isNull(schema.roomBlocks.endDate), gt(schema.roomBlocks.endDate, today)),
          ),
        )
        .orderBy(asc(schema.roomBlocks.startDate));
    });
    return c.json(rows.map(toBlock), 200);
  },
);

rooms.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/room-blocks",
    tags: ["Rooms"],
    summary: "Put a room out of order for a date range",
    request: { params: PropertyParams, ...body(RoomBlockCreate) },
    responses: { 201: ok(RoomBlockSchema, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await c.var.tx(async (tx) => {
      await findRoom(tx, propertyId, input.roomId);
      const created = await mapConstraintErrors(async () => {
        const [r] = await tx
          .insert(schema.roomBlocks)
          .values({
            ...input,
            endDate: input.endDate ?? null,
            tenantId: c.var.tenant.tenantId,
            propertyId,
            createdBy: c.var.tenant.userId,
          })
          .returning();
        return r!;
      }, BLOCK_ERRORS);
      await syncRoomStatus(tx, input.roomId, await businessDate(tx, propertyId));
      return created;
    });
    c.set("audit", { entity: "room_block", entityId: row.id, after: row });
    return c.json(toBlock(row), 201);
  },
);

rooms.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/room-blocks/{blockId}",
    tags: ["Rooms"],
    summary: "Change an out-of-order period (dates, reason, note)",
    request: {
      params: PropertyParams.extend({ blockId: pathId("blockId") }),
      ...body(RoomBlockUpdate),
    },
    responses: { 200: ok(RoomBlockSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, blockId } = c.req.valid("param");
    const input = c.req.valid("json");
    const { before, after } = await c.var.tx(async (tx) => {
      const before = await findBlock(tx, propertyId, blockId);
      const after = await mapConstraintErrors(async () => {
        const [r] = await tx
          .update(schema.roomBlocks)
          .set({ ...input, updatedAt: new Date() })
          .where(eq(schema.roomBlocks.id, blockId))
          .returning();
        return r!;
      }, BLOCK_ERRORS);
      await syncRoomStatus(tx, before.roomId, await businessDate(tx, propertyId));
      return { before, after };
    });
    c.set("audit", { entity: "room_block", entityId: blockId, before, after });
    return c.json(toBlock(after), 200);
  },
);

rooms.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/room-blocks/{blockId}",
    tags: ["Rooms"],
    summary: "Remove an out-of-order period",
    request: { params: PropertyParams.extend({ blockId: pathId("blockId") }) },
    responses: { 200: ok(Deleted), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, blockId } = c.req.valid("param");
    const before = await c.var.tx(async (tx) => {
      const block = await findBlock(tx, propertyId, blockId);
      await tx.delete(schema.roomBlocks).where(eq(schema.roomBlocks.id, blockId));
      await syncRoomStatus(tx, block.roomId, await businessDate(tx, propertyId));
      return block;
    });
    c.set("audit", { action: "delete", entity: "room_block", entityId: blockId, before });
    return c.json({ id: blockId, deleted: true as const }, 200);
  },
);

/* ---------- helpers ---------- */

type Tx = Parameters<Parameters<AppEnv["Variables"]["tx"]>[0]>[0];
type RoomTypeRow = typeof schema.roomTypes.$inferSelect;
type RoomRow = typeof schema.rooms.$inferSelect;
type BlockRow = typeof schema.roomBlocks.$inferSelect;

function toRoomType(r: RoomTypeRow, roomCount: number): z.infer<typeof RoomTypeSchema> {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    baseRatePaisa: r.baseRatePaisa,
    extraBedRatePaisa: r.extraBedRatePaisa,
    maxAdults: r.maxAdults,
    maxChildren: r.maxChildren,
    maxOccupancy: r.maxOccupancy,
    bedType: r.bedType,
    sizeSqm: r.sizeSqm,
    amenities: r.amenities,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
    roomCount,
  };
}

function toRoom(r: RoomRow): z.infer<typeof RoomSchema> {
  return {
    id: r.id,
    roomTypeId: r.roomTypeId,
    number: r.number,
    floor: r.floor,
    features: r.features,
    status: r.status,
    housekeepingStatus: r.housekeepingStatus,
    notes: r.notes,
    isActive: r.isActive,
  };
}

function toBlock(b: BlockRow): z.infer<typeof RoomBlockSchema> {
  return {
    id: b.id,
    roomId: b.roomId,
    startDate: b.startDate,
    endDate: b.endDate,
    reason: b.reason,
    note: b.note,
  };
}

/** "101" < "102" < "1001"; "A12" sorts with letters first. */
function compareRoomNumbers(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

async function assertRoomType(tx: Tx, propertyId: string, roomTypeId: string) {
  const [t] = await tx
    .select({ id: schema.roomTypes.id })
    .from(schema.roomTypes)
    .where(and(eq(schema.roomTypes.id, roomTypeId), eq(schema.roomTypes.propertyId, propertyId)));
  if (!t) throw new ApiError(422, "unknown_room_type", "Room type not found.");
}

async function findRoom(tx: Tx, propertyId: string, roomId: string): Promise<RoomRow> {
  const [room] = await tx
    .select()
    .from(schema.rooms)
    .where(and(eq(schema.rooms.id, roomId), eq(schema.rooms.propertyId, propertyId)));
  if (!room) throw new ApiError(404, "room_not_found", "Room not found.");
  return room;
}

async function findBlock(tx: Tx, propertyId: string, blockId: string): Promise<BlockRow> {
  const [block] = await tx
    .select()
    .from(schema.roomBlocks)
    .where(and(eq(schema.roomBlocks.id, blockId), eq(schema.roomBlocks.propertyId, propertyId)));
  if (!block) throw new ApiError(404, "block_not_found", "Out-of-order period not found.");
  return block;
}

/** Ends a block so the room is free from today; a block that starts today is removed. */
async function endBlockToday(tx: Tx, block: BlockRow, today: string) {
  if (block.startDate >= today) {
    await tx.delete(schema.roomBlocks).where(eq(schema.roomBlocks.id, block.id));
  } else {
    await tx
      .update(schema.roomBlocks)
      .set({ endDate: today, updatedAt: new Date() })
      .where(eq(schema.roomBlocks.id, block.id));
  }
}
