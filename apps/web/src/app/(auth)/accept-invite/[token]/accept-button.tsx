"use client";
import { hardNavigate } from "@/lib/navigation";
import { Button } from "@resovia/ui";
import { useState } from "react";
import { FormError } from "@/components/auth/field";
import { setTenant } from "@/lib/actions";

export function AcceptButton({ token, label }: { token: string; label: string }) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <FormError message={error} />
      <Button
        disabled={loading}
        onClick={async () => {
          setLoading(true);
          const res = await fetch(`/api/v1/invites/${token}/accept`, { method: "POST" });
          const json = await res.json().catch(() => null);
          setLoading(false);
          if (!res.ok) return setError(json?.error?.message ?? "Could not accept the invite.");
          await setTenant(json.tenantId);
          hardNavigate("/dashboard");
        }}
      >
        {label}
      </Button>
    </div>
  );
}
