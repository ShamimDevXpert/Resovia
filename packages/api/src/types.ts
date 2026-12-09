import type { Feature, Permission, RoleKey, SubscriptionLike } from "@resovia/core";
import type { BillingState } from "@resovia/core/billing";
import type { Tx } from "@resovia/db";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  phoneNumber?: string | null;
  isPlatformAdmin?: boolean | null;
  locale?: string | null;
};

export type TenantState = {
  tenantId: string;
  userId: string;
  membershipId: string;
  role: RoleKey;
  permissions: readonly Permission[];
  /** Null = all properties in the tenant. */
  propertyIds: string[] | null;
  propertyId: string | null;
  subscription: SubscriptionLike;
  features: ReadonlySet<Feature>;
  /** Where the subscription stands; `readOnly` refuses writes outside Billing. */
  billing: {
    state: BillingState;
    readOnly: boolean;
    dueSince: Date | null;
    graceEndsAt: Date | null;
  };
  /** Set while a platform admin views this tenant as support (always read-only). */
  impersonation: {
    sessionId: string;
    adminUserId: string;
    reason: string;
    expiresAt: Date;
  } | null;
};

export type AuditMeta = {
  action?: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
};

export type AppEnv = {
  Variables: {
    requestId: string;
    user: AuthUser | null;
    sessionId: string | null;
    tenant: TenantState;
    /** Run a function inside withTenant for the current request's tenant. */
    tx: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
    audit: AuditMeta | undefined;
  };
};
