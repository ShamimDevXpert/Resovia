"use client";
import { ROLE_LABELS } from "@resovia/core";
import { Button, Card, EmptyState, Input, StatusChip } from "@resovia/ui";
import { Building2Icon, PlusIcon, ShieldCheckIcon } from "lucide-react";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { Field, FormDialog, text } from "../rooms-rates/form";
import { PersonCell, useStaffSend } from "./shared";
import type { Department, RoleInfo, StaffAbilities } from "./types";

export function DepartmentsScreen({
  propertyId,
  departments,
  abilities,
}: {
  propertyId: string;
  departments: Department[];
  abilities: StaffAbilities;
}) {
  const t = useT();
  const { send, pending } = useStaffSend(propertyId);
  const [editing, setEditing] = React.useState<Department | "new" | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {abilities.canWrite && (
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setEditing("new")}>
            <PlusIcon /> {t("staff.dept.add")}
          </Button>
        </div>
      )}
      {departments.length === 0 ? (
        <EmptyState icon={<Building2Icon />} title={t("staff.dept.empty")} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="departments-table">
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("staff.dept.name")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.dept.nameBn")}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t("staff.dept.headcount")}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {departments.map((d) => (
                <tr key={d.id} className={d.isActive ? undefined : "opacity-60"}>
                  <td className="px-4 py-2.5 font-medium">
                    {d.name}
                    {!d.isActive && (
                      <StatusChip tone="neutral" className="ms-2 rounded-md">
                        {t("staff.status.inactive")}
                      </StatusChip>
                    )}
                  </td>
                  <td className="px-4 py-2.5">{d.nameBn ?? "—"}</td>
                  <td className="tabular px-4 py-2.5 text-right">{d.headcount}</td>
                  <td className="px-4 py-2.5 text-right">
                    {abilities.canWrite && (
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(d)}>
                          {t("staff.dept.rename")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            void send("PATCH", `/departments/${d.id}`, {
                              isActive: !d.isActive,
                              expectedVersion: d.version,
                            })
                          }
                        >
                          {d.isActive ? t("staff.dept.retire") : t("staff.dept.restore")}
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {editing && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setEditing(null)}
          title={editing === "new" ? t("staff.dept.add") : t("staff.dept.rename")}
          onSubmit={async (f) => {
            const body = { name: text(f, "name") ?? "", nameBn: text(f, "nameBn") };
            const res =
              editing === "new"
                ? await send("POST", "/departments", body, { quiet: true })
                : await send(
                    "PATCH",
                    `/departments/${editing.id}`,
                    { ...body, expectedVersion: editing.version },
                    { quiet: true },
                  );
            return res.ok ? null : res.message;
          }}
        >
          <Field label={t("staff.dept.name")}>
            <Input
              name="name"
              required
              maxLength={80}
              defaultValue={editing === "new" ? "" : editing.name}
            />
          </Field>
          <Field label={t("staff.dept.nameBn")}>
            <Input
              name="nameBn"
              maxLength={80}
              lang="bn"
              defaultValue={editing === "new" ? "" : (editing.nameBn ?? "")}
            />
          </Field>
        </FormDialog>
      )}
    </div>
  );
}

export function RolesScreen({ roles }: { roles: RoleInfo[] }) {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t("staff.roles.intro")}</p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="roles-grid">
        {roles.map((r) => (
          <Card key={r.key} className="flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-semibold">
                <ShieldCheckIcon className="size-4 text-primary" />
                {ROLE_LABELS[r.key][locale]}
              </h2>
              <span className="text-xs text-muted-foreground">
                {t("staff.roles.members", { n: r.members.length })}
              </span>
            </div>
            {r.members.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("staff.roles.nobody")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {r.members.map((m) => (
                  <li key={m.id}>
                    <PersonCell name={m.name} code={m.employeeCode} />
                  </li>
                ))}
              </ul>
            )}
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">
                {t("staff.roles.permissions")}
              </div>
              <div className="flex flex-wrap gap-1">
                {r.permissions.includes("*") ? (
                  <StatusChip tone="primary" className="rounded-md">
                    {t("staff.roles.everything")}
                  </StatusChip>
                ) : (
                  r.permissions.map((p) => (
                    <code key={p} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                      {p}
                    </code>
                  ))
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
