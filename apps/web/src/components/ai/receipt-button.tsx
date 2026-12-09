"use client";
import { Button } from "@resovia/ui";
import { ScanText } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { aiError } from "./errors";
import { apiSend } from "../rooms-rates/client-api";

const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
type ContentType = (typeof TYPES)[number];
const MAX_BYTES = 10 * 1024 * 1024;

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * "Draft from receipt": pick a photo, Resovia AI reads it into an expense or
 * stock-in draft, and the member lands on Drafts to check and approve it.
 */
export function ReceiptButton({
  propertyId,
  target,
}: {
  propertyId: string;
  target: "expense" | "stock_in";
}) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  const read = async (file: File) => {
    if (file.size > MAX_BYTES) return toast({ tone: "danger", text: t("ai.receipt.tooBig") });
    const contentType = (TYPES as readonly string[]).includes(file.type)
      ? (file.type as ContentType)
      : "image/jpeg";
    setBusy(true);
    try {
      const res = await apiSend("POST", `/properties/${propertyId}/ai/receipts`, {
        target,
        contentType,
        dataBase64: await toBase64(file),
      });
      if (!res.ok) return toast({ tone: "danger", text: aiError(t, res) });
      toast({ tone: "success", text: t("ai.receipt.done") });
      router.push("/ai/drafts");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={TYPES.join(",")}
        capture="environment"
        className="sr-only"
        data-testid={`receipt-input-${target}`}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void read(f);
        }}
      />
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => input.current?.click()}
        title={t("ai.receipt.hint")}
      >
        <ScanText className="size-4" aria-hidden />{" "}
        {busy ? t("ai.receipt.reading") : t("ai.receipt.button")}
      </Button>
    </>
  );
}
