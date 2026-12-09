import type { PlanCode } from "@resovia/core";
import type { BillingState } from "../billing/types";

export type TenantRow = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  planCode: PlanCode | null;
  subscriptionStatus: string | null;
  state: BillingState;
  termMonths: number | null;
  billedUnits: number | null;
  recurringPaisa: number;
  mrrPaisa: number;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  pendingPlanCode: PlanCode | null;
  openBalancePaisa: number;
  dueSince: string | null;
  graceEndsAt: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  propertyCount: number;
  propertyTypes: string[];
};

export type Overview = {
  mrrPaisa: number;
  arrPaisa: number;
  atRiskPaisa: number;
  openBalancePaisa: number;
  tenants: number;
  counts: Record<BillingState, number>;
  byPlan: { planCode: PlanCode; tenants: number; mrrPaisa: number }[];
  collected: { month: string; collectedPaisa: number; invoices: number }[];
  signups: { month: string; tenants: number }[];
  attention: TenantRow[];
};

export type AuditRow = {
  id: number;
  actorUserId: string;
  actorName: string | null;
  action: string;
  tenantId: string | null;
  tenantName: string | null;
  reason: string | null;
  details: unknown;
  ip: string | null;
  createdAt: string;
};
