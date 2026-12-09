import { randomUUID } from "node:crypto";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  PAID_FROM,
  RECEIPT_CONTENT_TYPES,
  RECEIPT_MAX_BYTES,
  receiptKeyPrefix,
} from "@resovia/core/expenses";
import {
  attachExpenseReceipt,
  createExpense,
  createExpenseCategory,
  getExpense,
  getExpenseReceipt,
  listExpenseCategories,
  listExpenses,
  listPurchaseOrders,
  listSuppliers,
  propertyDay,
  schema,
  updateExpenseCategory,
  voidExpense,
} from "@resovia/db";
import { and, eq } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import {
  actorOf,
  body,
  IsoDate,
  ok,
  Page,
  Paisa,
  pathParam,
  PropertyParams,
  runOps,
  Version,
  View,
} from "../lib/ops";
import { getObjectStorage, UPLOAD_URL_TTL_SECONDS, VIEW_URL_TTL_SECONDS } from "../lib/r2";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

const ExpenseParams = PropertyParams.extend({ expenseId: pathParam("expenseId") });
const CategoryParams = PropertyParams.extend({ categoryId: pathParam("categoryId") });
const text = (max: number) => z.string().trim().max(max);
const Receipt = z.object({
  key: z.string().min(10).max(300),
  contentType: z.enum(RECEIPT_CONTENT_TYPES),
});

export const expensesRoutes = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId";
for (const path of [
  `${P}/expenses`,
  `${P}/expense-form`,
  `${P}/expense-receipts/upload-url`,
  `${P}/expenses/:expenseId`,
  `${P}/expenses/:expenseId/void`,
  `${P}/expenses/:expenseId/receipt`,
  `${P}/expense-categories`,
  `${P}/expense-categories/:categoryId`,
])
  expensesRoutes.use(
    path,
    ...moduleGuard({ read: "expenses:read", write: "expenses:write", feature: "expenses" }),
  );

const tags = ["Expenses"];

expensesRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/expenses",
    tags,
    summary: "Expenses in a date range (this month by default) with totals by category",
    request: {
      params: PropertyParams,
      query: z.object({
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        categoryId: z.uuid().optional(),
        paidFrom: z.enum(PAID_FROM).optional(),
        status: z.enum(["posted", "void", "all"]).optional(),
        q: z.string().trim().max(100).optional(),
        page: Page,
      }),
    },
    responses: { 200: ok(View("ExpenseList")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(
      await runOps(() => c.var.tx((tx) => listExpenses(tx, actorOf(c), propertyId, q))),
      200,
    );
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/expense-form",
    tags,
    summary:
      "What the expense form offers: categories, suppliers, open drawers and orders with money owed",
    request: { params: PropertyParams },
    responses: { 200: ok(View("ExpenseFormOptions")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const data = await runOps(() =>
      c.var.tx(async (tx) => {
        // One connection per transaction: read one after another.
        const categories = await listExpenseCategories(tx, actorOf(c), propertyId);
        const suppliers = await listSuppliers(tx, propertyId);
        const orders = await listPurchaseOrders(tx, propertyId);
        const day = await propertyDay(tx, propertyId);
        const drawers = await tx
          .select({
            id: schema.cashboxes.id,
            name: schema.cashboxes.name,
            kind: schema.cashboxes.kind,
          })
          .from(schema.cashboxes)
          .innerJoin(
            schema.cashboxSessions,
            and(
              eq(schema.cashboxSessions.cashboxId, schema.cashboxes.id),
              eq(schema.cashboxSessions.status, "open"),
            ),
          )
          .where(eq(schema.cashboxes.propertyId, propertyId));
        return {
          today: day.today,
          categories: categories.filter((x) => x.isActive),
          suppliers: suppliers.filter((s) => s.isActive),
          openDrawers: drawers.sort((a, b) =>
            a.kind === "front_desk" ? -1 : b.kind === "front_desk" ? 1 : 0,
          ),
          purchaseOrders: orders
            .filter((o) => ["ordered", "partially_received", "received"].includes(o.status))
            .map((o) => ({
              ...o,
              owedPaisa: Math.max(0, Math.max(o.totalPaisa, o.receivedValuePaisa) - o.paidPaisa),
            }))
            .filter((o) => o.owedPaisa > 0),
        };
      }),
    );
    return c.json(data, 200);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/expenses",
    tags,
    summary:
      "Record an expense: cash out of today's open drawer, or paid from the bank. With a purchase order it pays the supplier.",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            expenseDate: IsoDate.optional(),
            categoryId: z.uuid().optional(),
            supplierId: z.uuid().nullish(),
            description: text(200).min(1),
            amountPaisa: Paisa.min(1).max(10_000_000_000),
            paidFrom: z.enum(PAID_FROM),
            cashboxId: z.uuid().optional(),
            reference: text(100).nullish(),
            purchaseOrderId: z.uuid().nullish(),
            receipt: Receipt.nullish(),
          })
          .openapi("NewExpense"),
      ),
    },
    responses: { 201: ok(View("Expense"), "Recorded"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const e = await runOps(() =>
      c.var.tx((tx) => createExpense(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", { action: "expense.create", entity: "expense", entityId: e.id, after: input });
    return c.json(e, 201);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/expense-receipts/upload-url",
    tags,
    summary: "Presigned upload URL for a receipt photo or PDF (private bucket, 5 minutes)",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            contentType: z.enum(RECEIPT_CONTENT_TYPES),
            sizeBytes: z.number().int().min(1).max(RECEIPT_MAX_BYTES),
          })
          .openapi("ReceiptUploadRequest"),
      ),
    },
    responses: {
      200: ok(z.object({ key: z.string(), uploadUrl: z.string(), expiresIn: z.number() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { contentType } = c.req.valid("json");
    const key = `${receiptKeyPrefix(c.var.tenant.tenantId, propertyId)}${randomUUID()}`;
    const uploadUrl = await getObjectStorage().presignPut(key, contentType, UPLOAD_URL_TTL_SECONDS);
    c.set("audit", { action: "expense.receipt_upload_url", entity: "expense", entityId: null });
    return c.json({ key, uploadUrl, expiresIn: UPLOAD_URL_TTL_SECONDS }, 200);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/expenses/{expenseId}",
    tags,
    summary: "One expense",
    request: { params: ExpenseParams },
    responses: { 200: ok(View("Expense")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, expenseId } = c.req.valid("param");
    return c.json(await runOps(() => c.var.tx((tx) => getExpense(tx, propertyId, expenseId))), 200);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/expenses/{expenseId}/void",
    tags,
    summary: "Void an expense; cash goes back into its drawer while that day is open",
    request: {
      params: ExpenseParams,
      ...body(
        z.object({ reason: text(300).min(3), expectedVersion: Version }).openapi("VoidExpense"),
      ),
    },
    responses: { 200: ok(View("Expense")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, expenseId } = c.req.valid("param");
    const input = c.req.valid("json");
    const e = await runOps(() =>
      c.var.tx((tx) => voidExpense(tx, actorOf(c), { ...input, propertyId, expenseId })),
    );
    c.set("audit", {
      action: "expense.void",
      entity: "expense",
      entityId: expenseId,
      after: input,
    });
    return c.json(e, 200);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/expenses/{expenseId}/receipt",
    tags,
    summary: "Attach (or replace) the receipt after upload",
    request: { params: ExpenseParams, ...body(Receipt.openapi("AttachReceipt")) },
    responses: { 200: ok(View("Expense")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, expenseId } = c.req.valid("param");
    const receipt = c.req.valid("json");
    const head = await getObjectStorage().head(receipt.key);
    if (!head) throw new ApiError(422, "upload_missing", "The upload has not arrived. Try again.");
    if (head.size > RECEIPT_MAX_BYTES)
      throw new ApiError(422, "too_large", "Receipts are at most 10 MB.");
    const e = await runOps(() =>
      c.var.tx((tx) => attachExpenseReceipt(tx, actorOf(c), { propertyId, expenseId, receipt })),
    );
    c.set("audit", { action: "expense.receipt", entity: "expense", entityId: expenseId });
    return c.json(e, 200);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/expenses/{expenseId}/receipt",
    tags,
    summary: "A 5-minute link to view the receipt",
    request: { params: ExpenseParams },
    responses: {
      200: ok(z.object({ url: z.string(), contentType: z.string(), expiresIn: z.number() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, expenseId } = c.req.valid("param");
    const r = await runOps(() => c.var.tx((tx) => getExpenseReceipt(tx, propertyId, expenseId)));
    const url = await getObjectStorage().presignGet(r.key, VIEW_URL_TTL_SECONDS);
    return c.json({ url, contentType: r.contentType, expiresIn: VIEW_URL_TTL_SECONDS }, 200);
  },
);

/* ---------- categories ---------- */

expensesRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/expense-categories",
    tags,
    summary: "Expense categories (defaults are added on first look) with this month's total",
    request: { params: PropertyParams },
    responses: { 200: ok(View("ExpenseCategories")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(
      await runOps(() => c.var.tx((tx) => listExpenseCategories(tx, actorOf(c), propertyId))),
      200,
    );
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/expense-categories",
    tags,
    summary: "Add a category",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({ name: text(60).min(1), nameBn: text(60).nullish() })
          .openapi("NewExpenseCategory"),
      ),
    },
    responses: { 201: ok(z.object({ id: z.uuid() }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await runOps(() =>
      c.var.tx((tx) => createExpenseCategory(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "expense.category_create",
      entity: "expense_category",
      entityId: res.id,
      after: input,
    });
    return c.json(res, 201);
  },
);

expensesRoutes.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/expense-categories/{categoryId}",
    tags,
    summary: "Rename or archive a category",
    request: {
      params: CategoryParams,
      ...body(
        z
          .object({
            name: text(60).min(1).optional(),
            nameBn: text(60).nullish(),
            isActive: z.boolean().optional(),
          })
          .openapi("ExpenseCategoryUpdate"),
      ),
    },
    responses: { 200: ok(z.object({ id: z.uuid() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, categoryId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await runOps(() =>
      c.var.tx((tx) => updateExpenseCategory(tx, { ...input, propertyId, categoryId })),
    );
    c.set("audit", {
      action: "expense.category_update",
      entity: "expense_category",
      entityId: categoryId,
      after: input,
    });
    return c.json(res, 200);
  },
);
