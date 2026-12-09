import "server-only";
import { findModule } from "@resovia/core";
import { PageHeader } from "@resovia/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { getMe } from "@/lib/session";
import type { BillingOverview } from "./types";

/** Billing pages: header with tabs and the overview, for members with billing:read. */
export async function billingContext(tab: "plan" | "invoices") {
  const mod = findModule("billing")!;
  const me = await getMe();
  if (!me?.current) notFound();
  const { locale } = await getT();
  const perms = me.current.permissions;
  const can = (p: string) => perms.includes("*") || perms.includes(p);
  if (!can("billing:read")) notFound();
  const { status, data } = await apiFetch<BillingOverview>("/billing");
  if (status === 403 || status === 404) notFound();
  if (status !== 200) throw new Error(`GET /billing failed with ${status}`);
  const header = (
    <PageHeader
      title={mod.label[locale]}
      subtitle={me.current.tenantName}
      linkComponent={Link}
      tabs={mod.tabs.map((x) => ({
        href: `${mod.href}/${x.slug}`,
        label: x.label[locale],
        active: x.slug === tab,
      }))}
    />
  );
  return {
    header,
    data,
    locale,
    canManage: can("billing:manage") && !me.current.impersonation,
  };
}
