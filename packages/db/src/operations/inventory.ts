import {
  averageCostAfterReceipt,
  formatQty,
  DEPARTMENTS,
  isStockUnit,
  MAX_QTY_MILLI,
  moveValue,
  outstandingMilli,
  poCode,
  poLineTotal,
  poReceivedValue,
  poStatusAfterReceipt,
  poTotal,
  stockLevel,
  suggestedOrderMilli,
  type AdjustReason,
  type Department,
  type MoveKind,
  type PoStatus,
} from "@resovia/core/inventory";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Tx } from "../client";
import { user } from "../schema/auth";
import {
  purchaseOrderLines,
  purchaseOrders,
  stockItems,
  stockMoves,
  suppliers,
} from "../schema/operations";
import {
  checkVersion,
  constraintOf,
  iso,
  nextNumber,
  OpsError,
  propertyDay,
  type OpsActor,
} from "./common";

/* ---------- suppliers ---------- */

export type SupplierInput = {
  name?: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  note?: string | null;
  isActive?: boolean;
};

const supplierView = (s: typeof suppliers.$inferSelect) => ({
  id: s.id,
  name: s.name,
  contactName: s.contactName,
  phone: s.phone,
  email: s.email,
  address: s.address,
  note: s.note,
  isActive: s.isActive,
  version: s.version,
});
export type SupplierView = ReturnType<typeof supplierView>;

const duplicateName = (err: unknown, what: string): never => {
  const c = constraintOf(err);
  if (c?.endsWith("_name_uq") || c?.endsWith("_code_uq"))
    throw new OpsError("duplicate", `There is already ${what} with that name.`);
  throw err;
};

const clean = (v: string | null | undefined) => (v == null ? v : v.trim() || null);

export const listSuppliers = async (tx: Tx, propertyId: string) => {
  const rows = await tx
    .select()
    .from(suppliers)
    .where(eq(suppliers.propertyId, propertyId))
    .orderBy(desc(suppliers.isActive), asc(suppliers.name));
  return rows.map(supplierView);
};

export const createSupplier = async (
  tx: Tx,
  actor: OpsActor,
  input: SupplierInput & { propertyId: string; name: string },
) => {
  try {
    const [row] = await tx
      .insert(suppliers)
      .values({
        tenantId: actor.tenantId,
        propertyId: input.propertyId,
        name: input.name.trim(),
        contactName: clean(input.contactName),
        phone: clean(input.phone),
        email: clean(input.email),
        address: clean(input.address),
        note: clean(input.note),
      })
      .returning();
    return supplierView(row!);
  } catch (err) {
    return duplicateName(err, "a supplier");
  }
};

export const updateSupplier = async (
  tx: Tx,
  input: SupplierInput & { propertyId: string; supplierId: string; expectedVersion?: number },
) => {
  const [row] = await tx
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.propertyId, input.propertyId)))
    .for("update");
  if (!row) throw new OpsError("not_found", "Supplier not found.");
  checkVersion(row, input.expectedVersion);
  try {
    const [updated] = await tx
      .update(suppliers)
      .set({
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.contactName !== undefined && { contactName: clean(input.contactName) }),
        ...(input.phone !== undefined && { phone: clean(input.phone) }),
        ...(input.email !== undefined && { email: clean(input.email) }),
        ...(input.address !== undefined && { address: clean(input.address) }),
        ...(input.note !== undefined && { note: clean(input.note) }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(suppliers.id, row.id))
      .returning();
    return supplierView(updated!);
  } catch (err) {
    return duplicateName(err, "a supplier");
  }
};

const requireSupplier = async (tx: Tx, propertyId: string, supplierId: string) => {
  const [s] = await tx
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.propertyId, propertyId)));
  if (!s) throw new OpsError("not_found", "Supplier not found.");
  return s;
};

/* ---------- stock items ---------- */

const itemView = (i: typeof stockItems.$inferSelect, supplierName: string | null = null) => ({
  id: i.id,
  name: i.name,
  nameBn: i.nameBn,
  sku: i.sku,
  category: i.category,
  unit: i.unit,
  reorderLevelMilli: i.reorderLevelMilli,
  onHandMilli: i.onHandMilli,
  avgCostPaisa: i.avgCostPaisa,
  valuePaisa: moveValue(i.onHandMilli, i.avgCostPaisa),
  level: stockLevel(i.onHandMilli, i.reorderLevelMilli),
  suggestedOrderMilli: suggestedOrderMilli(i.onHandMilli, i.reorderLevelMilli),
  defaultSupplierId: i.defaultSupplierId,
  defaultSupplierName: supplierName,
  isActive: i.isActive,
  version: i.version,
});
export type StockItemView = ReturnType<typeof itemView>;

export type ItemFilter = "active" | "low" | "inactive" | "all";

export const listStockItems = async (
  tx: Tx,
  propertyId: string,
  filter: { q?: string; show?: ItemFilter; category?: string } = {},
) => {
  const where: SQL[] = [eq(stockItems.propertyId, propertyId)];
  const show = filter.show ?? "active";
  if (show === "inactive") where.push(eq(stockItems.isActive, false));
  else if (show !== "all") where.push(eq(stockItems.isActive, true));
  if (filter.category) where.push(eq(stockItems.category, filter.category));
  if (filter.q) {
    const like = `%${filter.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(
      or(
        ilike(stockItems.name, like),
        ilike(stockItems.nameBn, like),
        ilike(stockItems.sku, like),
      )!,
    );
  }
  const rows = await tx
    .select({ item: stockItems, supplierName: suppliers.name })
    .from(stockItems)
    .leftJoin(suppliers, eq(suppliers.id, stockItems.defaultSupplierId))
    .where(and(...where))
    .orderBy(asc(stockItems.category), asc(stockItems.name));
  let items = rows.map((r) => itemView(r.item, r.supplierName));
  if (show === "low") items = items.filter((i) => i.level !== "ok");
  // Summary always covers every active item, whatever the filter.
  const active = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.propertyId, propertyId), eq(stockItems.isActive, true)));
  const summary = {
    activeCount: active.length,
    lowCount: active.filter((i) => stockLevel(i.onHandMilli, i.reorderLevelMilli) === "low").length,
    outCount: active.filter((i) => stockLevel(i.onHandMilli, i.reorderLevelMilli) === "out").length,
    stockValuePaisa: active.reduce((s, i) => s + moveValue(i.onHandMilli, i.avgCostPaisa), 0),
  };
  const categories = [
    ...new Set(active.map((i) => i.category).filter((c): c is string => Boolean(c))),
  ].sort();
  return { items, summary, categories };
};

/** Low and out-of-stock active items, for the dashboard and alerts. */
export const lowStockCount = async (tx: Tx, propertyId: string): Promise<number> => {
  const [row] = await tx
    .select({ n: count() })
    .from(stockItems)
    .where(
      and(
        eq(stockItems.propertyId, propertyId),
        eq(stockItems.isActive, true),
        sql`(${stockItems.onHandMilli} <= 0 OR (${stockItems.reorderLevelMilli} > 0 AND ${stockItems.onHandMilli} <= ${stockItems.reorderLevelMilli}))`,
      ),
    );
  return Number(row?.n ?? 0);
};

export type StockItemInput = {
  name?: string;
  nameBn?: string | null;
  sku?: string | null;
  category?: string | null;
  unit?: string;
  reorderLevelMilli?: number | null;
  defaultSupplierId?: string | null;
  isActive?: boolean;
};

const checkQty = (milli: number, what = "Quantity") => {
  if (!Number.isSafeInteger(milli) || milli <= 0 || milli > MAX_QTY_MILLI)
    throw new OpsError("invalid_request", `${what} must be more than zero.`);
};

const checkItemInput = async (tx: Tx, propertyId: string, input: StockItemInput) => {
  if (input.unit !== undefined && !isStockUnit(input.unit))
    throw new OpsError("invalid_request", "Pick a unit from the list.");
  if (
    input.reorderLevelMilli != null &&
    (!Number.isSafeInteger(input.reorderLevelMilli) || input.reorderLevelMilli < 0)
  )
    throw new OpsError("invalid_request", "The reorder level cannot be negative.");
  if (input.defaultSupplierId) await requireSupplier(tx, propertyId, input.defaultSupplierId);
};

export const createStockItem = async (
  tx: Tx,
  actor: OpsActor,
  input: StockItemInput & {
    propertyId: string;
    name: string;
    unit: string;
    /** Counted stock on hand when the item is added, and what it cost per unit. */
    openingMilli?: number;
    openingUnitCostPaisa?: number;
  },
) => {
  await checkItemInput(tx, input.propertyId, input);
  let row: typeof stockItems.$inferSelect;
  try {
    [row] = (await tx
      .insert(stockItems)
      .values({
        tenantId: actor.tenantId,
        propertyId: input.propertyId,
        name: input.name.trim(),
        nameBn: clean(input.nameBn) ?? null,
        sku: clean(input.sku) ?? null,
        category: clean(input.category) ?? null,
        unit: input.unit,
        reorderLevelMilli: input.reorderLevelMilli ?? null,
        defaultSupplierId: input.defaultSupplierId ?? null,
      })
      .returning()) as [typeof stockItems.$inferSelect];
  } catch (err) {
    return duplicateName(err, "an item");
  }
  if (input.openingMilli && input.openingMilli > 0) {
    await applyMove(tx, actor, {
      propertyId: input.propertyId,
      itemId: row.id,
      kind: "opening",
      quantityMilli: input.openingMilli,
      unitCostPaisa: input.openingUnitCostPaisa ?? 0,
      note: null,
    });
  }
  return getStockItem(tx, input.propertyId, row.id);
};

export const updateStockItem = async (
  tx: Tx,
  input: StockItemInput & { propertyId: string; itemId: string; expectedVersion?: number },
) => {
  const [row] = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.id, input.itemId), eq(stockItems.propertyId, input.propertyId)))
    .for("update");
  if (!row) throw new OpsError("not_found", "Item not found.");
  checkVersion(row, input.expectedVersion);
  await checkItemInput(tx, input.propertyId, input);
  if (input.unit !== undefined && input.unit !== row.unit) {
    const [moved] = await tx
      .select({ id: stockMoves.id })
      .from(stockMoves)
      .where(eq(stockMoves.itemId, row.id))
      .limit(1);
    if (moved)
      throw new OpsError("in_use", "The unit cannot change once stock has moved. Add a new item.");
  }
  try {
    await tx
      .update(stockItems)
      .set({
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.nameBn !== undefined && { nameBn: clean(input.nameBn) ?? null }),
        ...(input.sku !== undefined && { sku: clean(input.sku) ?? null }),
        ...(input.category !== undefined && { category: clean(input.category) ?? null }),
        ...(input.unit !== undefined && { unit: input.unit }),
        ...(input.reorderLevelMilli !== undefined && {
          reorderLevelMilli: input.reorderLevelMilli,
        }),
        ...(input.defaultSupplierId !== undefined && {
          defaultSupplierId: input.defaultSupplierId,
        }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(stockItems.id, row.id));
  } catch (err) {
    return duplicateName(err, "an item");
  }
  return getStockItem(tx, input.propertyId, row.id);
};

export const getStockItem = async (tx: Tx, propertyId: string, itemId: string) => {
  const [row] = await tx
    .select({ item: stockItems, supplierName: suppliers.name })
    .from(stockItems)
    .leftJoin(suppliers, eq(suppliers.id, stockItems.defaultSupplierId))
    .where(and(eq(stockItems.id, itemId), eq(stockItems.propertyId, propertyId)));
  if (!row) throw new OpsError("not_found", "Item not found.");
  return itemView(row.item, row.supplierName);
};

/* ---------- moves ---------- */

type MoveInput = {
  propertyId: string;
  itemId: string;
  kind: MoveKind;
  /** Signed: positive in, negative out. */
  quantityMilli: number;
  /** Cost per unit for stock coming in; ignored for stock going out (average cost is used). */
  unitCostPaisa?: number;
  department?: Department | null;
  reason?: string | null;
  note?: string | null;
  purchaseOrderId?: string | null;
  purchaseOrderLineId?: string | null;
  reversesId?: string | null;
};

/**
 * The only way stock changes: locks the item, refuses to go below zero,
 * moves the weighted average cost on stock coming in, appends the move and
 * updates the running balance, all in the caller's transaction.
 */
const applyMove = async (tx: Tx, actor: OpsActor, input: MoveInput) => {
  if (!Number.isSafeInteger(input.quantityMilli) || input.quantityMilli === 0)
    throw new OpsError("invalid_request", "Quantity must not be zero.");
  const [item] = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.id, input.itemId), eq(stockItems.propertyId, input.propertyId)))
    .for("update");
  if (!item) throw new OpsError("not_found", "Item not found.");
  const balance = item.onHandMilli + input.quantityMilli;
  if (balance < 0)
    throw new OpsError(
      "insufficient_stock",
      `Only ${formatQty(item.onHandMilli)} ${item.unit} of ${item.name} in stock.`,
      {
        itemId: item.id,
        onHandMilli: item.onHandMilli,
      },
    );
  const incoming = input.quantityMilli > 0;
  // Stock going out leaves at the average cost; a reversal keeps the cost of the move it cancels.
  const unitCost = input.reversesId
    ? (input.unitCostPaisa ?? item.avgCostPaisa)
    : incoming
      ? (input.unitCostPaisa ?? item.avgCostPaisa)
      : item.avgCostPaisa;
  if (!Number.isSafeInteger(unitCost) || unitCost < 0)
    throw new OpsError("invalid_request", "Unit cost cannot be negative.");
  const avg =
    incoming && !input.reversesId
      ? averageCostAfterReceipt({
          onHandMilli: item.onHandMilli,
          avgCostPaisa: item.avgCostPaisa,
          inMilli: input.quantityMilli,
          unitCostPaisa: unitCost,
        })
      : item.avgCostPaisa;
  const [move] = await tx
    .insert(stockMoves)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      itemId: item.id,
      kind: input.kind,
      quantityMilli: input.quantityMilli,
      unitCostPaisa: unitCost,
      valuePaisa: moveValue(input.quantityMilli, unitCost),
      balanceAfterMilli: balance,
      department: input.department ?? null,
      reason: input.reason ?? null,
      note: clean(input.note) ?? null,
      purchaseOrderId: input.purchaseOrderId ?? null,
      purchaseOrderLineId: input.purchaseOrderLineId ?? null,
      reversesId: input.reversesId ?? null,
      createdBy: actor.userId,
    })
    .returning();
  await tx
    .update(stockItems)
    .set({
      onHandMilli: balance,
      avgCostPaisa: avg,
      updatedAt: new Date(),
      version: item.version + 1,
    })
    .where(eq(stockItems.id, item.id));
  return move!;
};

/** One issue slip: several items out to a department in one transaction. */
export const issueStock = async (
  tx: Tx,
  actor: OpsActor,
  input: {
    propertyId: string;
    department: Department;
    note?: string | null;
    lines: { itemId: string; quantityMilli: number }[];
  },
) => {
  if (!(DEPARTMENTS as readonly string[]).includes(input.department))
    throw new OpsError("invalid_request", "Pick where the stock is going.");
  if (input.lines.length === 0) throw new OpsError("invalid_request", "Add at least one item.");
  if (new Set(input.lines.map((l) => l.itemId)).size !== input.lines.length)
    throw new OpsError("invalid_request", "Each item once per slip.");
  const moves = [];
  for (const line of input.lines) {
    checkQty(line.quantityMilli);
    moves.push(
      await applyMove(tx, actor, {
        propertyId: input.propertyId,
        itemId: line.itemId,
        kind: "issue",
        quantityMilli: -line.quantityMilli,
        department: input.department,
        note: input.note,
      }),
    );
  }
  return {
    moveIds: moves.map((m) => m.id),
    valuePaisa: -moves.reduce((s, m) => s + m.valuePaisa, 0),
  };
};

/**
 * A stock count ("there are 12 left": mode set) or waste and breakage
 * (mode delta, usually negative). Stock found during a count comes in at the
 * average cost unless a cost is given.
 */
export const adjustStock = async (
  tx: Tx,
  actor: OpsActor,
  input: {
    propertyId: string;
    itemId: string;
    mode: "set" | "delta";
    quantityMilli: number;
    reason: AdjustReason;
    note?: string | null;
  },
) => {
  const [item] = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.id, input.itemId), eq(stockItems.propertyId, input.propertyId)));
  if (!item) throw new OpsError("not_found", "Item not found.");
  if (!Number.isSafeInteger(input.quantityMilli))
    throw new OpsError("invalid_request", "Enter a quantity.");
  const delta = input.mode === "set" ? input.quantityMilli - item.onHandMilli : input.quantityMilli;
  if (input.mode === "set" && input.quantityMilli < 0)
    throw new OpsError("invalid_request", "A count cannot be negative.");
  if (delta === 0) throw new OpsError("invalid_request", "That is already the stock on hand.");
  const move = await applyMove(tx, actor, {
    propertyId: input.propertyId,
    itemId: item.id,
    kind: "adjustment",
    quantityMilli: delta,
    unitCostPaisa: item.avgCostPaisa,
    reason: input.reason,
    note: input.note,
  });
  return { moveId: move.id, deltaMilli: delta, balanceMilli: move.balanceAfterMilli };
};

/**
 * Cancels a move with an opposite one. A reversed receipt also takes the
 * quantity off its purchase order line.
 */
export const reverseStockMove = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; moveId: string; note: string },
) => {
  const note = input.note.trim();
  if (note.length < 3) throw new OpsError("invalid_request", "Say why the move is reversed.");
  const [move] = await tx
    .select()
    .from(stockMoves)
    .where(and(eq(stockMoves.id, input.moveId), eq(stockMoves.propertyId, input.propertyId)));
  if (!move) throw new OpsError("not_found", "Move not found.");
  if (move.reversesId) throw new OpsError("already_reversed", "A reversal cannot be reversed.");
  const [done] = await tx
    .select({ id: stockMoves.id })
    .from(stockMoves)
    .where(eq(stockMoves.reversesId, move.id));
  if (done) throw new OpsError("already_reversed", "This move is already reversed.");
  let reversal;
  try {
    reversal = await applyMove(tx, actor, {
      propertyId: input.propertyId,
      itemId: move.itemId,
      kind: move.kind,
      quantityMilli: -move.quantityMilli,
      unitCostPaisa: move.unitCostPaisa,
      department: move.department as Department | null,
      reason: move.reason,
      note,
      purchaseOrderId: move.purchaseOrderId,
      purchaseOrderLineId: move.purchaseOrderLineId,
      reversesId: move.id,
    });
  } catch (err) {
    if (constraintOf(err) === "stock_moves_reverses_uq")
      throw new OpsError("already_reversed", "This move is already reversed.");
    throw err;
  }
  if (move.purchaseOrderLineId && move.purchaseOrderId) {
    await tx
      .update(purchaseOrderLines)
      .set({ receivedMilli: sql`${purchaseOrderLines.receivedMilli} - ${move.quantityMilli}` })
      .where(eq(purchaseOrderLines.id, move.purchaseOrderLineId));
    await refreshPoAfterReceipt(tx, move.purchaseOrderId);
  }
  return { reversalId: reversal.id };
};

export type MoveFilter = {
  itemId?: string;
  kind?: MoveKind;
  department?: Department;
  from?: string;
  to?: string;
  page?: number;
};

const PAGE_SIZE = 50;

export const listStockMoves = async (tx: Tx, propertyId: string, filter: MoveFilter = {}) => {
  const { timeZone } = await propertyDay(tx, propertyId);
  const where: SQL[] = [eq(stockMoves.propertyId, propertyId)];
  if (filter.itemId) where.push(eq(stockMoves.itemId, filter.itemId));
  if (filter.kind) where.push(eq(stockMoves.kind, filter.kind));
  if (filter.department) where.push(eq(stockMoves.department, filter.department));
  const localDay = sql`(${stockMoves.createdAt} AT TIME ZONE ${timeZone})::date`;
  if (filter.from) where.push(gte(localDay, sql`${filter.from}::date`));
  if (filter.to) where.push(lt(localDay, sql`${filter.to}::date + 1`));
  const page = Math.max(1, filter.page ?? 1);
  const [total] = await tx
    .select({ n: count() })
    .from(stockMoves)
    .where(and(...where));
  const reversedBy = tx
    .select({ reversesId: stockMoves.reversesId })
    .from(stockMoves)
    .where(and(eq(stockMoves.propertyId, propertyId), sql`${stockMoves.reversesId} IS NOT NULL`));
  const reversed = new Set((await reversedBy).map((r) => r.reversesId!));
  const rows = await tx
    .select({
      move: stockMoves,
      itemName: stockItems.name,
      itemNameBn: stockItems.nameBn,
      unit: stockItems.unit,
      byName: user.name,
      poCode: purchaseOrders.code,
    })
    .from(stockMoves)
    .innerJoin(stockItems, eq(stockItems.id, stockMoves.itemId))
    .leftJoin(user, eq(user.id, stockMoves.createdBy))
    .leftJoin(purchaseOrders, eq(purchaseOrders.id, stockMoves.purchaseOrderId))
    .where(and(...where))
    .orderBy(desc(stockMoves.createdAt), desc(stockMoves.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return {
    page,
    pageSize: PAGE_SIZE,
    total: Number(total?.n ?? 0),
    items: rows.map((r) => ({
      id: r.move.id,
      createdAt: iso(r.move.createdAt)!,
      item: { id: r.move.itemId, name: r.itemName, nameBn: r.itemNameBn, unit: r.unit },
      kind: r.move.kind,
      quantityMilli: r.move.quantityMilli,
      unitCostPaisa: r.move.unitCostPaisa,
      valuePaisa: r.move.valuePaisa,
      balanceAfterMilli: r.move.balanceAfterMilli,
      department: r.move.department,
      reason: r.move.reason,
      note: r.move.note,
      purchaseOrder: r.move.purchaseOrderId
        ? { id: r.move.purchaseOrderId, code: r.poCode! }
        : null,
      reversesId: r.move.reversesId,
      reversed: reversed.has(r.move.id),
      by: r.byName ?? null,
    })),
  };
};

/* ---------- purchase orders ---------- */

export type PoLineInput = { itemId: string; quantityMilli: number; unitCostPaisa: number };

const checkLines = async (tx: Tx, propertyId: string, lines: PoLineInput[]) => {
  if (lines.length === 0) throw new OpsError("invalid_request", "Add at least one item.");
  if (lines.length > 100) throw new OpsError("invalid_request", "At most 100 lines per order.");
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length)
    throw new OpsError("invalid_request", "Each item once per order.");
  for (const l of lines) {
    checkQty(l.quantityMilli);
    if (!Number.isSafeInteger(l.unitCostPaisa) || l.unitCostPaisa < 0)
      throw new OpsError("invalid_request", "Unit cost cannot be negative.");
  }
  const found = await tx
    .select({ id: stockItems.id })
    .from(stockItems)
    .where(
      and(
        eq(stockItems.propertyId, propertyId),
        inArray(
          stockItems.id,
          lines.map((l) => l.itemId),
        ),
      ),
    );
  if (found.length !== lines.length) throw new OpsError("not_found", "Item not found.");
};

const writeLines = async (
  tx: Tx,
  actor: OpsActor,
  po: { id: string; propertyId: string },
  lines: PoLineInput[],
) => {
  await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, po.id));
  await tx.insert(purchaseOrderLines).values(
    lines.map((l, i) => ({
      tenantId: actor.tenantId,
      propertyId: po.propertyId,
      purchaseOrderId: po.id,
      itemId: l.itemId,
      quantityMilli: l.quantityMilli,
      unitCostPaisa: l.unitCostPaisa,
      lineTotalPaisa: poLineTotal(l),
      sort: i,
    })),
  );
  return poTotal(lines);
};

const lockPo = async (tx: Tx, propertyId: string, poId: string, expectedVersion?: number) => {
  const [po] = await tx
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.propertyId, propertyId)))
    .for("update");
  if (!po) throw new OpsError("not_found", "Purchase order not found.");
  checkVersion(po, expectedVersion);
  return po;
};

export const createPurchaseOrder = async (
  tx: Tx,
  actor: OpsActor,
  input: {
    propertyId: string;
    supplierId: string;
    orderDate?: string;
    expectedDate?: string | null;
    note?: string | null;
    lines: PoLineInput[];
    /** Send it now (status ordered) rather than keep a draft. */
    place?: boolean;
  },
) => {
  await requireSupplier(tx, input.propertyId, input.supplierId);
  await checkLines(tx, input.propertyId, input.lines);
  const { today } = await propertyDay(tx, input.propertyId, actor.now);
  const n = await nextNumber(tx, actor, input.propertyId, "purchase_order");
  const now = actor.now ?? new Date();
  const [po] = await tx
    .insert(purchaseOrders)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      code: poCode(n),
      supplierId: input.supplierId,
      status: input.place ? "ordered" : "draft",
      orderDate: input.orderDate ?? today,
      expectedDate: input.expectedDate ?? null,
      note: clean(input.note) ?? null,
      orderedAt: input.place ? now : null,
      orderedBy: input.place ? actor.userId : null,
      createdBy: actor.userId,
    })
    .returning();
  const total = await writeLines(tx, actor, po!, input.lines);
  await tx.update(purchaseOrders).set({ totalPaisa: total }).where(eq(purchaseOrders.id, po!.id));
  return getPurchaseOrder(tx, input.propertyId, po!.id);
};

/** Edit a draft: supplier, dates, note and the whole set of lines. */
export const updatePurchaseOrder = async (
  tx: Tx,
  actor: OpsActor,
  input: {
    propertyId: string;
    poId: string;
    expectedVersion?: number;
    supplierId?: string;
    orderDate?: string;
    expectedDate?: string | null;
    note?: string | null;
    lines?: PoLineInput[];
  },
) => {
  const po = await lockPo(tx, input.propertyId, input.poId, input.expectedVersion);
  if (po.status !== "draft")
    throw new OpsError(
      "transition_refused",
      "Only a draft can be edited. Cancel and re-order instead.",
    );
  if (input.supplierId) await requireSupplier(tx, input.propertyId, input.supplierId);
  let total = po.totalPaisa;
  if (input.lines) {
    await checkLines(tx, input.propertyId, input.lines);
    total = await writeLines(tx, actor, po, input.lines);
  }
  await tx
    .update(purchaseOrders)
    .set({
      ...(input.supplierId && { supplierId: input.supplierId }),
      ...(input.orderDate && { orderDate: input.orderDate }),
      ...(input.expectedDate !== undefined && { expectedDate: input.expectedDate }),
      ...(input.note !== undefined && { note: clean(input.note) ?? null }),
      totalPaisa: total,
      version: po.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, po.id));
  return getPurchaseOrder(tx, input.propertyId, po.id);
};

export const placePurchaseOrder = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; poId: string; expectedVersion?: number },
) => {
  const po = await lockPo(tx, input.propertyId, input.poId, input.expectedVersion);
  if (po.status !== "draft")
    throw new OpsError("transition_refused", "This order is already placed.");
  await tx
    .update(purchaseOrders)
    .set({
      status: "ordered",
      orderedAt: actor.now ?? new Date(),
      orderedBy: actor.userId,
      version: po.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, po.id));
  return getPurchaseOrder(tx, input.propertyId, po.id);
};

export const cancelPurchaseOrder = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; poId: string; reason: string; expectedVersion?: number },
) => {
  const po = await lockPo(tx, input.propertyId, input.poId, input.expectedVersion);
  if (po.status === "cancelled") throw new OpsError("transition_refused", "Already cancelled.");
  if (po.status !== "draft" && po.status !== "ordered")
    throw new OpsError(
      "transition_refused",
      "Stock has arrived on this order. Reverse the receipts first.",
    );
  if (po.paidPaisa > 0)
    throw new OpsError("transition_refused", "This order has payments. Void them first.");
  if (input.reason.trim().length < 3) throw new OpsError("invalid_request", "Give a reason.");
  await tx
    .update(purchaseOrders)
    .set({
      status: "cancelled",
      cancelledAt: actor.now ?? new Date(),
      cancelledBy: actor.userId,
      cancelReason: input.reason.trim(),
      version: po.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, po.id));
  return getPurchaseOrder(tx, input.propertyId, po.id);
};

const refreshPoAfterReceipt = async (tx: Tx, poId: string) => {
  const [po] = await tx
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, poId))
    .for("update");
  const lines = await tx
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, poId));
  const status: PoStatus = po!.status === "cancelled" ? "cancelled" : poStatusAfterReceipt(lines);
  await tx
    .update(purchaseOrders)
    .set({
      status,
      receivedValuePaisa: poReceivedValue(lines),
      version: po!.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, poId));
};

/**
 * Goods arrive: each line's quantity goes into stock at the order's unit cost
 * (or the cost on the delivery note), and the order moves to part or fully
 * received. A draft is placed on its first receipt.
 */
export const receivePurchaseOrder = async (
  tx: Tx,
  actor: OpsActor,
  input: {
    propertyId: string;
    poId: string;
    expectedVersion?: number;
    note?: string | null;
    lines: { lineId: string; quantityMilli: number; unitCostPaisa?: number }[];
  },
) => {
  const po = await lockPo(tx, input.propertyId, input.poId, input.expectedVersion);
  if (po.status === "cancelled" || po.status === "received")
    throw new OpsError("transition_refused", "Nothing more can be received on this order.");
  const lines = await tx
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, po.id));
  const picks = input.lines.filter((l) => l.quantityMilli > 0);
  if (picks.length === 0) throw new OpsError("invalid_request", "Enter what arrived.");
  if (po.status === "draft")
    await tx
      .update(purchaseOrders)
      .set({ status: "ordered", orderedAt: actor.now ?? new Date(), orderedBy: actor.userId })
      .where(eq(purchaseOrders.id, po.id));
  for (const pick of picks) {
    const line = lines.find((l) => l.id === pick.lineId);
    if (!line) throw new OpsError("not_found", "That line is not on this order.");
    checkQty(pick.quantityMilli);
    if (pick.quantityMilli > outstandingMilli(line))
      throw new OpsError("invalid_request", "That is more than is still to come on the line.", {
        lineId: line.id,
        outstandingMilli: outstandingMilli(line),
      });
    const unitCost = pick.unitCostPaisa ?? line.unitCostPaisa;
    if (pick.unitCostPaisa != null && pick.unitCostPaisa !== line.unitCostPaisa) {
      // The delivery note's price wins: the line (and the order total) follow it.
      await tx
        .update(purchaseOrderLines)
        .set({
          unitCostPaisa: unitCost,
          lineTotalPaisa: moveValue(line.quantityMilli, unitCost),
        })
        .where(eq(purchaseOrderLines.id, line.id));
    }
    await applyMove(tx, actor, {
      propertyId: input.propertyId,
      itemId: line.itemId,
      kind: "purchase",
      quantityMilli: pick.quantityMilli,
      unitCostPaisa: unitCost,
      note: input.note,
      purchaseOrderId: po.id,
      purchaseOrderLineId: line.id,
    });
    await tx
      .update(purchaseOrderLines)
      .set({ receivedMilli: sql`${purchaseOrderLines.receivedMilli} + ${pick.quantityMilli}` })
      .where(eq(purchaseOrderLines.id, line.id));
    await tx
      .update(stockItems)
      .set({ defaultSupplierId: po.supplierId })
      .where(and(eq(stockItems.id, line.itemId), isNull(stockItems.defaultSupplierId)));
  }
  const after = await tx
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, po.id));
  await tx
    .update(purchaseOrders)
    .set({ totalPaisa: poTotal(after) })
    .where(eq(purchaseOrders.id, po.id));
  await refreshPoAfterReceipt(tx, po.id);
  return getPurchaseOrder(tx, input.propertyId, po.id);
};

export const listPurchaseOrders = async (
  tx: Tx,
  propertyId: string,
  filter: { status?: PoStatus | "open"; supplierId?: string } = {},
) => {
  const where: SQL[] = [eq(purchaseOrders.propertyId, propertyId)];
  if (filter.status === "open")
    where.push(inArray(purchaseOrders.status, ["draft", "ordered", "partially_received"]));
  else if (filter.status) where.push(eq(purchaseOrders.status, filter.status));
  if (filter.supplierId) where.push(eq(purchaseOrders.supplierId, filter.supplierId));
  const rows = await tx
    .select({
      po: purchaseOrders,
      supplierName: suppliers.name,
      lineCount: sql<number>`(select count(*)::int from ${purchaseOrderLines} l where l.purchase_order_id = ${purchaseOrders.id})`,
    })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .where(and(...where))
    .orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.code))
    .limit(200);
  return rows.map((r) => poSummary(r.po, r.supplierName, Number(r.lineCount)));
};

const poSummary = (
  po: typeof purchaseOrders.$inferSelect,
  supplierName: string,
  lineCount: number,
) => ({
  id: po.id,
  code: po.code,
  status: po.status,
  supplier: { id: po.supplierId, name: supplierName },
  orderDate: po.orderDate,
  expectedDate: po.expectedDate,
  totalPaisa: po.totalPaisa,
  receivedValuePaisa: po.receivedValuePaisa,
  paidPaisa: po.paidPaisa,
  /** What the supplier is owed for goods that arrived, less what was paid. */
  duePaisa: Math.max(0, po.receivedValuePaisa - po.paidPaisa),
  lineCount,
  note: po.note,
  version: po.version,
});
export type PoSummary = ReturnType<typeof poSummary>;

export const getPurchaseOrder = async (tx: Tx, propertyId: string, poId: string) => {
  const [row] = await tx
    .select({ po: purchaseOrders, supplierName: suppliers.name })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.propertyId, propertyId)));
  if (!row) throw new OpsError("not_found", "Purchase order not found.");
  const lines = await tx
    .select({ line: purchaseOrderLines, item: stockItems })
    .from(purchaseOrderLines)
    .innerJoin(stockItems, eq(stockItems.id, purchaseOrderLines.itemId))
    .where(eq(purchaseOrderLines.purchaseOrderId, poId))
    .orderBy(asc(purchaseOrderLines.sort));
  return {
    ...poSummary(row.po, row.supplierName, lines.length),
    cancelReason: row.po.cancelReason,
    lines: lines.map((l) => ({
      id: l.line.id,
      item: { id: l.item.id, name: l.item.name, nameBn: l.item.nameBn, unit: l.item.unit },
      quantityMilli: l.line.quantityMilli,
      receivedMilli: l.line.receivedMilli,
      outstandingMilli: outstandingMilli(l.line),
      unitCostPaisa: l.line.unitCostPaisa,
      lineTotalPaisa: l.line.lineTotalPaisa,
    })),
  };
};
export type PurchaseOrderView = Awaited<ReturnType<typeof getPurchaseOrder>>;

/** Used by Expenses when a supplier payment is recorded or voided against an order. */
export const addPoPayment = async (
  tx: Tx,
  propertyId: string,
  poId: string,
  deltaPaisa: number,
) => {
  const po = await lockPo(tx, propertyId, poId);
  if (deltaPaisa > 0 && po.status === "cancelled")
    throw new OpsError("transition_refused", "This order is cancelled.");
  await tx
    .update(purchaseOrders)
    .set({
      paidPaisa: Math.max(0, po.paidPaisa + deltaPaisa),
      version: po.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, po.id));
  return po;
};
