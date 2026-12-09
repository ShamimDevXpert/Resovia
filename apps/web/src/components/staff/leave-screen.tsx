"use client";
import type { LeaveStatus } from "@resovia/core/staff";
import {
  Button,
  Card,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  type StatusTone,
} from "@resovia/ui";
import { CalendarDaysIcon, PlusIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { businessDay } from "../cashbox/format";
import { Field, FormDialog, text } from "../rooms-rates/form";
import { PersonCell, TextArea, useStaffSend } from "./shared";
import type { LeaveOverview, StaffAbilities } from "./types";

const TONE: Record<LeaveStatus, StatusTone> = {
  pending: "accent",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};

export function LeaveScreen({
  propertyId,
  data,
  status,
  people,
  abilities,
}: {
  propertyId: string;
  data: LeaveOverview;
  status: LeaveStatus | "all";
  people: { id: string; name: string; employeeCode: string }[];
  abilities: StaffAbilities;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { send, pending } = useStaffSend(propertyId);
  const [adding, setAdding] = React.useState(false);
  const typeName = (tp: { name: string; nameBn: string | null }) =>
    locale === "bn" && tp.nameBn ? tp.nameBn : tp.name;
  const day = (d: string) => businessDay(d, locale);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        {(["pending", "approved", "rejected", "cancelled", "all"] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? "secondary" : "ghost"}
            onClick={() => router.replace(s === "all" ? pathname : `${pathname}?status=${s}`)}
          >
            {t(`staff.leave.${s}`)}
            {s !== "all" && data.counts[s] > 0 && ` (${data.counts[s]})`}
          </Button>
        ))}
        {abilities.canWrite && (
          <Button variant="outline" className="ms-auto" onClick={() => setAdding(true)}>
            <PlusIcon /> {t("staff.leave.new")}
          </Button>
        )}
      </div>

      {data.requests.length === 0 ? (
        <EmptyState icon={<CalendarDaysIcon />} title={t("staff.leave.empty")} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="leave-table">
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("staff.leave.person")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.leave.type")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.leave.from")}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t("staff.leave.days")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.leave.reason")}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t("staff.att.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.requests.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">
                    <PersonCell
                      name={r.staff.name}
                      code={r.staff.employeeCode}
                      sub={r.staff.department}
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    {typeName(r.leaveType)}
                    {!r.leaveType.paid && (
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        ({t("staff.leave.unpaid")})
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {t("staff.leave.range", { from: day(r.startDate), to: day(r.endDate) })}
                  </td>
                  <td className="tabular px-4 py-2.5 text-right">{r.days}</td>
                  <td className="max-w-64 px-4 py-2.5">
                    {r.reason ?? "—"}
                    <div className="text-xs text-muted-foreground">
                      {t("staff.leave.by", { name: r.requestedBy.name })}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {r.status === "pending" && abilities.canApprove ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() =>
                              void send("POST", `/leave/${r.id}/decide`, {
                                approve: false,
                                expectedVersion: r.version,
                              })
                            }
                          >
                            {t("staff.leave.reject")}
                          </Button>
                          <Button
                            size="sm"
                            disabled={pending}
                            onClick={() =>
                              void send("POST", `/leave/${r.id}/decide`, {
                                approve: true,
                                expectedVersion: r.version,
                              })
                            }
                          >
                            {t("staff.leave.approve")}
                          </Button>
                        </>
                      ) : (
                        <StatusChip tone={TONE[r.status]}>
                          {t(`staff.leave.${r.status}`)}
                        </StatusChip>
                      )}
                      {abilities.canWrite &&
                        (r.status === "pending" ||
                          (r.status === "approved" &&
                            abilities.canApprove &&
                            r.startDate > data.today)) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => void send("POST", `/leave/${r.id}/cancel`, {})}
                          >
                            {t("staff.leave.cancel")}
                          </Button>
                        )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card className="overflow-x-auto p-0">
        <h2 className="px-4 pt-4 font-semibold">
          {t("staff.leave.balances", { year: data.year })}
        </h2>
        <table className="mt-3 w-full text-sm" data-testid="leave-balances">
          <thead className="border-y bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">{t("staff.leave.person")}</th>
              {data.types
                .filter((tp) => tp.isActive)
                .map((tp) => (
                  <th key={tp.id} className="px-4 py-2.5 font-medium">
                    {typeName(tp)}
                  </th>
                ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.balances.map((b) => (
              <tr key={b.staff.id}>
                <td className="px-4 py-2">
                  <PersonCell name={b.staff.name} code={b.staff.employeeCode} />
                </td>
                {b.balances.map((x) => (
                  <td key={x.leaveTypeId} className="tabular px-4 py-2">
                    {x.remaining === null ? (
                      t("staff.leave.unlimited", { used: x.used })
                    ) : (
                      <>
                        <span className="font-medium">
                          {t("staff.leave.left", { n: x.remaining })}
                        </span>
                        <div className="text-xs text-muted-foreground">
                          {t("staff.leave.used", { used: x.used, total: x.entitled })}
                        </div>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {adding && (
        <FormDialog
          open
          onOpenChange={setAdding}
          title={t("staff.leave.new")}
          onSubmit={async (f) => {
            const res = await send(
              "POST",
              "/leave",
              {
                staffId: text(f, "staffId") ?? "",
                leaveTypeId: text(f, "leaveTypeId") ?? "",
                startDate: text(f, "startDate") ?? "",
                endDate: text(f, "endDate") ?? text(f, "startDate") ?? "",
                reason: text(f, "reason"),
              },
              { success: t("staff.leave.requested"), quiet: true },
            );
            return res.ok ? null : res.message;
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("staff.leave.person")} className="sm:col-span-2">
              <NativeSelect name="staffId" required>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.employeeCode})
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={t("staff.leave.type")} className="sm:col-span-2">
              <NativeSelect name="leaveTypeId" required>
                {data.types
                  .filter((tp) => tp.isActive)
                  .map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {typeName(tp)}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label={t("staff.leave.from")}>
              <Input type="date" name="startDate" required defaultValue={data.today} />
            </Field>
            <Field label={t("staff.leave.to")}>
              <Input type="date" name="endDate" required defaultValue={data.today} />
            </Field>
            <Field label={t("staff.leave.reason")} className="sm:col-span-2">
              <TextArea name="reason" maxLength={500} />
            </Field>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
