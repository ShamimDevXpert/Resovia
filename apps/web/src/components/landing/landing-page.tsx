import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/hind-siliguri/700.css";
import { termDiscountBps, type TermMonths } from "@resovia/core/billing";
import { cn } from "@resovia/ui";
import Image from "next/image";
import Link from "next/link";
import frontDesk from "@/assets/landing/front-desk.jpg";
import guestRoom from "@/assets/landing/guest-room.jpg";
import resortPool from "@/assets/landing/resort-pool.jpg";
import { num, pct } from "@/components/billing/format";
import type { PricingData } from "@/components/billing/types";
import { BrandLogo } from "@/components/brand";
import type { T } from "@/i18n";
import { getT } from "@/i18n/server";
import { BeforeAfter } from "./before-after";
import { DemoRequest } from "./demo-request";
import { Faq } from "./faq";
import { LandingHeader } from "./header";
import s from "./landing.module.css";
import { Plans } from "./plans";
import { PropertyTypes } from "./property-types";
import { SelectionProvider } from "./selection";

const PILLARS = [
  { key: "run", image: frontDesk },
  { key: "care", image: guestRoom },
  { key: "grow", image: resortPool, position: "center 68%" },
] as const;
const FOUR = [1, 2, 3, 4] as const;
const THREE = [1, 2, 3] as const;

export async function LandingPage({ data, signedIn }: { data: PricingData; signedIn: boolean }) {
  const { t, locale } = await getT();
  const discount = (term: TermMonths) =>
    num(pct(Math.max(0, ...data.plans.map((p) => termDiscountBps(p, term)))), locale);

  return (
    <div className={s.page} id="top">
      <LandingHeader signedIn={signedIn} />
      <main>
        <Hero t={t} />
        <SelectionProvider>
          <section className={cn(s.wrap, s.why)} id="why">
            <BeforeAfter />
          </section>
          <Pillars t={t} />
          <section className={s.wrap} id="properties">
            <div className={s.secHead}>
              <h2>{t("landing.properties.title")}</h2>
              <p>{t("landing.properties.sub")}</p>
            </div>
            <PropertyTypes />
          </section>
          <Steps t={t} />
          <section className={s.wrap} id="pricing">
            <div className={s.secHead}>
              <h2>
                {t("landing.pricing.title1")}
                <br />
                {t("landing.pricing.title2")}
              </h2>
              <p>{t("landing.pricing.sub")}</p>
            </div>
            <Plans data={data} />
          </section>
          <section className={s.wrap} id="faq">
            <div className={s.secHead}>
              <h2>{t("landing.faq.title")}</h2>
            </div>
            <Faq six={discount(6)} twelve={discount(12)} />
          </section>
          <div className={s.wrap}>
            <section className={s.cta} id="demo">
              <div className={s.ctaGrid}>
                <div>
                  <h2>
                    {t("landing.demo.title1")}
                    <br />
                    {t("landing.demo.title2")}
                  </h2>
                  <p className={s.lead}>{t("landing.demo.lead")}</p>
                  <ul className={s.points}>
                    {THREE.map((n) => (
                      <li key={n}>
                        <b aria-hidden>✓</b> {t(`landing.demo.point${n}`)}
                      </li>
                    ))}
                  </ul>
                  <p className={s.tag}>{t("app.tagline")}</p>
                </div>
                <DemoRequest />
              </div>
            </section>
          </div>
        </SelectionProvider>
      </main>
      <Footer t={t} signedIn={signedIn} />
    </div>
  );
}

function Hero({ t }: { t: T }) {
  return (
    <div className={s.hero}>
      <div className={cn(s.wrap, s.heroGrid)}>
        <div>
          <span className={s.pillTag}>
            <i />
            {t("landing.hero.tag")}
          </span>
          <h1>
            {t("landing.hero.title1")}
            <br />
            <em>{t("landing.hero.title2")}</em>
          </h1>
          <p className={s.heroSub}>{t("landing.hero.sub")}</p>
          <div className={s.heroCta}>
            <a className={cn(s.btn, s.btnBrand)} href="#demo">
              {t("landing.nav.demo")}
            </a>
            <a className={cn(s.btn, s.btnGhost)} href="#pricing">
              {t("landing.hero.seePricing")}
            </a>
          </div>
          <div className={s.trust}>
            {FOUR.map((n) => (
              <span key={n}>
                <b aria-hidden>✓</b> {t(`landing.hero.trust${n}`)}
              </span>
            ))}
          </div>
        </div>
        <Glimpse t={t} />
      </div>
    </div>
  );
}

function Glimpse({ t }: { t: T }) {
  return (
    <div className={s.visual} role="group" aria-label={t("landing.glimpse.label")}>
      <div className={s.photo}>
        <Image
          src={resortPool}
          alt={t("landing.glimpse.photoAlt")}
          sizes="(max-width: 1020px) 640px, 520px"
          loading="eager"
          fetchPriority="high"
        />
      </div>
      <div className={cn(s.glass, s.cardToday)}>
        <h3>
          <span className={s.dot} />
          {t("landing.glimpse.todayTitle")}
        </h3>
        <p>{t("landing.glimpse.todayText")}</p>
        <div className={s.skel} aria-hidden>
          <i />
          <i />
          <i />
        </div>
      </div>
      <div className={cn(s.glass, s.cardRooms)}>
        <h3>
          <span className={s.dot} />
          {t("landing.glimpse.roomsTitle")}
        </h3>
        <p>{t("landing.glimpse.roomsText")}</p>
        <div className={s.meter} aria-hidden>
          <i />
        </div>
      </div>
      <div className={cn(s.glass, s.cardGuests)}>
        <h3>
          <span className={s.dot} />
          {t("landing.glimpse.guestsTitle")}
        </h3>
        <p>{t("landing.glimpse.guestsText")}</p>
        <div className={s.avatars} aria-hidden>
          <i />
          <i />
          <i />
          <i>+</i>
        </div>
      </div>
      <div className={cn(s.glass, s.cardMoney)}>
        <h3>
          <span className={s.dot} />
          {t("landing.glimpse.moneyTitle")}
        </h3>
        <p>{t("landing.glimpse.moneyText")}</p>
        <svg
          className={s.spark}
          width="176"
          height="34"
          viewBox="0 0 176 34"
          fill="none"
          aria-hidden
        >
          <path
            d="M2 28 C30 26 42 18 66 20 C92 22 104 10 128 12 C148 14 160 6 174 4"
            stroke="var(--brand)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M2 28 C30 26 42 18 66 20 C92 22 104 10 128 12 C148 14 160 6 174 4 L174 34 L2 34 Z"
            fill="rgba(80,118,231,.14)"
          />
        </svg>
      </div>
      <span className={s.demoLock}>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden
        >
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        {t("landing.glimpse.lock")}
      </span>
    </div>
  );
}

function Pillars({ t }: { t: T }) {
  return (
    <section className={s.wrap}>
      <div className={cn(s.secHead, s.left)}>
        <h2>{t("landing.pillars.title")}</h2>
        <p>{t("landing.pillars.sub")}</p>
      </div>
      <div className={s.pillars}>
        {PILLARS.map((p, i) => (
          <article key={p.key} className={s.pillar}>
            <span className={s.num}>0{i + 1}</span>
            <h3>{t(`landing.pillars.${p.key}.title`)}</h3>
            <p>{t(`landing.pillars.${p.key}.text`)}</p>
            <Image
              src={p.image}
              alt={t(`landing.pillars.${p.key}.alt`)}
              sizes="240px"
              style={"position" in p ? { objectPosition: p.position } : undefined}
            />
          </article>
        ))}
      </div>
    </section>
  );
}

function Steps({ t }: { t: T }) {
  return (
    <section className={s.wrap} id="start">
      <div className={s.secHead}>
        <h2>{t("landing.start.title")}</h2>
        <p>{t("landing.start.sub")}</p>
      </div>
      <div className={s.steps}>
        {FOUR.map((n) => (
          <article key={n} className={s.step}>
            <span className={s.n}>{n}</span>
            <h3>{t(`landing.start.step${n}.title`)}</h3>
            <p>{t(`landing.start.step${n}.text`)}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function Footer({ t, signedIn }: { t: T; signedIn: boolean }) {
  return (
    <footer className={s.footer}>
      <div className={s.wrap}>
        <div className={s.foot}>
          <div className={s.brand}>
            <a className={s.logo} href="#top">
              <BrandLogo surface="light" className={s.logoImage} />
            </a>
            <p>
              {t("app.tagline")} {t("landing.footer.about")}
            </p>
          </div>
          <nav aria-label={t("landing.footer.label")}>
            <div>
              <h4>{t("landing.footer.explore")}</h4>
              <a href="#why">{t("landing.nav.why")}</a>
              <a href="#properties">{t("landing.footer.propertyTypes")}</a>
              <a href="#start">{t("landing.start.title")}</a>
            </div>
            <div>
              <h4>{t("landing.footer.pricing")}</h4>
              <a href="#pricing">{t("landing.footer.plans")}</a>
              <a href="#faq">{t("landing.footer.questions")}</a>
            </div>
            <div>
              <h4>{t("landing.footer.getStarted")}</h4>
              <a href="#demo">{t("landing.nav.demo")}</a>
              <Link href="/sign-up">{t("landing.footer.trial")}</Link>
              <Link href={signedIn ? "/dashboard" : "/sign-in"}>
                {t(signedIn ? "landing.nav.dashboard" : "landing.nav.signIn")}
              </Link>
            </div>
          </nav>
        </div>
        <div className={s.footBase}>
          <span>Resovia · {t("app.tagline")}</span>
          <span>{t("landing.footer.prices")}</span>
        </div>
      </div>
    </footer>
  );
}
