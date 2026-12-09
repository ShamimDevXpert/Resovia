import { Button, Input, Label, NativeSelect } from "@resovia/ui";
import { SearchIcon } from "lucide-react";
import type { T } from "@/i18n";

/** A plain GET form: works without JavaScript and keeps the search in the URL. */
export function SearchForm({
  t,
  action = "/stays",
  values,
  hideWhere = false,
}: {
  t: T;
  action?: string;
  values: { q?: string; checkIn?: string; checkOut?: string; adults: number; children: number };
  hideWhere?: boolean;
}) {
  return (
    <form
      action={action}
      method="get"
      className={
        hideWhere
          ? "grid grid-cols-2 gap-3 rounded-[var(--radius)] border bg-card p-4 shadow-sm [&>button]:col-span-2"
          : "grid gap-3 rounded-[var(--radius)] border bg-card p-4 shadow-sm sm:grid-cols-[2fr_1fr_1fr_auto_auto_auto] sm:items-end"
      }
      data-testid="stays-search"
    >
      {hideWhere ? null : (
        <div className="grid gap-1.5">
          <Label htmlFor="q">{t("stays.where")}</Label>
          <Input
            id="q"
            name="q"
            defaultValue={values.q}
            placeholder={t("stays.wherePlaceholder")}
          />
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="checkIn">{t("stays.checkIn")}</Label>
        <Input id="checkIn" name="checkIn" type="date" defaultValue={values.checkIn} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="checkOut">{t("stays.checkOut")}</Label>
        <Input id="checkOut" name="checkOut" type="date" defaultValue={values.checkOut} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="adults">{t("stays.adults")}</Label>
        <NativeSelect id="adults" name="adults" defaultValue={String(values.adults)}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="children">{t("stays.children")}</Label>
        <NativeSelect id="children" name="children" defaultValue={String(values.children)}>
          {Array.from({ length: 7 }, (_, i) => i).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Button type="submit" className="gap-2">
        <SearchIcon className="size-4" aria-hidden />
        {t("stays.search")}
      </Button>
    </form>
  );
}
