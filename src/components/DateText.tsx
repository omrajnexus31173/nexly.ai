"use client";

import { useEffect, useState } from "react";

/**
 * Hydration-safe date/number formatting.
 *
 * Server rendering (Vercel: en-US + UTC) and the browser (owner:
 * en-IN + Asia/Kolkata) format `toLocaleDateString()` differently
 * ("1/2/2026" vs "2/1/2026", "128,000" vs "1,28,000"), which React
 * reports as hydration error #418 (text mismatch) on every
 * SSR-rendered page. These helpers pin an explicit locale/timezone so
 * server HTML and the first client render are byte-identical in every
 * environment; `ClientDate` then upgrades the label to the visitor's
 * own locale/timezone in an effect after mount.
 */
export function formatDateDeterministic(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { timeZone: "UTC" });
}

export function formatDateTimeDeterministic(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-US", { timeZone: "UTC" });
}

export function formatNumberDeterministic(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Date label with deterministic server/first-render output. Render
 * this anywhere SSR-rendered markup shows a timestamp — never call
 * toLocale*() with the ambient locale during render.
 */
export function ClientDate({ value, variant = "date" }: { value: string; variant?: "date" | "datetime" }) {
  const deterministic = variant === "datetime" ? formatDateTimeDeterministic(value) : formatDateDeterministic(value);
  const [label, setLabel] = useState(deterministic);
  useEffect(() => {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return;
    setLabel(variant === "datetime" ? d.toLocaleString() : d.toLocaleDateString());
  }, [value, variant]);
  return <>{label}</>;
}
