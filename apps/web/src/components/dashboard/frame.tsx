import "server-only";
import { Button } from "@resovia/ui";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import { businessDay } from "../cashbox/format";
import { moduleContext } from "../rooms-rates/module-frame";
import { getT } from "@/i18n/server";
import { getMe } from "@/lib/session";
import type { DashboardData } from "./types";

const greetingKey = (hour: number) =>
  hour < 12
    ? ("dashboard.greeting.morning" as const)
    : hour < 17
      ? ("dashboard.greeting.afternoon" as const)
      : ("dashboard.greeting.evening" as const);

/** Loads the dashboard once and builds the greeting header. */
export async function dashboardFrame(tab: "today" | "week") {
  const me = await getMe();
  const { t, locale } = await getT();
  const first = (me?.user.name ?? "").split(" ")[0] ?? "";
  // Plan lock and permissions first; the greeting needs the loaded data.
  const pre = await moduleContext("dashboard", tab, "dashboard:read");
  if (pre.kind === "blocked") return pre;
  const data = await pre.ctx.load<DashboardData>("/dashboard");
  const frame = await moduleContext("dashboard", tab, "dashboard:read", {
    title: t(greetingKey(data.localHour), { name: first }),
    subtitle: `${data.propertyName} · ${t("dashboard.businessDate", { date: businessDay(data.businessDate, locale) })}`,
    actions:
      pre.ctx.features.includes("ai") && pre.ctx.can("ai:use") ? (
        <Button asChild variant="outline" size="sm">
          <Link href="/ai/brief">
            <Sparkles className="size-4" aria-hidden /> {t("ai.brief.title")}
          </Link>
        </Button>
      ) : undefined,
  });
  if (frame.kind === "blocked") return frame;
  const canSeeMoney = ["payments:read", "reports:read", "cashbox:read"].some((p) =>
    frame.ctx.can(p as "payments:read"),
  );
  return { ...frame, data, t, locale, canSeeMoney };
}
