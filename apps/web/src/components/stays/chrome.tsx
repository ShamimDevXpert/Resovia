import { CompassIcon } from "lucide-react";
import Link from "next/link";
import type { T } from "@/i18n";
import { LangSwitch } from "@/components/site/lang-switch";
import { SignOutButton } from "./sign-out-button";

/** Header and footer of resovia.app/stays: Resovia's own look (teal, light surfaces). */
export function StaysChrome({
  t,
  signedIn,
  children,
}: {
  t: T;
  signedIn: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-muted/40">
      <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/stays" className="flex items-center gap-2 font-semibold text-primary">
            <CompassIcon className="size-5" aria-hidden />
            {t("stays.brand")}
          </Link>
          <nav className="ml-auto flex items-center gap-4 text-sm">
            {signedIn ? (
              <>
                <Link href="/stays/trips" className="hover:underline" data-testid="nav-trips">
                  {t("stays.myTrips")}
                </Link>
                <SignOutButton label={t("stays.signOut")} />
              </>
            ) : (
              <Link href="/stays/sign-in" className="hover:underline">
                {t("stays.signIn")}
              </Link>
            )}
            <LangSwitch className="text-muted-foreground hover:underline" />
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t bg-card py-6 text-center text-xs text-muted-foreground">
        Resovia · Every Stay. Every Service. One Platform.
      </footer>
    </div>
  );
}
