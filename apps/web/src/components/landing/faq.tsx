"use client";
import { cn } from "@resovia/ui";
import { useState } from "react";
import { useT } from "@/i18n/client";
import s from "./landing.module.css";

const QUESTIONS = ["price", "rooms", "demo", "trial", "data", "languages"] as const;
type Question = (typeof QUESTIONS)[number];

/** `six` and `twelve` are the term discounts, already formatted for the reader. */
export function Faq({ six, twelve }: { six: string; twelve: string }) {
  const t = useT();
  const [open, setOpen] = useState<Question | null>("price");
  return (
    <div className={s.faq}>
      {QUESTIONS.map((q) => (
        <div key={q} className={cn(s.faqItem, q === open && s.open)}>
          <button
            type="button"
            aria-expanded={q === open}
            aria-controls={`faq-${q}`}
            onClick={() => setOpen(q === open ? null : q)}
          >
            {t(`landing.faq.${q}.q`)}
            <span className={s.ic} aria-hidden>
              +
            </span>
          </button>
          <div id={`faq-${q}`} className={s.faqA}>
            {t(`landing.faq.${q}.a`, { six, twelve })}
          </div>
        </div>
      ))}
    </div>
  );
}
