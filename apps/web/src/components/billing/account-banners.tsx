"use client";
import { Banner, Button } from "@resovia/ui";
import { AlertTriangleIcon, LockIcon, ShieldAlertIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { day } from "./format";

/** Shown above every app page: support view, overdue bill, read-only account. */
export function AccountBanners({
  tenantId,
  tenantName,
  billing,
  impersonation,
}: {
  tenantId: string;
  tenantName: string;
  billing: {
    state: string;
    dueSince: string | null;
    graceEndsAt: string | null;
  };
  impersonation: { reason: string; expiresAt: string } | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [ending, setEnding] = React.useState(false);
  const end = async () => {
    setEnding(true);
    await fetch("/api/v1/admin/impersonation/end", { method: "POST" });
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload so server components re-read the support cookie
    window.location.assign(`/admin/tenants/${tenantId}`);
  };
  return (
    <>
      {impersonation && (
        <Banner
          tone="danger"
          icon={<ShieldAlertIcon />}
          className="rounded-none border-x-0 border-t-0"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={end}
              disabled={ending}
              data-testid="end-impersonation"
            >
              {t("admin.endImpersonation")}
            </Button>
          }
        >
          {t("admin.impersonating", { tenant: tenantName, reason: impersonation.reason })}
        </Banner>
      )}
      {(billing.state === "grace" || billing.state === "read_only") && (
        <Banner
          tone={billing.state === "grace" ? "highlight" : "danger"}
          icon={billing.state === "grace" ? <AlertTriangleIcon /> : <LockIcon />}
          className="rounded-none border-x-0 border-t-0"
          title={t(`billing.banner.title.${billing.state}` as "billing.banner.title.grace")}
          action={
            <Button asChild size="sm" variant={billing.state === "grace" ? "outline" : "default"}>
              <Link href="/billing/plan">{t("billing.banner.payNow")}</Link>
            </Button>
          }
        >
          <span data-testid="billing-banner">
            {billing.state === "grace"
              ? t("billing.banner.grace", {
                  due: billing.dueSince ? day(billing.dueSince, locale) : "",
                  until: billing.graceEndsAt ? day(billing.graceEndsAt, locale) : "",
                })
              : t("billing.banner.read_only", {
                  since: billing.graceEndsAt ? day(billing.graceEndsAt, locale) : "",
                })}
          </span>
        </Banner>
      )}
    </>
  );
}
