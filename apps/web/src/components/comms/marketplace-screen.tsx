"use client";
import { Banner, Button, Card, Checkbox, formatTaka, Input, StatusChip } from "@resovia/ui";
import { ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useT } from "@/i18n/client";
import { Field } from "../rooms-rates/form";
import { useFormat, useSend } from "./shared";

export type MarketplaceAdmin = {
  settings: { isListed: boolean; area: string | null; depositBps: number; allowPartial: boolean };
  listedAt: string | null;
  city: string | null;
  slug: string | null;
  websiteLive: boolean;
  commissionBps: number;
  planCode: string;
  gateway: "live" | "sandbox" | "mock" | "unconfigured";
  canBook: boolean;
};

export type CommissionMonth = {
  month: string;
  items: {
    id: string;
    kind: "accrual" | "reversal";
    bookingId: string;
    code: string;
    rateBps: number;
    basePaisa: number;
    amountPaisa: number;
    createdAt: string;
  }[];
  totals: { base: number; commission: number; marketplaceBookings: number; otherBookings: number };
};

const pct = (bps: number) => `${(bps / 100).toLocaleString("en", { maximumFractionDigits: 2 })}%`;

/** Website Management → Marketplace: list the property and choose full or partial payment. */
export function MarketplaceScreen({
  admin,
  commissions,
  propertyId,
  canWrite,
}: {
  admin: MarketplaceAdmin;
  commissions: CommissionMonth;
  propertyId: string;
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const { send, pending } = useSend(propertyId);
  const [s, setS] = React.useState(admin.settings);
  const dirty = JSON.stringify(s) !== JSON.stringify(admin.settings);
  const taka = (p: number) => formatTaka(p, { bangla: f.locale === "bn" });

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">{t("website.mkt.title")}</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">{t("website.mkt.intro")}</p>
          </div>
          <StatusChip tone={admin.settings.isListed ? "success" : "neutral"}>
            {admin.settings.isListed ? t("website.mkt.listed") : t("website.mkt.notListed")}
          </StatusChip>
        </div>
        {!admin.websiteLive ? <Banner tone="highlight">{t("website.mkt.needsSite")}</Banner> : null}
        {!admin.city ? <Banner tone="highlight">{t("website.mkt.needsCity")}</Banner> : null}
        {!admin.canBook ? <Banner tone="highlight">{t("website.mkt.noBookings")}</Banner> : null}
        <label className="flex items-center gap-3 text-sm">
          <Checkbox
            checked={s.isListed}
            disabled={!canWrite}
            onCheckedChange={(v) => setS({ ...s, isListed: v === true })}
            aria-label={t("website.mkt.listToggle")}
            data-testid="mkt-listed"
          />
          {t("website.mkt.listToggle")}
        </label>
        {admin.slug && admin.settings.isListed ? (
          <Link
            href={`/stays/${admin.slug}`}
            target="_blank"
            className="inline-flex w-fit items-center gap-1 text-sm text-primary hover:underline"
          >
            {t("website.mkt.address")}: /stays/{admin.slug}
            <ExternalLinkIcon className="size-3.5" aria-hidden />
          </Link>
        ) : null}
        <Field label={t("website.mkt.area")} hint={t("website.mkt.areaHint")}>
          <Input
            value={s.area ?? ""}
            maxLength={80}
            disabled={!canWrite}
            onChange={(e) => setS({ ...s, area: e.target.value || null })}
            className="max-w-sm"
          />
        </Field>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-semibold">{t("website.mkt.payment")}</h2>
        <label className="flex items-center gap-3 text-sm">
          <Checkbox
            checked={s.allowPartial}
            disabled={!canWrite}
            onCheckedChange={(v) => setS({ ...s, allowPartial: v === true })}
            aria-label={t("website.mkt.allowPartial")}
          />
          {t("website.mkt.allowPartial")}
        </label>
        {s.allowPartial ? (
          <Field label={t("website.mkt.deposit")} hint={t("website.mkt.depositHint")}>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={10}
                max={90}
                step={5}
                value={s.depositBps / 100}
                disabled={!canWrite}
                onChange={(e) =>
                  setS({
                    ...s,
                    depositBps: Math.round(
                      Math.min(90, Math.max(10, Number(e.target.value) || 10)) * 100,
                    ),
                  })
                }
                className="w-24"
                aria-label={t("website.mkt.deposit")}
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
          </Field>
        ) : (
          <p className="text-sm text-muted-foreground">{t("website.mkt.fullOnly")}</p>
        )}
        <p className="text-sm text-muted-foreground">{t("website.mkt.hold")}</p>
        <p className="text-sm text-muted-foreground">
          {t("website.mkt.commission", { rate: pct(admin.commissionBps), plan: admin.planCode })}
        </p>
        {admin.gateway === "mock" ? (
          <p className="text-sm text-warning">{t("website.mkt.gatewayMock")}</p>
        ) : null}
        {canWrite ? (
          <div>
            <Button
              disabled={pending || !dirty}
              data-testid="mkt-save"
              onClick={() => send("PUT", "/marketplace", s, { success: t("website.mkt.saved") })}
            >
              {t("forms.save")}
            </Button>
          </div>
        ) : null}
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">{t("website.mkt.commissionTitle")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("website.mkt.totals", {
              count: commissions.totals.marketplaceBookings,
              other: commissions.totals.otherBookings,
            })}
          </p>
        </div>
        {commissions.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("website.mkt.noCommission")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">{t("website.mkt.booking")}</th>
                <th className="py-1 font-medium" />
                <th className="py-1 text-right font-medium">{t("website.mkt.base")}</th>
                <th className="py-1 text-right font-medium">{t("website.mkt.rate")}</th>
                <th className="py-1 text-right font-medium">{t("website.mkt.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {commissions.items.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="py-1.5">
                    <Link href={`/bookings?booking=${c.bookingId}`} className="hover:underline">
                      {c.code}
                    </Link>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {f.dateTime(c.createdAt)}
                    </span>
                  </td>
                  <td className="py-1.5 text-muted-foreground">{t(`website.mkt.${c.kind}`)}</td>
                  <td className="py-1.5 text-right tabular-nums">{taka(c.basePaisa)}</td>
                  <td className="py-1.5 text-right tabular-nums">{pct(c.rateBps)}</td>
                  <td className="py-1.5 text-right tabular-nums">{taka(c.amountPaisa)}</td>
                </tr>
              ))}
              <tr className="border-t font-semibold">
                <td className="py-1.5" colSpan={2} />
                <td className="py-1.5 text-right tabular-nums">{taka(commissions.totals.base)}</td>
                <td />
                <td className="py-1.5 text-right tabular-nums">
                  {taka(commissions.totals.commission)}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
