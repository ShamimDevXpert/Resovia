"use client";
import { PROPERTY_TYPES } from "@resovia/core";
import { cn } from "@resovia/ui";
import { useRef, useState } from "react";
import { num } from "@/components/billing/format";
import { useLocale, useT } from "@/i18n/client";
import s from "./landing.module.css";
import { MAX_ROOMS, useSelection } from "./selection";

const TIMES = ["morning", "afternoon", "evening", "any"] as const;
type Time = (typeof TIMES)[number];

/** Builds a message the visitor copies and sends; nothing is submitted from here. */
export function DemoRequest() {
  const t = useT();
  const locale = useLocale();
  const { type, setType, rooms, setRooms } = useSelection();
  const [time, setTime] = useState<Time>("morning");
  const [note, setNote] = useState<"copied" | "selected" | null>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const message = t("landing.demo.message", {
    type: t(`pricing.types.${type}`),
    rooms: num(rooms, locale),
    time: t(`landing.demo.${time}`),
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setNote("copied");
    } catch {
      // Clipboard is missing on http pages and can be blocked: leave the text selected instead.
      text.current?.select();
      setNote("selected");
    }
  };

  return (
    <div className={s.demoCard}>
      <h3>{t("landing.demo.cardTitle")}</h3>
      <p>{t("landing.demo.cardText")}</p>
      <div className={s.field}>
        <label htmlFor="demo-property">{t("landing.demo.propertyType")}</label>
        <select
          id="demo-property"
          value={type}
          onChange={(e) => {
            const next = PROPERTY_TYPES.find((p) => p === e.target.value);
            if (next) setType(next);
          }}
        >
          {PROPERTY_TYPES.map((p) => (
            <option key={p} value={p}>
              {t(`pricing.types.${p}`)}
            </option>
          ))}
        </select>
      </div>
      <div className={s.field}>
        <label htmlFor="demo-rooms">{t("landing.demo.rooms")}</label>
        <input
          id="demo-rooms"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_ROOMS}
          value={rooms}
          onChange={(e) => setRooms(e.target.valueAsNumber)}
          onFocus={(e) => e.target.select()}
        />
      </div>
      <div className={s.field}>
        <label htmlFor="demo-time">{t("landing.demo.time")}</label>
        <select
          id="demo-time"
          value={time}
          onChange={(e) => {
            const next = TIMES.find((x) => x === e.target.value);
            if (next) setTime(next);
          }}
        >
          {TIMES.map((x) => (
            <option key={x} value={x}>
              {t(`landing.demo.${x}`)}
            </option>
          ))}
        </select>
      </div>
      <div className={s.field}>
        <label htmlFor="demo-text">{t("landing.demo.request")}</label>
        <textarea id="demo-text" ref={text} rows={4} readOnly value={message} />
      </div>
      <button type="button" className={cn(s.btn, s.btnBrand)} onClick={copy}>
        {t("landing.demo.copy")}
      </button>
      <p className={s.copyNote} aria-live="polite">
        {note && t(`landing.demo.${note}`)}
      </p>
    </div>
  );
}
