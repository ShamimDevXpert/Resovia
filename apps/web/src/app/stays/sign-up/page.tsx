import { Suspense } from "react";
import { StaysChrome } from "@/components/stays/chrome";
import { GuestSignUp } from "@/components/stays/guest-auth";
import { getT } from "@/i18n/server";

export const metadata = { title: "Resovia Stays", robots: { index: false } };

export default async function Page() {
  const { t } = await getT();
  return (
    <StaysChrome t={t} signedIn={false}>
      <div className="mx-auto max-w-sm px-4 py-12">
        <div className="rounded-[var(--radius)] border bg-card p-6 shadow-sm">
          <Suspense>
            <GuestSignUp />
          </Suspense>
        </div>
      </div>
    </StaysChrome>
  );
}
