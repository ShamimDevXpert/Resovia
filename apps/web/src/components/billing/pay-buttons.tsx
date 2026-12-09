"use client";
import { Button } from "@resovia/ui";
import { CreditCardIcon, SmartphoneIcon } from "lucide-react";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";

type Method = "bkash" | "nagad" | "card";

/** bKash / Nagad / Card: starts the gateway session and sends the browser there. */
export function PayButtons({
  invoiceId,
  disabled,
  size = "sm",
}: {
  invoiceId: string;
  disabled?: boolean;
  size?: "sm" | "default";
}) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = React.useState<Method | null>(null);
  const pay = async (method: Method) => {
    setBusy(method);
    const r = await apiSend<{ redirectUrl: string }>("POST", `/billing/invoices/${invoiceId}/pay`, {
      method,
    });
    if (!r.ok) {
      setBusy(null);
      toast({ tone: "danger", text: r.message });
      return;
    }
    toast({ tone: "info", text: t("billing.redirecting") });
    window.location.assign(r.data.redirectUrl);
  };
  const methods: { m: Method; icon: React.ReactNode }[] = [
    { m: "bkash", icon: <SmartphoneIcon /> },
    { m: "nagad", icon: <SmartphoneIcon /> },
    { m: "card", icon: <CreditCardIcon /> },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{t("billing.payWith")}</span>
      {methods.map(({ m, icon }, i) => (
        <Button
          key={m}
          size={size}
          variant={i === 0 ? "default" : "outline"}
          disabled={disabled || busy !== null}
          onClick={() => pay(m)}
          data-testid={`pay-${m}`}
        >
          {icon}
          {t(`billing.methods.${m}`)}
        </Button>
      ))}
    </div>
  );
}
