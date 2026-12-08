import * as React from "react";
import { cn } from "../lib/utils";

const TONES = {
  highlight: "border-warning/40 bg-highlight text-foreground",
  info: "border-info/30 bg-info/8",
  success: "border-success/30 bg-success/8",
  danger: "border-danger/30 bg-danger/8",
} as const;

/** Full-width notice, e.g. "Guest arriving, room not ready: 101, 104". */
export function Banner({
  tone = "highlight",
  icon,
  title,
  children,
  action,
  className,
}: {
  tone?: keyof typeof TONES;
  icon?: React.ReactNode;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-3 rounded-xl border px-4 py-3 text-sm [&_svg]:size-4",
        TONES[tone],
        className,
      )}
    >
      {icon}
      <div className="min-w-0 flex-1">
        {title && <span className="font-semibold">{title} </span>}
        {children}
      </div>
      {action}
    </div>
  );
}
