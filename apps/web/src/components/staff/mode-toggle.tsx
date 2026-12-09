"use client";
import type { HrMode } from "@resovia/core/staff";
import { Button, cn } from "@resovia/ui";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@resovia/ui/primitives/tooltip";
import { LockIcon } from "lucide-react";
import { useT } from "@/i18n/client";
import { useStaffSend } from "./shared";

/** Easy | Full HR segmented switch. Full HR needs the plan and staff:approve. */
export function ModeToggle({
  propertyId,
  mode,
  canSwitch,
  inPlan,
  plan,
  asButton,
}: {
  propertyId: string;
  mode: HrMode;
  canSwitch: boolean;
  inPlan: boolean;
  plan: string;
  asButton?: boolean;
}) {
  const t = useT();
  const { send, pending } = useStaffSend(propertyId);
  const set = (next: HrMode) => {
    if (next === mode) return;
    void send(
      "PUT",
      "/mode",
      { mode: next },
      {
        success: t("staff.mode.switched", { mode: t(`staff.mode.${next}`) }),
      },
    );
  };
  if (asButton) {
    return (
      <Button onClick={() => set("full")} disabled={pending}>
        {t("staff.mode.switchToFull")}
      </Button>
    );
  }
  const option = (value: HrMode) => {
    const disabled = !canSwitch || pending || (value === "full" && !inPlan);
    const button = (
      <button
        type="button"
        role="radio"
        aria-checked={mode === value}
        disabled={disabled && mode !== value}
        onClick={() => set(value)}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
          mode === value
            ? "bg-foreground text-background"
            : "text-muted-foreground hover:text-foreground disabled:opacity-60",
        )}
      >
        {value === "full" && !inPlan && <LockIcon className="size-3.5" />}
        {t(`staff.mode.${value}`)}
      </button>
    );
    const hint =
      value === "full" && !inPlan
        ? t("staff.mode.lockedHint", { plan })
        : !canSwitch
          ? t("staff.mode.onlyApprovers")
          : null;
    if (!hint) return button;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>{button}</span>
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    );
  };
  return (
    <TooltipProvider delayDuration={200}>
      <div
        role="radiogroup"
        aria-label={t("staff.mode.label")}
        data-testid="hr-mode"
        className="inline-flex items-center gap-0.5 rounded-lg border bg-card p-0.5 shadow-xs"
      >
        {option("easy")}
        {option("full")}
      </div>
    </TooltipProvider>
  );
}
