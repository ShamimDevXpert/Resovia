"use client";
import { Banner, Button, Card } from "@resovia/ui";
import { FlaskConicalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "../rooms-rates/client-api";
import { taka } from "./format";

export function MockPay({
  tranId,
  amountPaisa,
  invoice,
  method,
}: {
  tranId: string;
  amountPaisa: number;
  invoice: string;
  method: string;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const finish = async (outcome: "succeeded" | "failed" | "cancelled") => {
    setBusy(true);
    const r = await apiSend("POST", "/billing/mock/complete", { tranId, outcome });
    if (!r.ok) {
      setBusy(false);
      setError(r.message);
      return;
    }
    router.push(`/billing/plan?payment=${outcome}`);
    router.refresh();
  };
  const methodKey = ["bkash", "nagad", "card"].includes(method) ? method : "any";
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 py-10">
      <Banner tone="info" icon={<FlaskConicalIcon />}>
        {t("billing.mock.hint")}
      </Banner>
      <Card className="flex flex-col gap-4 p-6 text-center">
        <h1 className="text-lg font-semibold">{t("billing.mock.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("billing.mock.invoice", { number: invoice })} ·{" "}
          {t(`billing.methods.${methodKey}` as "billing.methods.bkash")}
        </p>
        <p className="tabular text-3xl font-semibold">{taka(amountPaisa, locale)}</p>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <Button disabled={busy} onClick={() => finish("succeeded")}>
            {t("billing.mock.succeed")}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => finish("failed")}>
            {t("billing.mock.fail")}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => finish("cancelled")}>
            {t("billing.mock.cancel")}
          </Button>
        </div>
      </Card>
    </div>
  );
}
