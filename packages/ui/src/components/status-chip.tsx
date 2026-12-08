import * as React from "react";
import { cn } from "../lib/utils";

export type StatusTone =
  "success" | "warning" | "danger" | "info" | "neutral" | "accent" | "primary";

const TONES: Record<StatusTone, string> = {
  success: "bg-success/12 text-success",
  warning: "bg-warning/15 text-warning",
  danger: "bg-danger/12 text-danger",
  info: "bg-info/12 text-info",
  neutral: "bg-neutral/12 text-muted-foreground",
  accent: "bg-accent/25 text-accent-foreground dark:text-accent",
  primary: "bg-primary/12 text-primary",
};

const DOTS: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  neutral: "bg-neutral",
  accent: "bg-accent",
  primary: "bg-primary",
};

export type StatusChipProps = React.ComponentProps<"span"> & {
  tone?: StatusTone;
  /** Leading icon element (e.g. <CheckIcon />). */
  icon?: React.ReactNode;
  /** Show a small dot instead of an icon. */
  dot?: boolean;
  /** "soft" = tinted pill (default), "plain" = coloured text with a dot only. */
  variant?: "soft" | "plain";
};

/** Soft tinted status pill: Present, Pending, Cleaning, Needs approval, Free, Closed… */
export function StatusChip({
  tone = "neutral",
  icon,
  dot,
  variant = "soft",
  className,
  children,
  ...props
}: StatusChipProps) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap [&_svg]:size-3.5",
        variant === "soft"
          ? cn("px-2 py-1", TONES[tone])
          : TONES[tone]
              .split(" ")
              .filter((c) => c.startsWith("text-"))
              .join(" "),
        className,
      )}
      {...props}
    >
      {dot && <span aria-hidden className={cn("size-1.5 rounded-full", DOTS[tone])} />}
      {icon}
      {children}
    </span>
  );
}
