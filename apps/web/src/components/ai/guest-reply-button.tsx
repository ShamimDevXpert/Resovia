"use client";
import { Button } from "@resovia/ui";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { aiError } from "./errors";
import { apiSend } from "../rooms-rates/client-api";

/** Ask Resovia AI for a reply to this guest. It lands in Drafts; nothing is sent until approved. */
export function GuestReplyButton({
  propertyId,
  bookingId,
}: {
  propertyId: string;
  bookingId: string;
}) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  React.useEffect(() => setDone(false), [bookingId]);
  if (done)
    return (
      <Button asChild variant="outline" size="sm">
        <Link href="/ai/drafts">{t("ai.ask.openDrafts")}</Link>
      </Button>
    );
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await apiSend("POST", `/properties/${propertyId}/ai/guest-reply`, {
          bookingId,
        });
        setBusy(false);
        if (!res.ok) return toast({ tone: "danger", text: aiError(t, res) });
        toast({ tone: "success", text: t("ai.guestReply.done") });
        setDone(true);
      }}
    >
      <Sparkles className="size-4" aria-hidden />{" "}
      {busy ? t("ai.guestReply.drafting") : t("ai.guestReply.button")}
    </Button>
  );
}
