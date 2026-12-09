import type { PlanCode } from "@resovia/core";
import type { PlanPrice } from "@resovia/core/billing";

export type PlanJson = PlanPrice & { name: string; modules: string[] };

export type PricingData = {
  plans: PlanJson[];
  today: string;
  graceDays: number;
  termMonths: number[];
};

export type InvoiceLine = { code: string; label: string; amountPaisa: number };

export type InvoiceJson = {
  id: string;
  number: string;
  kind: "subscription" | "renewal" | "proration" | "manual";
  status: "open" | "paid" | "void";
  planCode: PlanCode;
  termMonths: number;
  units: number;
  unitPricePaisa: number;
  periodStart: string | null;
  periodEnd: string | null;
  lines: InvoiceLine[];
  subtotalPaisa: number;
  vatBps: number;
  vatPaisa: number;
  totalPaisa: number;
  includesActivation: boolean;
  dueAt: string;
  issuedAt: string;
  paidAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
};

export type SubscriptionJson = {
  planCode: PlanCode;
  status: "trial" | "active" | "past_due" | "cancelled";
  termMonths: number;
  billedUnits: number;
  unitPricePaisa: number | null;
  recurringPaisa: number;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  activationPaid: boolean;
  pendingPlanCode: PlanCode | null;
  pendingUnits: number | null;
  pendingTermMonths: number | null;
  customFeatures: string[];
};

export type BillingState = "trial" | "active" | "grace" | "read_only" | "cancelled";

export type BillingOverview = {
  subscription: SubscriptionJson;
  plan: PlanJson;
  plans: PlanJson[];
  status: {
    state: BillingState;
    readOnly: boolean;
    dueSince: string | null;
    graceEndsAt: string | null;
    graceDays: number;
  };
  openInvoices: InvoiceJson[];
  invoices: InvoiceJson[];
  unitsInUse: number;
  currentUnitPricePaisa: number | null;
  today: string;
  gateway: "live" | "sandbox" | "mock" | "unconfigured";
};

export type ChangePreview = {
  kind: "first" | "upgrade" | "downgrade" | "same";
  effective: "now" | "renewal";
  quote: {
    billedUnits: number;
    termMonths: number;
    unitPricePaisa: number;
    subscriptionPaisa: number;
    activationPaisa: number;
    firstBillPaisa: number;
    renewalPaisa: number;
  };
  proration: {
    totalDays: number;
    remainingDays: number;
    creditPaisa: number;
    chargePaisa: number;
    netPaisa: number;
  } | null;
  dueNowPaisa: number;
  unitsInUse: number;
  termChangeAtRenewal: boolean;
};

export const STATE_TONE: Record<
  BillingState,
  "success" | "info" | "warning" | "danger" | "neutral"
> = {
  trial: "info",
  active: "success",
  grace: "warning",
  read_only: "danger",
  cancelled: "neutral",
};
