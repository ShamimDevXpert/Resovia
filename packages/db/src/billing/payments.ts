import { GATEWAY_MAX_PAISA, GATEWAY_MIN_PAISA } from "@resovia/core/billing";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Db, Tx } from "../client";
import { billingPayments } from "../schema/index";
import { BillingError } from "./errors";
import { applyPaidInvoice, getBillingInvoice } from "./subscription";

export type BillingGatewayName = "sslcommerz" | "mock" | "manual";
export type BillingMethod = "any" | "bkash" | "nagad" | "card" | "bank" | "other";
export type PaymentRow = typeof billingPayments.$inferSelect;

/** Our transaction id: unguessable, ASCII, under SSLCommerz's 30-character limit. */
export const newTranId = (prefix = "RSV") =>
  `${prefix}${randomBytes(12).toString("base64url").replace(/[-_]/g, "x")}`;

/** Record that a payment started for an open invoice. Returns what to send to the gateway. */
export async function startBillingPayment(
  tx: Tx,
  input: {
    tenantId: string;
    invoiceId: string;
    gateway: BillingGatewayName;
    method: BillingMethod;
    actorUserId: string | null;
    tranId?: string;
  },
) {
  const invoice = await getBillingInvoice(tx, input.invoiceId, { lock: true });
  if (invoice.status !== "open") {
    throw new BillingError("invoice_not_open", "This invoice is already settled.");
  }
  if (
    input.gateway !== "manual" &&
    (invoice.totalPaisa < GATEWAY_MIN_PAISA || invoice.totalPaisa > GATEWAY_MAX_PAISA)
  ) {
    throw new BillingError(
      "amount_out_of_range",
      "Online payment works for ৳10 to ৳5,00,000. Please contact us to pay this invoice.",
    );
  }
  const tranId = input.tranId ?? newTranId(input.gateway === "manual" ? "MAN" : "RSV");
  const [row] = await tx
    .insert(billingPayments)
    .values({
      tenantId: input.tenantId,
      invoiceId: invoice.id,
      tranId,
      gateway: input.gateway,
      method: input.method,
      status: "initiated",
      amountPaisa: invoice.totalPaisa,
      actorUserId: input.actorUserId,
    })
    .returning();
  return { payment: row!, invoice };
}

export type PaymentOutcome = {
  tranId: string;
  status: "succeeded" | "failed" | "cancelled";
  /** What the gateway says was paid (checked against what we asked for). */
  amountPaisa?: number;
  gatewayRef?: string | null;
  cardType?: string | null;
  raw?: unknown;
  note?: string | null;
  actorUserId?: string | null;
};

/**
 * Record a gateway outcome once (unique per transaction and status) and, on
 * success, mark the invoice paid and apply it. Replays return the same result.
 */
export async function recordBillingPaymentOutcome(
  tx: Tx,
  outcome: PaymentOutcome,
  now = new Date(),
) {
  const [started] = await tx
    .select()
    .from(billingPayments)
    .where(
      and(eq(billingPayments.tranId, outcome.tranId), eq(billingPayments.status, "initiated")),
    );
  if (!started) throw new BillingError("not_found", "Unknown payment.");
  if (
    outcome.status === "succeeded" &&
    outcome.amountPaisa !== undefined &&
    outcome.amountPaisa !== started.amountPaisa
  ) {
    throw new BillingError("amount_mismatch", "The amount paid does not match the invoice.", {
      expected: started.amountPaisa,
      got: outcome.amountPaisa,
    });
  }
  const invoice = await getBillingInvoice(tx, started.invoiceId, { lock: true });
  const inserted = await tx
    .insert(billingPayments)
    .values({
      tenantId: started.tenantId,
      invoiceId: started.invoiceId,
      tranId: started.tranId,
      gateway: started.gateway,
      method: started.method,
      status: outcome.status,
      amountPaisa: started.amountPaisa,
      gatewayRef: outcome.gatewayRef ?? null,
      cardType: outcome.cardType ?? null,
      raw: outcome.raw ?? null,
      note: outcome.note ?? null,
      actorUserId: outcome.actorUserId ?? null,
    })
    .onConflictDoNothing()
    .returning();
  const replay = inserted.length === 0;
  let applied = false;
  if (!replay && outcome.status === "succeeded" && invoice.status === "open") {
    await applyPaidInvoice(tx, invoice, now);
    applied = true;
  }
  return {
    replay,
    applied,
    invoice: await getBillingInvoice(tx, invoice.id),
    /** Paid against an invoice that was voided meanwhile: needs a refund or a manual credit. */
    needsAttention: !replay && outcome.status === "succeeded" && invoice.status === "void",
  };
}

export async function listInvoicePayments(tx: Tx, invoiceId: string) {
  return tx
    .select()
    .from(billingPayments)
    .where(eq(billingPayments.invoiceId, invoiceId))
    .orderBy(asc(billingPayments.createdAt));
}

export async function latestPayments(tx: Tx, limit = 50) {
  return tx
    .select()
    .from(billingPayments)
    .where(sql`${billingPayments.status} <> 'initiated'`)
    .orderBy(desc(billingPayments.createdAt))
    .limit(limit);
}

/** A bank transfer or other payment taken by the Resovia team. */
export async function markInvoicePaidManually(
  tx: Tx,
  input: {
    tenantId: string;
    invoiceId: string;
    method: "bank" | "other";
    reference: string;
    actorUserId: string;
  },
  now = new Date(),
) {
  const { payment } = await startBillingPayment(tx, {
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    gateway: "manual",
    method: input.method,
    actorUserId: input.actorUserId,
  });
  return recordBillingPaymentOutcome(
    tx,
    {
      tranId: payment.tranId,
      status: "succeeded",
      gatewayRef: input.reference,
      note: input.reference,
      actorUserId: input.actorUserId,
    },
    now,
  );
}

/** Which tenant a gateway transaction belongs to (callbacks arrive without a session). */
export async function billingPaymentTenant(tx: Tx | Db, tranId: string): Promise<string | null> {
  const r = await tx.execute<{ tenant_id: string | null }>(
    sql`select app.billing_payment_tenant(${tranId}) as tenant_id`,
  );
  return r.rows[0]?.tenant_id ?? null;
}
