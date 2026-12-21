"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** A <select> bound to one URL search param; keeps every other param except those in `clear`. */
export function ParamSelect({
  param,
  options,
  current,
  label,
  clear = [],
}: {
  param: string;
  options: { value: string; label: string }[];
  current: string;
  label: string;
  /** Params reset when this one changes (e.g. the month resets the Events dropdowns). */
  clear?: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  function go(v: string) {
    const p = new URLSearchParams(params.toString());
    for (const k of clear) p.delete(k);
    if (v) p.set(param, v);
    else p.delete(param);
    router.push(`${pathname}?${p.toString()}`);
  }
  return (
    <select aria-label={label} value={current} onChange={(e) => go(e.target.value)} className="filter-input">
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
