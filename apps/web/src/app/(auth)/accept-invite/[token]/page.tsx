import { ROLE_LABELS, isRoleKey } from "@resovia/core";
import { Button } from "@resovia/ui";
import Link from "next/link";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { getMe } from "@/lib/session";
import { AcceptButton } from "./accept-button";

export const metadata = { title: "Invitation" };

type Invite = {
  tenantName: string;
  role: string;
  email: string | null;
  phoneNumber: string | null;
  status: "pending" | "accepted" | "expired";
};

export default async function AcceptInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { t, locale } = await getT();
  const { status, data } = await apiFetch<Invite>(`/invites/${token}`);
  if (status !== 200) return <p className="text-sm text-danger">This invite link is not valid.</p>;
  const me = await getMe();
  const role = isRoleKey(data.role) ? ROLE_LABELS[data.role][locale] : data.role;
  const next = `/accept-invite/${token}`;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t("auth.inviteTitle")}</h1>
      <p className="text-sm text-muted-foreground">
        {t("auth.inviteDescription", { business: data.tenantName, role })}
      </p>
      {data.status !== "pending" ? (
        <p className="text-sm text-danger">
          {data.status === "expired"
            ? "This invite has expired."
            : "This invite was already accepted."}
        </p>
      ) : me ? (
        <AcceptButton token={token} label={t("auth.accept")} />
      ) : (
        <>
          <p className="text-sm">{t("auth.inviteSignIn")}</p>
          <div className="flex gap-2">
            <Button asChild className="flex-1">
              <Link href={`/sign-in?next=${encodeURIComponent(next)}`}>{t("auth.signIn")}</Link>
            </Button>
            <Button asChild variant="outline" className="flex-1">
              <Link href={`/sign-up?next=${encodeURIComponent(next)}`}>{t("auth.signUp")}</Link>
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
