"use client";
import { cn } from "@resovia/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { BrandLogo } from "@/components/brand";
import { LOCALES, type Locale } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { setLocale } from "@/lib/actions";
import s from "./landing.module.css";

const LANGUAGE: Record<Locale, string> = { en: "EN", bn: "বাংলা" };

export function LandingHeader({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const account = signedIn
    ? { href: "/dashboard", label: t("landing.nav.dashboard") }
    : { href: "/sign-in", label: t("landing.nav.signIn") };
  const links = (
    <>
      <a href="#why">{t("landing.nav.why")}</a>
      <a href="#properties">{t("landing.nav.properties")}</a>
      <a href="#pricing">{t("landing.nav.pricing")}</a>
      <a href="#faq">{t("landing.nav.faq")}</a>
    </>
  );

  return (
    <header className={s.header}>
      <div className={cn(s.wrap, s.nav)}>
        <a className={s.logo} href="#top" aria-label={t("landing.nav.home")}>
          <BrandLogo surface="light" className={s.logoImage} />
        </a>
        <nav className={s.navLinks} aria-label={t("landing.nav.main")}>
          {links}
        </nav>
        <div className={s.navRight}>
          <LanguageToggle />
          <Link className={s.signin} href={account.href}>
            {account.label}
          </Link>
          <a className={cn(s.btn, s.btnBrand, s.btnSm)} href="#demo">
            {t("landing.nav.demo")}
          </a>
        </div>
        <button
          type="button"
          className={s.burger}
          aria-label={t(open ? "landing.nav.closeMenu" : "landing.nav.openMenu")}
          aria-expanded={open}
          aria-controls="landing-menu"
          onClick={() => setOpen(!open)}
        >
          {open ? "✕" : "☰"}
        </button>
      </div>
      <div
        id="landing-menu"
        className={cn(s.mobileMenu, open && s.open)}
        onClick={(e) => {
          if (e.target instanceof HTMLAnchorElement) setOpen(false);
        }}
      >
        {links}
        <Link href={account.href}>{account.label}</Link>
        <LanguageToggle />
        <a className={cn(s.btn, s.btnBrand)} href="#demo">
          {t("landing.nav.demo")}
        </a>
      </div>
    </header>
  );
}

function LanguageToggle() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const pick = (next: Locale) =>
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
    });
  return (
    <div className={s.lang} role="group" aria-label={t("landing.nav.language")}>
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          className={cn(l === locale && s.on)}
          aria-pressed={l === locale}
          disabled={pending}
          onClick={() => pick(l)}
        >
          {LANGUAGE[l]}
        </button>
      ))}
    </div>
  );
}
