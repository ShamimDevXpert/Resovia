"use client";
import { takaToPaisa } from "@resovia/core/money";
import { Button, cn, Label } from "@resovia/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@resovia/ui/primitives/dialog";
import * as React from "react";
import { useT } from "@/i18n/client";

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const id = React.useId();
  const child = React.isValidElement<{ id?: string }>(children)
    ? React.cloneElement(children, { id: children.props.id ?? id })
    : children;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {child}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A dialog with a form, a saving state and an error line. `onSubmit` returns an error message or null. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  onSubmit,
  children,
  submitLabel,
  extraAction,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  onSubmit: (form: FormData) => Promise<string | null>;
  children: React.ReactNode;
  submitLabel?: React.ReactNode;
  extraAction?: React.ReactNode;
}) {
  const t = useT();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  React.useEffect(() => {
    if (open) setError(null);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(async () => {
              const message = await onSubmit(data);
              if (message) setError(message);
              else onOpenChange(false);
            });
          }}
        >
          {children}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            {extraAction}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("forms.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("forms.saving") : (submitLabel ?? t("forms.save"))}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* FormData readers: empty strings become null. */
export const text = (f: FormData, k: string): string | null => {
  const v = String(f.get(k) ?? "").trim();
  return v === "" ? null : v;
};
export const int = (f: FormData, k: string): number | null => {
  const v = text(f, k);
  return v === null ? null : Math.round(Number(v));
};
export const taka = (f: FormData, k: string): number | null => {
  const v = text(f, k);
  return v === null ? null : takaToPaisa(v);
};
export const checked = (f: FormData, k: string): boolean => f.get(k) === "on";
export const all = (f: FormData, k: string): string[] => f.getAll(k).map(String);

/** Paisa → a plain Taka string for an input's defaultValue ("5000" or "5000.50"). */
export const takaInput = (paisa: number | null | undefined): string =>
  paisa == null ? "" : paisa % 100 === 0 ? String(paisa / 100) : (paisa / 100).toFixed(2);

export function CheckboxPill({
  name,
  value,
  defaultChecked,
  children,
}: {
  name: string;
  value: string;
  defaultChecked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:text-primary">
      <input
        type="checkbox"
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        className="sr-only"
      />
      {children}
    </label>
  );
}
