"use client";
import { cn } from "@resovia/ui";
import { useState } from "react";
import { useT } from "@/i18n/client";
import s from "./landing.module.css";

const VIEWS = ["old", "new"] as const;
type View = (typeof VIEWS)[number];
const ITEMS = [1, 2, 3, 4] as const;

export function BeforeAfter() {
  const t = useT();
  const [view, setView] = useState<View>("new");
  const good = view === "new";
  return (
    <div className={s.ba}>
      <div className={s.baGrid}>
        <div>
          <h2>{t("landing.why.title")}</h2>
          <p className={s.lead}>{t("landing.why.lead")}</p>
          <div className={s.baToggle} role="group" aria-label={t("landing.why.toggle")}>
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                className={cn(v === view && s.on)}
                aria-pressed={v === view}
                onClick={() => setView(v)}
              >
                {t(`landing.why.${v}.tab`)}
              </button>
            ))}
          </div>
        </div>
        <div className={s.baPanel} aria-live="polite">
          <h3>{t(`landing.why.${view}.title`)}</h3>
          <ul>
            {ITEMS.map((n) => (
              <li key={n}>
                <span className={cn(s.ic, good ? s.good : s.bad)} aria-hidden>
                  {good ? "✓" : "!"}
                </span>
                {t(`landing.why.${view}.item${n}`)}
              </li>
            ))}
          </ul>
          <p className={s.foot}>{t(`landing.why.${view}.foot`)}</p>
        </div>
      </div>
    </div>
  );
}
