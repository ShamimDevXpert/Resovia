import { randomUUID } from "node:crypto";
import {
  cashCategoryForExpense,
  DEFAULT_EXPENSE_CATEGORIES,
  expenseCode,
  isReceiptKeyFor,
  PURCHASES_CATEGORY_CODE,
  RECEIPT_CONTENT_TYPES,
  voidRefusal,
  type PaidFrom,
} from "@resovia/core/expenses";
import { and, asc, count, desc, eq, gte, ilike, lte, or, sql, sum, type SQL } from "drizzle-orm";
import type { Tx } from "../client";
import { postCashboxEntry, requireOpenCashboxSession } from "../cashbox/seam";
import { reverseCashboxEntry } from "../cashbox/writes";
import { user } from "../schema/auth";
import { cashboxes, cashboxSessions } from "../schema/cashbox";
import { expenseCategories, expenses, purchaseOrders, suppliers } from "../schema/operations";
import {
  asOpsError,
  checkVersion,
  constraintOf,
  iso,
  nextNumber,
  OpsError,
  propertyDay,
  type OpsActor,
} from "./common";
import { addPoPayment } from "./inventory";

/* ---------- categories ---------- */

/** The default categories, added the first time a property looks at Expenses. */
export const ensureExpenseCategories = async (tx: Tx, actor: OpsActor, propertyId: string) => {
  const [any] = await tx
    .select({ id: expenseCategories.id })
    .from(expenseCategories)
    .where(eq(expenseCategories.propertyId, propertyId))
    .limit(1);
  if (any) return;
  await tx
    .insert(expenseCategories)
    .values(
      DEFAULT_EXPENSE_CATEGORIES.map((c, i) => ({
        tenantId: actor.tenantId,
        propertyId,
        code: c.code,
        name: c.name.en,
        nameBn: c.name.bn,
        sort: i,
      })),
    )
    .onConflictDoNothing();
};

export const listExpenseCategories = async (tx: Tx, actor: OpsActor, propertyId: string) => {
  await ensureExpenseCategories(tx, actor, propertyId);
  const { today } = await propertyDay(tx, propertyId, actor.now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const rows = await tx
    .select({
      c: expenseCategories,
      used: sql<number>`(select count(*)::int from ${expenses} e where e.category_id = ${expenseCategories.id})`,
      monthPaisa: sql<number>`(select coalesce(sum(e.amount_paisa), 0)::bigint from ${expenses} e
        where e.category_id = ${expenseCategories.id} and e.status = 'posted' and e.expense_date >= ${monthStart}::date)`,
    })
    .from(expenseCategories)
    .where(eq(expenseCategories.propertyId, propertyId))
    .orderBy(
      desc(expenseCategories.isActive),
      asc(expenseCategories.sort),
      asc(expenseCategories.name),
    );
  return rows.map((r) => ({
    id: r.c.id,
    code: r.c.code,
    name: r.c.name,
    nameBn: r.c.nameBn,
    isActive: r.c.isActive,
    expenseCount: Number(r.used),
    thisMonthPaisa: Number(r.monthPaisa),
  }));
};

const duplicate = (err: unknown): never => {
  if (constraintOf(err)?.startsWith("expense_categories_name"))
    throw new OpsError("duplicate", "There is already a category with that name.");
  throw err;
};

export const createExpenseCategory = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; name: string; nameBn?: string | null },
) => {
  await ensureExpenseCategories(tx, actor, input.propertyId);
  const [max] = await tx
    .select({ sort: sql<number>`coalesce(max(${expenseCategories.sort}), 0)` })
    .from(expenseCategories)
    .where(eq(expenseCategories.propertyId, input.propertyId));
  try {
    const [row] = await tx
      .insert(expenseCategories)
      .values({
        tenantId: actor.tenantId,
        propertyId: input.propertyId,
        name: input.name.trim(),
        nameBn: input.nameBn?.trim() || null,
        sort: Number(max?.sort ?? 0) + 1,
      })
      .returning();
    return { id: row!.id };
  } catch (err) {
    return duplicate(err);
  }
};

export const updateExpenseCategory = async (
  tx: Tx,
  input: {
    propertyId: string;
    categoryId: string;
    name?: string;
    nameBn?: string | null;
    isActive?: boolean;
  },
) => {
  try {
    const [row] = await tx
      .update(expenseCategories)
      .set({
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.nameBn !== undefined && { nameBn: input.nameBn?.trim() || null }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenseCategories.id, input.categoryId),
          eq(expenseCategories.propertyId, input.propertyId),
        ),
      )
      .returning({ id: expenseCategories.id });
    if (!row) throw new OpsError("not_found", "Category not found.");
    return row;
  } catch (err) {
    return duplicate(err);
  }
};

/* ---------- expenses ---------- */

export type ReceiptInput = { key: string; contentType: string };

const checkReceipt = (actor: OpsActor, propertyId: string, receipt: ReceiptInput) => {
  if (!isReceiptKeyFor(receipt.key, actor.tenantId, propertyId))
    throw new OpsError("invalid_request", "That receipt upload does not belong here.");
  if (!(RECEIPT_CONTENT_TYPES as readonly string[]).includes(receipt.contentType))
    throw new OpsError("invalid_request", "Receipts must be a photo or a PDF.");
};

export type NewExpense = {
  propertyId: string;
  expenseDate?: string;
  categoryId?: string;
  supplierId?: string | null;
  description: string;
  amountPaisa: number;
  paidFrom: PaidFrom;
  /** The drawer to pay from; the front desk drawer when omitted. */
  cashboxId?: string;
  reference?: string | null;
  purchaseOrderId?: string | null;
  receipt?: ReceiptInput | null;
};

/**
 * Records an expense. From a cashbox it is a cash out of today's open drawer
 * (supplier payment for a purchase order, petty expense otherwise); from the
 * bank it is recorded with an optional reference. Paying a purchase order
 * moves the order's paid amount.
 */
export const createExpense = async (tx: Tx, actor: OpsActor, input: NewExpense) => {
  if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0)
    throw new OpsError("invalid_request", "Enter an amount.");
  const description = input.description.trim();
  if (!description) throw new OpsError("invalid_request", "Say what the expense was for.");
  const { today } = await propertyDay(tx, input.propertyId, actor.now);
  const expenseDate = input.expenseDate ?? today;
  if (expenseDate > today)
    throw new OpsError("invalid_request", "An expense cannot be in the future.");
  if (input.paidFrom === "cashbox" && expenseDate !== today)
    throw new OpsError(
      "invalid_request",
      "Cash comes out of today's drawer, so a cash expense is dated today. Use bank for an older bill.",
    );
  if (input.receipt) checkReceipt(actor, input.propertyId, input.receipt);
  await ensureExpenseCategories(tx, actor, input.propertyId);

  let supplierId = input.supplierId ?? null;
  let categoryId = input.categoryId;
  if (input.purchaseOrderId) {
    const [po] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, input.purchaseOrderId),
          eq(purchaseOrders.propertyId, input.propertyId),
        ),
      );
    if (!po) throw new OpsError("not_found", "Purchase order not found.");
    if (po.status === "cancelled" || po.status === "draft")
      throw new OpsError("transition_refused", "Place the order before paying for it.");
    const owed = Math.max(po.totalPaisa, po.receivedValuePaisa) - po.paidPaisa;
    if (input.amountPaisa > owed)
      throw new OpsError("invalid_request", "That is more than is owed on this order.", {
        owedPaisa: Math.max(0, owed),
      });
    supplierId = po.supplierId;
    if (!categoryId) {
      const [purchases] = await tx
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.propertyId, input.propertyId),
            eq(expenseCategories.code, PURCHASES_CATEGORY_CODE),
          ),
        );
      categoryId = purchases?.id;
    }
    await addPoPayment(tx, input.propertyId, po.id, input.amountPaisa);
  }
  if (!categoryId) throw new OpsError("invalid_request", "Pick a category.");
  const [category] = await tx
    .select()
    .from(expenseCategories)
    .where(
      and(eq(expenseCategories.id, categoryId), eq(expenseCategories.propertyId, input.propertyId)),
    );
  if (!category) throw new OpsError("not_found", "Category not found.");
  if (!category.isActive) throw new OpsError("invalid_request", "That category is archived.");
  if (supplierId) {
    const [s] = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.propertyId, input.propertyId)));
    if (!s) throw new OpsError("not_found", "Supplier not found.");
  }

  const id = randomUUID();
  const code = expenseCode(await nextNumber(tx, actor, input.propertyId, "expense"));
  let cash: { cashboxId: string; sessionId: string; entryId: string } | null = null;
  if (input.paidFrom === "cashbox") {
    try {
      const session = await requireOpenCashboxSession(tx, {
        propertyId: input.propertyId,
        cashboxId: input.cashboxId,
      });
      const entry = await postCashboxEntry(
        tx,
        {
          sessionId: session.sessionId,
          direction: "out",
          category: cashCategoryForExpense(input),
          amountPaisa: input.amountPaisa,
          note: `${code} · ${description}`.slice(0, 300),
          sourceType: "expense",
          sourceId: id,
        },
        actor,
      );
      cash = { cashboxId: session.cashboxId, sessionId: session.sessionId, entryId: entry.entryId };
    } catch (err) {
      asOpsError(err);
    }
  }
  await tx.insert(expenses).values({
    id,
    tenantId: actor.tenantId,
    propertyId: input.propertyId,
    code,
    expenseDate,
    categoryId,
    supplierId,
    description,
    amountPaisa: input.amountPaisa,
    paidFrom: input.paidFrom,
    reference: input.reference?.trim() || null,
    cashboxId: cash?.cashboxId ?? null,
    cashboxSessionId: cash?.sessionId ?? null,
    cashboxEntryId: cash?.entryId ?? null,
    purchaseOrderId: input.purchaseOrderId ?? null,
    receiptKey: input.receipt?.key ?? null,
    receiptContentType: input.receipt?.contentType ?? null,
    createdBy: actor.userId,
  });
  return getExpense(tx, input.propertyId, id);
};

export const attachExpenseReceipt = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; expenseId: string; receipt: ReceiptInput },
) => {
  checkReceipt(actor, input.propertyId, input.receipt);
  const [row] = await tx
    .update(expenses)
    .set({
      receiptKey: input.receipt.key,
      receiptContentType: input.receipt.contentType,
      version: sql`${expenses.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(expenses.id, input.expenseId), eq(expenses.propertyId, input.propertyId)))
    .returning({ id: expenses.id });
  if (!row) throw new OpsError("not_found", "Expense not found.");
  return getExpense(tx, input.propertyId, row.id);
};

/**
 * Voids an expense. Cash goes back into the drawer it left, which is only
 * possible while that day is open; after that the expense stays and a cash in
 * is recorded instead. A purchase-order payment comes off the order.
 */
export const voidExpense = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; expenseId: string; reason: string; expectedVersion?: number },
) => {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new OpsError("invalid_request", "Give a reason.");
  const [row] = await tx
    .select({ e: expenses, sessionStatus: cashboxSessions.status })
    .from(expenses)
    .leftJoin(cashboxSessions, eq(cashboxSessions.id, expenses.cashboxSessionId))
    .where(and(eq(expenses.id, input.expenseId), eq(expenses.propertyId, input.propertyId)))
    .for("update", { of: expenses });
  if (!row) throw new OpsError("not_found", "Expense not found.");
  checkVersion(row.e, input.expectedVersion);
  const refused = voidRefusal({
    status: row.e.status,
    paidFrom: row.e.paidFrom,
    sessionOpen: row.sessionStatus === "open",
  });
  if (refused === "already_void")
    throw new OpsError("already_void", "This expense is already void.");
  if (refused === "session_closed")
    throw new OpsError(
      "session_closed",
      "That cashbox day is closed. Record the money coming back as a cash in instead.",
    );
  let voidEntryId: string | null = null;
  if (row.e.cashboxEntryId) {
    try {
      const res = await reverseCashboxEntry(
        tx,
        {
          propertyId: input.propertyId,
          entryId: row.e.cashboxEntryId,
          note: `Void ${row.e.code}: ${reason}`.slice(0, 300),
          fromSource: "expense",
        },
        actor,
      );
      voidEntryId = res.reversalIds[0] ?? null;
    } catch (err) {
      asOpsError(err);
    }
  }
  if (row.e.purchaseOrderId)
    await addPoPayment(tx, input.propertyId, row.e.purchaseOrderId, -row.e.amountPaisa);
  await tx
    .update(expenses)
    .set({
      status: "void",
      voidReason: reason,
      voidedAt: actor.now ?? new Date(),
      voidedBy: actor.userId,
      voidEntryId,
      version: row.e.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(expenses.id, row.e.id));
  return getExpense(tx, input.propertyId, row.e.id);
};

const expenseSelect = {
  e: expenses,
  categoryName: expenseCategories.name,
  categoryNameBn: expenseCategories.nameBn,
  supplierName: suppliers.name,
  poCode: purchaseOrders.code,
  cashboxName: cashboxes.name,
  cashboxKind: cashboxes.kind,
  byName: user.name,
};

const expenseRows = (tx: Tx) =>
  tx
    .select(expenseSelect)
    .from(expenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
    .leftJoin(suppliers, eq(suppliers.id, expenses.supplierId))
    .leftJoin(purchaseOrders, eq(purchaseOrders.id, expenses.purchaseOrderId))
    .leftJoin(cashboxes, eq(cashboxes.id, expenses.cashboxId))
    .leftJoin(user, eq(user.id, expenses.createdBy));

type ExpenseRow = Awaited<ReturnType<ReturnType<typeof expenseRows>["where"]>>[number];

const expenseView = (r: ExpenseRow) => ({
  id: r.e.id,
  code: r.e.code,
  expenseDate: r.e.expenseDate,
  category: { id: r.e.categoryId, name: r.categoryName, nameBn: r.categoryNameBn },
  supplier: r.e.supplierId ? { id: r.e.supplierId, name: r.supplierName! } : null,
  description: r.e.description,
  amountPaisa: r.e.amountPaisa,
  paidFrom: r.e.paidFrom,
  cashbox: r.e.cashboxId ? { id: r.e.cashboxId, name: r.cashboxName!, kind: r.cashboxKind! } : null,
  reference: r.e.reference,
  purchaseOrder: r.e.purchaseOrderId ? { id: r.e.purchaseOrderId, code: r.poCode! } : null,
  hasReceipt: r.e.receiptKey !== null,
  status: r.e.status,
  voidReason: r.e.voidReason,
  voidedAt: iso(r.e.voidedAt),
  createdAt: iso(r.e.createdAt)!,
  by: r.byName ?? null,
  version: r.e.version,
});
export type ExpenseView = ReturnType<typeof expenseView>;

export const getExpense = async (tx: Tx, propertyId: string, expenseId: string) => {
  const [row] = await expenseRows(tx).where(
    and(eq(expenses.id, expenseId), eq(expenses.propertyId, propertyId)),
  );
  if (!row) throw new OpsError("not_found", "Expense not found.");
  return expenseView(row);
};

/** The private storage key of an expense's receipt, for a short-lived view link. */
export const getExpenseReceipt = async (tx: Tx, propertyId: string, expenseId: string) => {
  const [row] = await tx
    .select({ key: expenses.receiptKey, contentType: expenses.receiptContentType })
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.propertyId, propertyId)));
  if (!row) throw new OpsError("not_found", "Expense not found.");
  if (!row.key) throw new OpsError("not_found", "No receipt on this expense.");
  return { key: row.key, contentType: row.contentType! };
};

export type ExpenseFilter = {
  from?: string;
  to?: string;
  categoryId?: string;
  paidFrom?: PaidFrom;
  status?: "posted" | "void" | "all";
  q?: string;
  page?: number;
};

const PAGE_SIZE = 50;

export const listExpenses = async (
  tx: Tx,
  actor: OpsActor,
  propertyId: string,
  filter: ExpenseFilter = {},
) => {
  await ensureExpenseCategories(tx, actor, propertyId);
  const { today } = await propertyDay(tx, propertyId, actor.now);
  const from = filter.from ?? `${today.slice(0, 7)}-01`;
  const to = filter.to ?? today;
  const where: SQL[] = [
    eq(expenses.propertyId, propertyId),
    gte(expenses.expenseDate, from),
    lte(expenses.expenseDate, to),
  ];
  if (filter.categoryId) where.push(eq(expenses.categoryId, filter.categoryId));
  if (filter.paidFrom) where.push(eq(expenses.paidFrom, filter.paidFrom));
  const status = filter.status ?? "all";
  if (status !== "all") where.push(eq(expenses.status, status));
  if (filter.q) {
    const like = `%${filter.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(
      or(
        ilike(expenses.description, like),
        ilike(expenses.code, like),
        ilike(expenses.reference, like),
        ilike(suppliers.name, like),
      )!,
    );
  }
  const page = Math.max(1, filter.page ?? 1);
  const [totals] = await tx
    .select({
      n: count(),
      posted: sql<number>`coalesce(sum(${expenses.amountPaisa}) filter (where ${expenses.status} = 'posted'), 0)`,
      cash: sql<number>`coalesce(sum(${expenses.amountPaisa}) filter (where ${expenses.status} = 'posted' and ${expenses.paidFrom} = 'cashbox'), 0)`,
      bank: sql<number>`coalesce(sum(${expenses.amountPaisa}) filter (where ${expenses.status} = 'posted' and ${expenses.paidFrom} = 'bank'), 0)`,
    })
    .from(expenses)
    .leftJoin(suppliers, eq(suppliers.id, expenses.supplierId))
    .where(and(...where));
  const byCategory = await tx
    .select({
      id: expenseCategories.id,
      name: expenseCategories.name,
      nameBn: expenseCategories.nameBn,
      amount: sum(expenses.amountPaisa),
    })
    .from(expenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
    .leftJoin(suppliers, eq(suppliers.id, expenses.supplierId))
    .where(and(...where, eq(expenses.status, "posted")))
    .groupBy(expenseCategories.id, expenseCategories.name, expenseCategories.nameBn)
    .orderBy(desc(sum(expenses.amountPaisa)));
  const rows = await expenseRows(tx)
    .where(and(...where))
    .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return {
    from,
    to,
    page,
    pageSize: PAGE_SIZE,
    total: Number(totals?.n ?? 0),
    totalPaisa: Number(totals?.posted ?? 0),
    cashPaisa: Number(totals?.cash ?? 0),
    bankPaisa: Number(totals?.bank ?? 0),
    byCategory: byCategory.map((c) => ({
      id: c.id,
      name: c.name,
      nameBn: c.nameBn,
      amountPaisa: Number(c.amount ?? 0),
    })),
    items: rows.map(expenseView),
  };
};
