import "server-only";
import { EmptyState } from "@resovia/ui";
import { Bot } from "lucide-react";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";

/** Resovia AI pages: the module frame, plus a notice for roles without ai:use. */
export async function aiFrame(tab: "ask" | "brief" | "drafts", actions?: React.ReactNode) {
  const frame = await moduleContext("ai", tab, "ai:use", actions ? { actions } : undefined);
  if (frame.kind === "blocked") return frame;
  if (!frame.ctx.can("ai:use")) {
    const { t } = await getT();
    return {
      kind: "blocked" as const,
      page: (
        <div className="flex flex-col gap-6">
          {frame.header}
          <EmptyState
            icon={<Bot />}
            title={t("ai.noAccessTitle")}
            description={t("ai.noAccessBody")}
          />
        </div>
      ),
    };
  }
  return frame;
}
