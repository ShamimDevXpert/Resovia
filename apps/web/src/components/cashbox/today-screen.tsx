"use client";
import { barPercent, type CashDirection, type CategoryTotal } from "@resovia/core/cashbox";
import { Banner, Button, Card, EmptyState, cn } from "@resovia/ui";
import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  LockIcon,
  UtensilsCrossedIcon,
  WalletIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "../rooms-rates/client-api";
import { useToast } from "../bookings/toast";
import {
  CloseDialog,
  errorText,
  HandoverDialog,
  MovementDialog,
  OpenDialog,
  ReverseDialog,
} from "./dialogs";
import { businessDay, categoryLabel, clock, signedTaka, taka } from "./format";
import { MovementsTable } from "./movements-table";
import type { Approver, CashboxToday, CashEntry } from "./types";

type Dialog = "open" | "in" | "out" | "handover" | "close" | null;

export function TodayScreen({
  propertyId,
  timeZone,
  data,
  approvers,
  canWrite,
  canClose,
}: {
  propertyId: string;
  timeZone: string;
  data: CashboxToday;
  approvers: Approver[];
  canWrite: boolean;
  canClose: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const base = `/properties/${propertyId}`;
  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [reversing, setReversing] = React.useState<CashEntry | null>(null);
  const [settingUp, startSetup] = React.useTransition();
  const box = data.cashbox;
  const session = box?.session ?? null;
  const totals = data.totals;
  const done = React.useCallback(() => router.refresh(), [router]);
  const openSessionIds = React.useMemo(
    () => new Set(data.cashboxes.flatMap((b) => (b.session ? [b.session.id] : []))),
    [data.cashboxes],
  );

  if (!box) {
    return (
      <EmptyState
        icon={<WalletIcon />}
        title={t("cashbox.setupTitle")}
        description={t("cashbox.setupDescription")}
        action={
          canWrite ? (
            <Button
              disabled={settingUp}
              onClick={() =>
                startSetup(async () => {
                  const res = await apiSend("POST", `${base}/cashbox/setup`);
                  if (!res.ok) toast({ tone: "danger", text: errorText(t, res) });
                  router.refresh();
                })
              }
            >
              {t("cashbox.setup")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  const restaurants = data.cashboxes.filter((b) => b.kind === "restaurant" && b.isActive);
  const others = data.cashboxes.filter((b) => b.id !== box.id && b.kind === "front_desk");
  const drawerTitle = box.kind === "front_desk" ? t("cashbox.frontDesk") : box.name;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          <span className="font-medium text-foreground">{drawerTitle}</span>
          {" · "}
          {t("cashbox.businessDate", { date: businessDay(data.businessDate, locale) })}
        </span>
        {box.kind === "restaurant" && others.length > 0 && (
          <Link href="/cashbox/today" className="text-primary hover:underline">
            {t("cashbox.backToFrontDesk")}
          </Link>
        )}
      </div>

      {session ? (
        <Banner
          tone="success"
          icon={<span className="size-2 rounded-full bg-success" />}
          title={t("cashbox.openSince")}
          action={
            canWrite ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setDialog("in")}>
                  <ArrowDownLeftIcon className="text-success" /> {t("cashbox.cashIn")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setDialog("out")}>
                  <ArrowUpRightIcon className="text-danger" /> {t("cashbox.cashOut")}
                </Button>
                {box.kind === "restaurant" && (
                  <Button variant="outline" size="sm" onClick={() => setDialog("handover")}>
                    <ArrowLeftRightIcon /> {t("cashbox.handover")}
                  </Button>
                )}
                {canClose && (
                  <Button size="sm" onClick={() => setDialog("close")}>
                    <LockIcon /> {t("cashbox.closeDay")}
                  </Button>
                )}
              </div>
            ) : undefined
          }
        >
          {t("cashbox.openedBanner", {
            time: clock(session.openedAt, timeZone, locale),
            name: session.openedBy.name,
            float: taka(session.floatPaisa, locale),
          })}
        </Banner>
      ) : (
        <Banner
          tone="highlight"
          icon={<LockIcon />}
          action={
            canWrite ? (
              <Button size="sm" onClick={() => setDialog("open")}>
                {t("cashbox.open")}
              </Button>
            ) : undefined
          }
        >
          {t("cashbox.closedBanner")}
        </Banner>
      )}

      {totals && (
        <Card className="flex flex-col gap-4 p-5">
          <div>
            <div className="text-sm text-muted-foreground">{t("cashbox.expected")}</div>
            <div
              className="tabular mt-1 text-4xl font-semibold tracking-tight"
              data-testid="expected"
            >
              {taka(totals.expectedPaisa, locale)}
            </div>
          </div>
          <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr]">
            <Figure label={t("cashbox.float")} value={taka(totals.floatPaisa, locale)} />
            <span className="hidden text-center text-muted-foreground sm:block">+</span>
            <Figure
              label={t("cashbox.inToday")}
              value={taka(totals.cashInPaisa, locale)}
              tone="text-success"
            />
            <span className="hidden text-center text-muted-foreground sm:block">−</span>
            <Figure
              label={t("cashbox.outToday")}
              value={taka(totals.cashOutPaisa, locale)}
              tone="text-danger"
            />
          </div>
        </Card>
      )}

      {totals && (
        <div className="grid gap-4 md:grid-cols-2">
          <Bars title={t("cashbox.cameFrom")} rows={totals.cameFrom} direction="in" />
          <Bars title={t("cashbox.went")} rows={totals.went} direction="out" />
        </div>
      )}

      {(restaurants.length > 0 || box.kind === "restaurant") && (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold">
                {box.kind === "front_desk" ? t("cashbox.restaurants") : t("cashbox.otherDrawers")}
              </h2>
              <p className="text-sm text-muted-foreground">{t("cashbox.restaurantsHint")}</p>
            </div>
            <div className="text-sm text-muted-foreground">
              {t("cashbox.onProperty")}{" "}
              <span className="tabular font-semibold text-foreground" data-testid="on-property">
                {taka(data.cashOnPropertyPaisa, locale)}
              </span>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {data.cashboxes
              .filter((b) => b.id !== box.id && b.isActive)
              .map((b) => (
                <Link
                  key={b.id}
                  href={b.kind === "front_desk" ? "/cashbox/today" : `/cashbox/today?box=${b.id}`}
                  className="flex items-center gap-3 rounded-xl border bg-card p-3 transition-colors hover:bg-muted"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent/20 text-accent-foreground dark:text-accent [&_svg]:size-4">
                    {b.kind === "restaurant" ? <UtensilsCrossedIcon /> : <WalletIcon />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {b.kind === "front_desk" ? t("cashbox.frontDesk") : b.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {b.session
                        ? t("cashbox.openSinceShort", {
                            time: clock(b.session.openedAt, timeZone, locale),
                          })
                        : t("cashbox.closedShort")}
                    </span>
                  </span>
                  <span className="tabular font-semibold">
                    {b.session ? taka(b.session.expectedPaisa, locale) : "—"}
                  </span>
                  <ChevronRightIcon className="size-4 text-muted-foreground" />
                </Link>
              ))}
          </div>
        </Card>
      )}

      {session && (
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold">{t("cashbox.todaysMovements")}</h2>
              <p className="text-sm text-muted-foreground">
                {t("cashbox.movementsHint", { n: data.movements.length })}
              </p>
            </div>
            <Link
              href={`/cashbox/movements?cashboxId=${box.id}`}
              className="text-sm font-medium text-primary hover:underline"
            >
              {t("cashbox.viewAll")}
            </Link>
          </div>
          <MovementsTable
            entries={data.movements}
            timeZone={timeZone}
            openSessionIds={openSessionIds}
            canWrite={canWrite}
            onReverse={setReversing}
            empty={t("cashbox.noMovements")}
          />
        </Card>
      )}

      <OpenDialog
        base={base}
        box={box}
        lastCountedPaisa={data.lastCountedPaisa}
        open={dialog === "open"}
        onOpenChange={(v) => setDialog(v ? "open" : null)}
        onDone={done}
      />
      {(["in", "out"] as const).map((direction) => (
        <MovementDialog
          key={direction}
          base={base}
          box={box}
          direction={direction}
          categories={data.categories[direction]}
          expectedPaisa={totals?.expectedPaisa ?? 0}
          open={dialog === direction}
          onOpenChange={(v) => setDialog(v ? direction : null)}
          onDone={done}
        />
      ))}
      <HandoverDialog
        base={base}
        box={box}
        expectedPaisa={totals?.expectedPaisa ?? 0}
        open={dialog === "handover"}
        onOpenChange={(v) => setDialog(v ? "handover" : null)}
        onDone={done}
      />
      <CloseDialog
        base={base}
        box={box}
        expectedPaisa={totals?.expectedPaisa ?? 0}
        varianceLimitPaisa={data.varianceLimitPaisa}
        approvers={approvers}
        open={dialog === "close"}
        onOpenChange={(v) => setDialog(v ? "close" : null)}
        onDone={(counted, variance) => {
          toast({
            tone: "success",
            text: t("cashbox.closed", {
              counted: taka(counted, locale),
              variance: variance === 0 ? t("cashbox.balanced") : signedTaka(variance, locale),
            }),
          });
          done();
        }}
      />
      <ReverseDialog
        base={base}
        entry={reversing}
        onOpenChange={(v) => !v && setReversing(null)}
        onDone={done}
      />
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-muted px-4 py-3">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className={cn("tabular mt-1 text-xl font-semibold", tone)}>{value}</div>
    </div>
  );
}

function Bars({
  title,
  rows,
  direction,
}: {
  title: string;
  rows: CategoryTotal[];
  direction: CashDirection;
}) {
  const t = useT();
  const locale = useLocale();
  const largest = rows[0]?.amountPaisa ?? 0;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("cashbox.nothingYet")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.category} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span>{categoryLabel(r.category, locale)}</span>
                <span className="tabular font-semibold">{taka(r.amountPaisa, locale)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full",
                    direction === "in" ? "bg-success" : "bg-danger",
                  )}
                  style={{ width: `${barPercent(r.amountPaisa, largest)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
