"use client";
import { ROLE_KEYS, ROLE_LABELS, type RoleKey } from "@resovia/core";
import { formatTaka } from "@resovia/core/money";
import { EMPLOYMENT_TYPES, SALARY_BASES } from "@resovia/core/staff";
import { Button, Card, Checkbox, EmptyState, Input, NativeSelect, StatusChip } from "@resovia/ui";
import { PencilIcon, PlusIcon, SearchIcon, UsersIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { businessDay } from "../cashbox/format";
import { all, Field, FormDialog, taka, text } from "../rooms-rates/form";
import { PersonCell, TextArea, useStaffSend } from "./shared";
import type { PeopleData, Person, StaffAbilities } from "./types";

const DAYS = [6, 0, 1, 2, 3, 4, 5];

export function PeopleScreen({
  propertyId,
  data,
  abilities,
  full,
}: {
  propertyId: string;
  data: PeopleData;
  abilities: StaffAbilities;
  full: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = React.useState("");
  const [editing, setEditing] = React.useState<Person | "new" | null>(null);
  const showInactive = params.get("status") === "all";
  const needle = q.trim().toLowerCase();
  const rows = data.people.filter(
    (p) =>
      !needle ||
      p.name.toLowerCase().includes(needle) ||
      p.employeeCode.toLowerCase().includes(needle) ||
      (p.department?.name.toLowerCase().includes(needle) ?? false) ||
      (p.designation?.toLowerCase().includes(needle) ?? false),
  );
  const shiftName = (id: string | null) => data.shifts.find((s) => s.id === id)?.name;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1 sm:max-w-md">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("staff.search")}
            aria-label={t("staff.search")}
            className="pl-9"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox
            checked={showInactive}
            onCheckedChange={(v) =>
              router.replace(v ? `${pathname}?status=all` : pathname, { scroll: false })
            }
          />
          {t("staff.people.showInactive")}
        </label>
        <span className="text-sm text-muted-foreground">
          {t("staff.people.count", { n: rows.length })}
        </span>
        {abilities.canWrite && (
          <Button variant="outline" className="ms-auto" onClick={() => setEditing("new")}>
            <PlusIcon /> {t("staff.people.add")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("staff.people.inviteHint")}</p>
      {rows.length === 0 ? (
        <EmptyState
          icon={<UsersIcon />}
          title={t("staff.people.empty")}
          description={t("staff.people.emptyHint")}
        />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="people-table">
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("staff.att.employee")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.people.department")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.people.role")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.people.phone")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.people.joined")}</th>
                {full && (
                  <th className="px-4 py-2.5 font-medium">{t("staff.people.defaultShift")}</th>
                )}
                {abilities.canPayroll && (
                  <th className="px-4 py-2.5 text-right font-medium">{t("staff.people.salary")}</th>
                )}
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((p) => (
                <tr key={p.id} className={p.status === "inactive" ? "opacity-60" : undefined}>
                  <td className="px-4 py-2.5">
                    <PersonCell name={p.name} code={p.employeeCode} sub={p.designation} />
                  </td>
                  <td className="px-4 py-2.5">{p.department?.name ?? "—"}</td>
                  <td className="px-4 py-2.5">
                    {p.role ? (
                      <StatusChip tone="primary" className="rounded-md">
                        {ROLE_LABELS[p.role][locale]}
                      </StatusChip>
                    ) : (
                      <span className="text-muted-foreground">{t("staff.people.noLogin")}</span>
                    )}
                    {p.status === "inactive" && (
                      <StatusChip tone="neutral" className="ms-1 rounded-md">
                        {t("staff.status.inactive")}
                      </StatusChip>
                    )}
                  </td>
                  <td className="tabular px-4 py-2.5">{p.phone ?? "—"}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {p.joinedOn ? businessDay(p.joinedOn, locale) : "—"}
                  </td>
                  {full && <td className="px-4 py-2.5">{shiftName(p.defaultShiftId) ?? "—"}</td>}
                  {abilities.canPayroll && (
                    <td className="tabular px-4 py-2.5 text-right">
                      {p.salary && p.salary.basePaisa > 0
                        ? `${formatTaka(p.salary.basePaisa, { bangla: locale === "bn" })} · ${t(`staff.basis.${p.salary.basis}`)}`
                        : "—"}
                    </td>
                  )}
                  <td className="px-4 py-2.5 text-right">
                    {abilities.canWrite && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("staff.people.edit", { name: p.name })}
                        onClick={() => setEditing(p)}
                      >
                        <PencilIcon />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {editing && (
        <PersonDialog
          propertyId={propertyId}
          person={editing === "new" ? null : editing}
          data={data}
          abilities={abilities}
          full={full}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PersonDialog({
  propertyId,
  person,
  data,
  abilities,
  full,
  onClose,
}: {
  propertyId: string;
  person: Person | null;
  data: PeopleData;
  abilities: StaffAbilities;
  full: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { send } = useStaffSend(propertyId);
  const [role, setRole] = React.useState<RoleKey | "">(person?.role ?? "");
  const canRole = abilities.canChangeRoles && person?.userId && person.userId !== abilities.userId;
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={person ? t("staff.people.edit", { name: person.name }) : t("staff.people.add")}
      onSubmit={async (f) => {
        const body: Record<string, unknown> = {
          name: text(f, "name") ?? "",
          phone: text(f, "phone"),
          departmentId: text(f, "departmentId"),
          designation: text(f, "designation"),
          employmentType: text(f, "employmentType") ?? "full_time",
          joinedOn: text(f, "joinedOn"),
          leftOn: text(f, "leftOn"),
          weeklyOff: all(f, "weeklyOff").map(Number),
          notes: text(f, "notes"),
        };
        if (person) body.status = text(f, "status") ?? "active";
        if (full) body.defaultShiftId = text(f, "defaultShiftId");
        if (abilities.canPayroll) {
          body.salary = {
            basis: text(f, "salaryBasis") ?? "monthly",
            basePaisa: taka(f, "salary") ?? 0,
          };
        }
        if (person) body.expectedVersion = person.version;
        const res = person
          ? await send("PATCH", `/people/${person.id}`, body, {
              success: t("staff.people.saved"),
              quiet: true,
            })
          : await send("POST", "/people", body, { success: t("staff.people.saved"), quiet: true });
        if (!res.ok) return res.message;
        if (person && canRole && role && role !== person.role) {
          const r = await send(
            "PUT",
            `/people/${person.id}/role`,
            { role },
            {
              success: t("staff.people.roleChanged"),
              quiet: true,
            },
          );
          if (!r.ok) return r.message;
        }
        return null;
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("staff.people.name")} className="sm:col-span-2">
          <Input
            name="name"
            required
            maxLength={120}
            defaultValue={person?.name ?? ""}
            readOnly={Boolean(person?.userId)}
          />
        </Field>
        <Field label={t("staff.people.phone")}>
          <Input name="phone" maxLength={30} defaultValue={person?.phone ?? ""} />
        </Field>
        <Field label={t("staff.people.designation")}>
          <Input name="designation" maxLength={80} defaultValue={person?.designation ?? ""} />
        </Field>
        <Field label={t("staff.people.department")}>
          <NativeSelect name="departmentId" defaultValue={person?.department?.id ?? ""}>
            <option value="">—</option>
            {data.departments
              .filter((d) => d.isActive || d.id === person?.department?.id)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {locale === "bn" && d.nameBn ? d.nameBn : d.name}
                </option>
              ))}
          </NativeSelect>
        </Field>
        <Field label={t("staff.people.employment")}>
          <NativeSelect name="employmentType" defaultValue={person?.employmentType ?? "full_time"}>
            {EMPLOYMENT_TYPES.map((e) => (
              <option key={e} value={e}>
                {t(`staff.employment.${e}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("staff.people.joined")}>
          <Input type="date" name="joinedOn" defaultValue={person?.joinedOn ?? ""} />
        </Field>
        <Field label={t("staff.people.left")}>
          <Input type="date" name="leftOn" defaultValue={person?.leftOn ?? ""} />
        </Field>
        {full && (
          <Field label={t("staff.people.defaultShift")}>
            <NativeSelect name="defaultShiftId" defaultValue={person?.defaultShiftId ?? ""}>
              <option value="">—</option>
              {data.shifts
                .filter((s) => s.isActive)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.startTime}–{s.endTime})
                  </option>
                ))}
            </NativeSelect>
          </Field>
        )}
        {person && (
          <Field label={t("staff.people.status")}>
            <NativeSelect name="status" defaultValue={person.status}>
              <option value="active">{t("staff.status.active")}</option>
              <option value="inactive">{t("staff.status.inactive")}</option>
            </NativeSelect>
          </Field>
        )}
        <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">{t("staff.people.weeklyOff")}</legend>
          <div className="flex flex-wrap gap-3">
            {DAYS.map((d) => (
              <label key={d} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  name="weeklyOff"
                  value={d}
                  defaultChecked={(person?.weeklyOff ?? [5]).includes(d)}
                  className="size-4 accent-[var(--primary)]"
                />
                {t(`staff.days.${d}` as MessageKey)}
              </label>
            ))}
          </div>
        </fieldset>
        {abilities.canPayroll && (
          <>
            <Field label={t("staff.people.salaryBasis")}>
              <NativeSelect name="salaryBasis" defaultValue={person?.salary?.basis ?? "monthly"}>
                {SALARY_BASES.map((b) => (
                  <option key={b} value={b}>
                    {t(`staff.basis.${b}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={t("staff.people.salary")}>
              <Input
                name="salary"
                inputMode="decimal"
                defaultValue={
                  person?.salary?.basePaisa ? String(person.salary.basePaisa / 100) : ""
                }
              />
            </Field>
          </>
        )}
        {canRole && (
          <Field label={t("staff.people.changeRole")} className="sm:col-span-2">
            <NativeSelect
              value={role}
              onChange={(e) => setRole(e.target.value as RoleKey)}
              data-testid="role-select"
            >
              {ROLE_KEYS.map((k) => (
                <option key={k} value={k}>
                  {ROLE_LABELS[k][locale]}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field label={t("staff.people.notes")} className="sm:col-span-2">
          <TextArea name="notes" maxLength={500} defaultValue={person?.notes ?? ""} />
        </Field>
      </div>
    </FormDialog>
  );
}
