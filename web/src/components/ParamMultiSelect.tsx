"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** A dropdown of checkboxes bound to one repeated URL search param (?channel=A&channel=B); each tick updates the
 *  page at once, like ParamSelect. Nothing ticked = all. Keeps every other param. */
export function ParamMultiSelect({
  param,
  options,
  current,
  label,
  allLabel,
  noun,
}: {
  param: string;
  options: string[];
  current: string[];
  label: string;
  /** Button text when nothing is ticked, e.g. "All channels". */
  allLabel: string;
  /** Plural for "2 channels". */
  noun: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const selected = new Set(current);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  function go(next: string[]) {
    const p = new URLSearchParams(params.toString());
    p.delete(param);
    for (const v of options.filter((o) => next.includes(o))) p.append(param, v); // list order
    router.push(`${pathname}?${p.toString()}`);
  }
  const toggle = (v: string) => go(selected.has(v) ? current.filter((x) => x !== v) : [...current, v]);

  const text = current.length === 0 ? allLabel : current.length === 1 ? current[0] : `${current.length} ${noun}`;

  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={label} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="filter-input flex items-center gap-2 text-left">
        <span>{text}</span>
        <span aria-hidden className="text-muted">▾</span>
      </button>
      {open && (
        <div role="group" aria-label={label}
          className="absolute left-0 z-30 mt-1 min-w-full w-max rounded-xl border border-line bg-surface p-2 shadow-lg">
          <button type="button" onClick={() => go([])}
            className={`block w-full rounded-lg px-2.5 py-1.5 text-left font-ui text-sm hover:bg-canvas ${current.length ? "text-ink" : "font-semibold text-accent"}`}>
            {allLabel}
          </button>
          {options.map((o) => (
            <label key={o} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 font-ui text-sm text-ink hover:bg-canvas">
              <input type="checkbox" checked={selected.has(o)} onChange={() => toggle(o)} className="h-4 w-4 accent-[var(--color-accent)]" />
              {o}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
