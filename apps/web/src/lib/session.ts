import "server-only";
import type { Feature, PlanCode, PropertyType, RoleKey } from "@resovia/core";
import { cookies } from "next/headers";
import { cache } from "react";
import { apiFetch } from "./api-server";

export const PROPERTY_COOKIE = "resovia_property";

export type MeProperty = {
  id: string;
  type: PropertyType;
  name: string;
  timezone: string;
  currency: string;
  vatBps: number;
  serviceChargeBps: number;
  roomCount: number;
  onboardingStep: string;
  onboardingCompletedAt: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
};

export type Me = {
  user: {
    id: string;
    name: string;
    email: string;
    phoneNumber: string | null;
    isPlatformAdmin: boolean;
    locale: string;
  };
  memberships: { tenantId: string; tenantName: string; role: string }[];
  current: {
    tenantId: string;
    tenantName: string;
    role: RoleKey;
    permissions: string[];
    subscription: { planCode: PlanCode; status: string; customFeatures: string[] };
    features: Feature[];
    properties: MeProperty[];
    billing: {
      state: "trial" | "active" | "grace" | "read_only" | "cancelled";
      readOnly: boolean;
      dueSince: string | null;
      graceEndsAt: string | null;
      trialEndsAt: string | null;
    };
    /** A platform admin's read-only support view of this business. */
    impersonation: { reason: string; expiresAt: string } | null;
  } | null;
};

/** The signed-in user and current tenant, or null when signed out. Cached per request. */
export const getMe = cache(async (): Promise<Me | null> => {
  const { status, data } = await apiFetch<Me>("/me");
  return status === 200 ? data : null;
});

export async function currentProperty(me: Me): Promise<MeProperty | null> {
  const props = me.current?.properties ?? [];
  const chosen = (await cookies()).get(PROPERTY_COOKIE)?.value;
  return props.find((p) => p.id === chosen) ?? props[0] ?? null;
}
