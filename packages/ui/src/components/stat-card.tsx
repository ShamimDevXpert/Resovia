import * as React from "react";
import { cn } from "../lib/utils";
import type { StatusTone } from "./status-chip";

const VALUE_TONE: Partial<Record<StatusTone, string>> = {
  success: "text-success",
  danger: "text-danger",
  warning: "text-warning",
  info: "text-info",
  primary: "text-primary",
};

export type StatCardProps = {
  label: React.ReactNode;
  value: React.ReactNode;
  icon?: React.ReactNode;
  hint?: React.ReactNode;
  tone?: StatusTone;
  size?: "sm" | "lg";
  className?: string;
};

/** A single figure with a label: "Cash in today ৳20,700", "Pending 5". */
export function StatCard({
  label,
  value,
  icon,
  hint,
  tone,
  size = "sm",
  className,
}: StatCardProps) {
  return (
    <div className={cn("rounded-xl border bg-card p-4 shadow-xs", className)}>
      <div className="flex items-center gap-2 text-sm text-muted-foreground [&_svg]:size-4">
        {icon}
        <span>{label}</span>
      </div>
      <div
        className={cn(
          "tabular mt-2 font-semibold tracking-tight",
          size === "lg" ? "text-3xl" : "text-xl",
          tone && VALUE_TONE[tone],
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export type StatStripItem = {
  label: React.ReactNode;
  value: React.ReactNode;
  icon?: React.ReactNode;
};

/** A bordered row of icon · label · count, split by dividers. */
export function StatStrip({ items, className }: { items: StatStripItem[]; className?: string }) {
  return (
    <div
      className={cn(
        "grid divide-y rounded-xl border bg-card shadow-xs sm:divide-x sm:divide-y-0",
        className,
      )}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(150px, 1fr))` }}
    >
      {items.map((item, i) => (
        <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="flex items-center gap-2 text-sm text-muted-foreground [&_svg]:size-4">
            {item.icon}
            {item.label}
          </span>
          <span className="tabular text-base font-semibold">{item.value}</span>
        </div>
      ))}
    </div>
  );
}
