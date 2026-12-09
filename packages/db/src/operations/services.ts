import { randomUUID } from "node:crypto";
import {
  priceServiceSale,
  SERVICE_KINDS,
  SERVICE_UNITS,
  serviceLineDescription,
  serviceOrderCode,
  type ServiceKind,
  type ServiceSettleMethod,
} from "@resovia/core/services";
import { and, asc, count, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { Tx } from "../client";
import { postCashboxEntry, requireOpenCashboxSession } from "../cashbox/seam";
import { reverseCashboxEntry } from "../cashbox/writes";
import { addFolioCharge, reverseFolioLine } from "../folios/payments";
import { listInHouseRooms } from "../restaurant/queries";
import { user } from "../schema/auth";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { cashboxSessions } from "../schema/cashbox";
import { serviceItems, serviceOrders } from "../schema/operations";
import { rooms } from "../schema/rooms";
import {
  asOpsError,
  checkVersion,
  iso,
  nextNumber,
  OpsError,
  propertyDay,
  type OpsActor,
} from "./common";

/* ---------- price list ---------- */

export type ServiceItemInput = {
  kind?: ServiceKind;
  name?: string;
  nameBn?: string | null;
  unit?: string;
  pricePaisa?: number;
  serviceCharge?: boolean;
  vat?: boolean;
  isActive?: boolean;
};

const serviceView = (s: typeof serviceItems.$inferSelect) => ({
  id: s.id,
  kind: s.kind,
  name: s.name,
  nameBn: s.nameBn,
  unit: s.unit,
  pricePaisa: s.pricePaisa,
  serviceCharge: s.serviceCharge,
  vat: s.vat,
  isActive: s.isActive,
  version: s.version,
});
export type ServiceItemView = ReturnType<typeof serviceView>;

const checkServiceInput = (input: ServiceItemInput) => {
  if (input.kind !== undefined && !(SERVICE_KINDS as readonly string[]).includes(input.kind))
    throw new OpsError("invalid_request", "Pick a kind of service.");
  if (input.unit !== undefined && !(SERVICE_UNITS as readonly string[]).includes(input.unit))
    throw new OpsError("invalid_request", "Pick a unit.");
  if (
    input.pricePaisa !== undefined &&
    (!Number.isSafeInteger(input.pricePaisa) || input.pricePaisa < 0)
  )
    throw new OpsError("invalid_request", "Price cannot be negative.");
};

export const listServiceItems = async (tx: Tx, propertyId: string) => {
  const rows = await tx
    .select()
    .from(serviceItems)
    .where(eq(serviceItems.propertyId, propertyId))
    .orderBy(
      desc(serviceItems.isActive),
      asc(serviceItems.kind),
      asc(serviceItems.sort),
      asc(serviceItems.name),
    );
  return rows.map(serviceView);
};

export const createServiceItem = async (
  tx: Tx,
  actor: OpsActor,
  input: ServiceItemInput & {
    propertyId: string;
    kind: ServiceKind;
    name: string;
    pricePaisa: number;
  },
) => {
  checkServiceInput(input);
  const [row] = await tx
    .insert(serviceItems)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      kind: input.kind,
      name: input.name.trim(),
      nameBn: input.nameBn?.trim() || null,
      unit: input.unit ?? "item",
      pricePaisa: input.pricePaisa,
      serviceCharge: input.serviceCharge ?? true,
      vat: input.vat ?? true,
    })
    .returning();
  return serviceView(row!);
};

export const updateServiceItem = async (
  tx: Tx,
  input: ServiceItemInput & { propertyId: string; serviceId: string; expectedVersion?: number },
) => {
  checkServiceInput(input);
  const [row] = await tx
    .select()
    .from(serviceItems)
    .where(and(eq(serviceItems.id, input.serviceId), eq(serviceItems.propertyId, input.propertyId)))
    .for("update");
  if (!row) throw new OpsError("not_found", "Service not found.");
  checkVersion(row, input.expectedVersion);
  const [updated] = await tx
    .update(serviceItems)
    .set({
      ...(input.kind !== undefined && { kind: input.kind }),
      ...(input.name !== undefined && { name: input.name.trim() }),
      ...(input.nameBn !== undefined && { nameBn: input.nameBn?.trim() || null }),
      ...(input.unit !== undefined && { unit: input.unit }),
      ...(input.pricePaisa !== undefined && { pricePaisa: input.pricePaisa }),
      ...(input.serviceCharge !== undefined && { serviceCharge: input.serviceCharge }),
      ...(input.vat !== undefined && { vat: input.vat }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
      version: row.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(serviceItems.id, row.id))
    .returning();
  return serviceView(updated!);
};

/* ---------- sales ---------- */

export type NewServiceSale = {
  propertyId: string;
  serviceId: string;
  quantity: number;
  /** A different price for this sale (e.g. a longer trip). Defaults to the list price. */
  unitPricePaisa?: number;
  settleMethod: ServiceSettleMethod;
  /** For the folio: the in-house stay and room. For cash, optional. */
  bookingId?: string | null;
  roomId?: string | null;
  guestName?: string | null;
  note?: string | null;
};

const inHouse = async (tx: Tx, propertyId: string, bookingId: string, roomId: string | null) => {
  const [row] = await tx
    .select({ status: bookings.status, guestName: guests.fullName, roomId: bookingRooms.roomId })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .innerJoin(bookingRooms, eq(bookingRooms.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.id, bookingId),
        eq(bookings.propertyId, propertyId),
        ...(roomId ? [eq(bookingRooms.roomId, roomId)] : []),
      ),
    )
    .limit(1);
  if (!row || row.status !== "checked_in")
    throw new OpsError("not_in_house", "That guest is not checked in.");
  return row;
};

/**
 * Sells a service. To the folio: one extra line on the in-house guest's bill
 * with the property's service charge and VAT. In cash: into the front desk's
 * open drawer as "other services", with the same tax worked out on the sale.
 */
export const sellService = async (tx: Tx, actor: OpsActor, input: NewServiceSale) => {
  const [service] = await tx
    .select()
    .from(serviceItems)
    .where(
      and(eq(serviceItems.id, input.serviceId), eq(serviceItems.propertyId, input.propertyId)),
    );
  if (!service) throw new OpsError("not_found", "Service not found.");
  if (!service.isActive) throw new OpsError("invalid_request", "That service is archived.");
  const day = await propertyDay(tx, input.propertyId, actor.now);
  const unitPrice = input.unitPricePaisa ?? service.pricePaisa;
  let priced;
  try {
    priced = priceServiceSale(
      {
        unitPricePaisa: unitPrice,
        quantity: input.quantity,
        serviceCharge: service.serviceCharge,
        vat: service.vat,
      },
      day.rates,
    );
  } catch (err) {
    throw new OpsError("invalid_request", (err as Error).message);
  }
  if (priced.total <= 0) throw new OpsError("invalid_request", "There is nothing to charge.");
  const id = randomUUID();
  const code = serviceOrderCode(await nextNumber(tx, actor, input.propertyId, "service_order"));
  const description = serviceLineDescription(service.name, input.quantity, code);

  let folioLineId: string | null = null;
  let cash: { sessionId: string; entryId: string } | null = null;
  let guestName = input.guestName?.trim() || null;
  let roomId = input.roomId ?? null;
  const bookingId = input.bookingId ?? null;

  if (input.settleMethod === "folio") {
    if (!bookingId) throw new OpsError("invalid_request", "Pick the guest's room.");
    const stay = await inHouse(tx, input.propertyId, bookingId, roomId);
    guestName = stay.guestName;
    roomId = roomId ?? stay.roomId;
    try {
      const line = await addFolioCharge(
        tx,
        {
          propertyId: input.propertyId,
          bookingId,
          kind: "extra",
          description,
          amount: priced.amount,
          serviceCharge: service.serviceCharge,
          vat: service.vat,
        },
        actor,
      );
      folioLineId = line.id;
      // The folio worked tax out on the line; keep the sale in step with it.
      priced = {
        amount: line.amountPaisa,
        serviceCharge: line.serviceChargePaisa,
        vat: line.vatPaisa,
        total: line.totalPaisa,
      };
    } catch (err) {
      asOpsError(err);
    }
  } else {
    if (bookingId) {
      const stay = await inHouse(tx, input.propertyId, bookingId, roomId);
      guestName = guestName ?? stay.guestName;
      roomId = roomId ?? stay.roomId;
    }
    try {
      const session = await requireOpenCashboxSession(tx, { propertyId: input.propertyId });
      const entry = await postCashboxEntry(
        tx,
        {
          sessionId: session.sessionId,
          direction: "in",
          category: "other_services",
          amountPaisa: priced.total,
          note: description.slice(0, 300),
          sourceType: "service_order",
          sourceId: id,
        },
        actor,
      );
      cash = { sessionId: session.sessionId, entryId: entry.entryId };
    } catch (err) {
      asOpsError(err);
    }
  }

  await tx.insert(serviceOrders).values({
    id,
    tenantId: actor.tenantId,
    propertyId: input.propertyId,
    code,
    serviceItemId: service.id,
    kind: service.kind,
    name: service.name,
    bookingId,
    roomId,
    guestName,
    quantity: input.quantity,
    unitPricePaisa: unitPrice,
    amountPaisa: priced.amount,
    serviceChargePaisa: priced.serviceCharge,
    vatPaisa: priced.vat,
    totalPaisa: priced.total,
    settleMethod: input.settleMethod,
    folioLineId,
    cashboxSessionId: cash?.sessionId ?? null,
    cashboxEntryId: cash?.entryId ?? null,
    serviceDate: day.today,
    note: input.note?.trim() || null,
    createdBy: actor.userId,
  });
  return getServiceOrder(tx, input.propertyId, id);
};

/**
 * Voids a sale: the folio line is reversed (while the bill is open), or the
 * cash goes back out of the drawer (while that day is open).
 */
export const voidServiceOrder = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; orderId: string; reason: string; expectedVersion?: number },
) => {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new OpsError("invalid_request", "Give a reason.");
  const [order] = await tx
    .select()
    .from(serviceOrders)
    .where(and(eq(serviceOrders.id, input.orderId), eq(serviceOrders.propertyId, input.propertyId)))
    .for("update");
  if (!order) throw new OpsError("not_found", "Sale not found.");
  checkVersion(order, input.expectedVersion);
  if (order.status === "void") throw new OpsError("already_void", "This sale is already void.");
  let voidFolioLineId: string | null = null;
  let voidEntryId: string | null = null;
  try {
    if (order.folioLineId) {
      const line = await reverseFolioLine(
        tx,
        {
          propertyId: input.propertyId,
          bookingId: order.bookingId!,
          lineId: order.folioLineId,
          reason: `Void ${order.code}: ${reason}`,
        },
        actor,
      );
      voidFolioLineId = line.id;
    } else if (order.cashboxEntryId) {
      const res = await reverseCashboxEntry(
        tx,
        {
          propertyId: input.propertyId,
          entryId: order.cashboxEntryId,
          note: `Void ${order.code}: ${reason}`.slice(0, 300),
          fromSource: "service_order",
        },
        actor,
      );
      voidEntryId = res.reversalIds[0] ?? null;
    }
  } catch (err) {
    asOpsError(err);
  }
  await tx
    .update(serviceOrders)
    .set({
      status: "void",
      voidReason: reason,
      voidedAt: actor.now ?? new Date(),
      voidedBy: actor.userId,
      voidFolioLineId,
      voidEntryId,
      version: order.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(serviceOrders.id, order.id));
  return getServiceOrder(tx, input.propertyId, order.id);
};

const orderRows = (tx: Tx) =>
  tx
    .select({
      o: serviceOrders,
      roomNumber: rooms.number,
      bookingCode: bookings.code,
      byName: user.name,
      sessionStatus: cashboxSessions.status,
    })
    .from(serviceOrders)
    .leftJoin(rooms, eq(rooms.id, serviceOrders.roomId))
    .leftJoin(bookings, eq(bookings.id, serviceOrders.bookingId))
    .leftJoin(user, eq(user.id, serviceOrders.createdBy))
    .leftJoin(cashboxSessions, eq(cashboxSessions.id, serviceOrders.cashboxSessionId));

type OrderRow = Awaited<ReturnType<ReturnType<typeof orderRows>["where"]>>[number];

const orderView = (r: OrderRow) => ({
  id: r.o.id,
  code: r.o.code,
  kind: r.o.kind,
  name: r.o.name,
  serviceId: r.o.serviceItemId,
  booking: r.o.bookingId ? { id: r.o.bookingId, code: r.bookingCode! } : null,
  room: r.o.roomId ? { id: r.o.roomId, number: r.roomNumber! } : null,
  guestName: r.o.guestName,
  quantity: r.o.quantity,
  unitPricePaisa: r.o.unitPricePaisa,
  amountPaisa: r.o.amountPaisa,
  serviceChargePaisa: r.o.serviceChargePaisa,
  vatPaisa: r.o.vatPaisa,
  totalPaisa: r.o.totalPaisa,
  settleMethod: r.o.settleMethod,
  serviceDate: r.o.serviceDate,
  note: r.o.note,
  status: r.o.status,
  voidReason: r.o.voidReason,
  /** Cash can only be voided back out of a drawer day that is still open. */
  canVoid: r.o.status === "posted" && (r.o.settleMethod === "folio" || r.sessionStatus === "open"),
  createdAt: iso(r.o.createdAt)!,
  by: r.byName ?? null,
  version: r.o.version,
});
export type ServiceOrderView = ReturnType<typeof orderView>;

export const getServiceOrder = async (tx: Tx, propertyId: string, orderId: string) => {
  const [row] = await orderRows(tx).where(
    and(eq(serviceOrders.id, orderId), eq(serviceOrders.propertyId, propertyId)),
  );
  if (!row) throw new OpsError("not_found", "Sale not found.");
  return orderView(row);
};

const PAGE_SIZE = 50;

export const listServiceOrders = async (
  tx: Tx,
  actor: OpsActor,
  propertyId: string,
  filter: { from?: string; to?: string; kind?: ServiceKind; page?: number } = {},
) => {
  const { today } = await propertyDay(tx, propertyId, actor.now);
  const from = filter.from ?? today;
  const to = filter.to ?? today;
  const where: SQL[] = [
    eq(serviceOrders.propertyId, propertyId),
    gte(serviceOrders.serviceDate, from),
    lte(serviceOrders.serviceDate, to),
  ];
  if (filter.kind) where.push(eq(serviceOrders.kind, filter.kind));
  const page = Math.max(1, filter.page ?? 1);
  const [totals] = await tx
    .select({
      n: count(),
      total: sql<number>`coalesce(sum(${serviceOrders.totalPaisa}) filter (where ${serviceOrders.status} = 'posted'), 0)`,
      folio: sql<number>`coalesce(sum(${serviceOrders.totalPaisa}) filter (where ${serviceOrders.status} = 'posted' and ${serviceOrders.settleMethod} = 'folio'), 0)`,
      cash: sql<number>`coalesce(sum(${serviceOrders.totalPaisa}) filter (where ${serviceOrders.status} = 'posted' and ${serviceOrders.settleMethod} = 'cash'), 0)`,
    })
    .from(serviceOrders)
    .where(and(...where));
  const byKind = await tx
    .select({
      kind: serviceOrders.kind,
      count: count(),
      total: sql<number>`coalesce(sum(${serviceOrders.totalPaisa}), 0)`,
    })
    .from(serviceOrders)
    .where(and(...where, eq(serviceOrders.status, "posted")))
    .groupBy(serviceOrders.kind);
  const rows = await orderRows(tx)
    .where(and(...where))
    .orderBy(desc(serviceOrders.createdAt))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return {
    from,
    to,
    page,
    pageSize: PAGE_SIZE,
    total: Number(totals?.n ?? 0),
    totalPaisa: Number(totals?.total ?? 0),
    folioPaisa: Number(totals?.folio ?? 0),
    cashPaisa: Number(totals?.cash ?? 0),
    byKind: byKind.map((k) => ({
      kind: k.kind,
      count: Number(k.count),
      totalPaisa: Number(k.total),
    })),
    items: rows.map(orderView),
  };
};

/** Everything the sale dialog needs: the price list, in-house rooms, tax rates and whether the drawer is open. */
export const getServiceDesk = async (tx: Tx, propertyId: string) => {
  const day = await propertyDay(tx, propertyId);
  const services = await listServiceItems(tx, propertyId);
  const inHouseRooms = await listInHouseRooms(tx, propertyId);
  const drawer = await requireOpenCashboxSession(tx, { propertyId }).then(
    () => true,
    () => false,
  );
  return {
    today: day.today,
    rates: day.rates,
    services: services.filter((s) => s.isActive),
    inHouse: inHouseRooms,
    cashboxOpen: drawer,
  };
};
