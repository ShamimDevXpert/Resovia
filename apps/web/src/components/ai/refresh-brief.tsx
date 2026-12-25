"use client";
import { Button } from "@resovia/ui";
import { RefreshCw } from "lucide-react";
import { useT } from "@/i18n/client";
import { useSend } from "../comms/shared";

export function RefreshBriefButton({ propertyId }: { propertyId: string }) {
  const t = useT();
  const { send, pending } = useSend(propertyId);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        void send("POST", "/ai/brief/refresh", {}, { success: t("ai.brief.refreshed") })
      }
    >
      <RefreshCw className="size-4" aria-hidden /> {t("ai.brief.refresh")}
    </Button>
  );
}
