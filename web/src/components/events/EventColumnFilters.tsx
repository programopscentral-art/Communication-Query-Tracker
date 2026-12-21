"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  EMPTY_COL_FILTERS, parseColFilters, withColFilters, withoutColumn,
  type ColFilters, type ColKey, type ColOptions,
} from "@/lib/eventColumnFilters";

// Admin → Events table: filter panels under the Date / University / Event / Conducted by · CMA headings, the
// active-filter chips and "Clear all filters". The filters live in the URL (cf_* params); every change navigates,
// the server re-renders the table (lib/eventColumnFilters decides). Panels are portalled to <body> so the table's
// horizontal scroll never clips them; on phones they open full width under the heading.

type Column = "date" | "uni" | "event" | "by";

function useColNav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const current = useMemo(() => parseColFilters(new URLSearchParams(params.toString())), [params]);
  const go = useCallback((f: ColFilters, how: "push" | "replace" = "push") => {
    const qs = withColFilters(params.toString(), f);
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (how === "replace") router.replace(url, { scroll: false });
    else router.push(url, { scroll: false });
  }, [params, pathname, router]);
  return { current, go };
}

function FunnelIcon({ active }: { active: boolean }) {
  return (
    <span className="relative inline-flex">
      <svg viewBox="0 0 16 16" aria-hidden="true" className={`h-3.5 w-3.5 ${active ? "text-accent" : "text-muted/70"}`} fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M2 3h12l-4.5 5.5V13l-3 1.5V8.5L2 3z" />
      </svg>
      {active && <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-accent ring-2 ring-canvas" />}
    </span>
  );
}

/** One column heading with its filter button + panel. */
export function ColumnFilterHeading({ column, label, active, options }: { column: Column; label: string; active: boolean; options: ColOptions }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const id = useId();

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    if (!b) return;
    const vw = window.innerWidth;
    const width = vw < 640 ? vw - 16 : Math.min(column === "by" ? 360 : 300, vw - 16);
    const left = vw < 640 ? 8 : Math.max(8, Math.min(b.left, vw - width - 8));
    setPos({ top: b.bottom + 6, left, width });
  }, [column]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => { window.removeEventListener("resize", onMove); window.removeEventListener("scroll", onMove, true); };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || btn.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("touchstart", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={`inline-flex items-center gap-1.5 font-ui text-xs font-semibold uppercase tracking-wider transition-colors hover:text-ink ${active || open ? "text-ink" : "text-muted"}`}
      >
        {label}
        <FunnelIcon active={active} />
        <span className="sr-only">{active ? "(filtered) — change filter" : "— filter"}</span>
      </button>
      {open && pos && typeof document !== "undefined" && createPortal(
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={`Filter: ${label}`}
          style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width }}
          className="z-50 rounded-2xl border border-line bg-surface p-4 text-left font-ui normal-case tracking-normal shadow-[var(--shadow-card)]"
        >
          {column === "date" && <DatePanel onDone={() => setOpen(false)} />}
          {column === "uni" && <UniPanel options={options.unis} />}
          {column === "event" && <EventPanel />}
          {column === "by" && <ByPanel by={options.by} cma={options.cma} />}
        </div>,
        document.body,
      )}
    </>
  );
}

const Small = ({ children }: { children: ReactNode }) => (
  <span className="mb-1 block font-ui text-[10px] font-semibold uppercase tracking-wider text-muted">{children}</span>
);
const pill = "rounded-full px-3.5 py-1.5 font-ui text-xs font-semibold transition-colors disabled:opacity-50";

function DatePanel({ onDone }: { onDone: () => void }) {
  const { current, go } = useColNav();
  const [from, setFrom] = useState(current.from);
  const [to, setTo] = useState(current.to);
  const bad = !!(from && to && from > to);
  return (
    <div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><Small>From</Small>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="filter-input w-full" />
        </label>
        <label className="block"><Small>To</Small>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="filter-input w-full" />
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">Events whose dates overlap this range, across months.</p>
      {bad && <p role="alert" className="mt-1 text-xs text-danger">“From” must be on or before “To”.</p>}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className={`${pill} border border-line text-muted hover:border-accent hover:text-accent`}
          onClick={() => { go({ ...current, from: "", to: "" }); onDone(); }}>Clear</button>
        <button type="button" disabled={bad || (!from && !to)} className={`${pill} bg-accent text-white hover:bg-ink`}
          onClick={() => { go({ ...current, from, to }); onDone(); }}>Apply</button>
      </div>
    </div>
  );
}

function CheckList({ items, selected, onChange, search, label }: {
  items: { value: string; label: string }[]; selected: string[]; onChange: (next: string[]) => void; search: boolean; label: string;
}) {
  const [q, setQ] = useState("");
  const shown = q ? items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase())) : items;
  const sel = new Set(selected.map((s) => s.toLowerCase()));
  const toggle = (v: string) => onChange(sel.has(v.toLowerCase()) ? selected.filter((s) => s.toLowerCase() !== v.toLowerCase()) : [...selected, v]);
  return (
    <div>
      {search && (
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}…`} aria-label={`Search ${label}`} className="filter-input mb-2 w-full" />
      )}
      <div className="mb-2 flex gap-3 text-xs">
        <button type="button" className="font-semibold text-accent hover:underline disabled:opacity-50" disabled={!shown.length}
          onClick={() => onChange([...new Map([...selected, ...shown.map((s) => s.value)].map((v) => [v.toLowerCase(), v])).values()])}>Select all</button>
        <button type="button" className="font-semibold text-muted hover:text-ink disabled:opacity-50" disabled={!selected.length} onClick={() => onChange([])}>Clear</button>
        {selected.length > 0 && <span className="ml-auto text-muted">{selected.length} selected</span>}
      </div>
      <ul className="max-h-60 space-y-0.5 overflow-y-auto pr-1">
        {shown.map((i) => (
          <li key={i.value}>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1 text-sm text-ink hover:bg-canvas">
              <input type="checkbox" checked={sel.has(i.value.toLowerCase())} onChange={() => toggle(i.value)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]" />
              <span className="min-w-0 break-words">{i.label}</span>
            </label>
          </li>
        ))}
        {!shown.length && <li className="px-1.5 py-2 text-xs text-muted">{items.length ? "No match." : `No ${label.toLowerCase()} in these events.`}</li>}
      </ul>
    </div>
  );
}

// The lists keep their own selection while the panel is open, so quick ticks aren't lost while the URL updates.
function UniPanel({ options }: { options: { code: string; name: string }[] }) {
  const { current, go } = useColNav();
  const [sel, setSel] = useState(current.unis);
  return (
    <CheckList label="Universities" search items={options.map((o) => ({ value: o.code, label: o.name }))} selected={sel}
      onChange={(unis) => { setSel(unis); go({ ...current, unis }); }} />
  );
}

function EventPanel() {
  const { current, go } = useColNav();
  const [q, setQ] = useState(current.q);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => go({ ...current, q: q.trim() }, "replace"), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <label className="block"><Small>Event</Small>
      <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, category, type, mode…" className="filter-input w-full" />
      <span className="mt-2 block text-xs text-muted">Matches the event name, category (co / extra curricular), type (Workshop, Hackathon…) and mode (Online / Offline).</span>
    </label>
  );
}

function ByPanel({ by, cma }: { by: string[]; cma: string[] }) {
  const { current, go } = useColNav();
  const [selBy, setBy] = useState(current.by);
  const [selCma, setCma] = useState(current.cma);
  return (
    <div className="grid gap-4">
      <div><Small>Conducted by</Small>
        <CheckList label="Conducted by" search={by.length > 8} items={by.map((v) => ({ value: v, label: v }))} selected={selBy}
          onChange={(next) => { setBy(next); go({ ...current, by: next, cma: selCma }); }} />
      </div>
      <div className="border-t border-line pt-3"><Small>CMA</Small>
        <CheckList label="CMA" search items={cma.map((v) => ({ value: v, label: v }))} selected={selCma}
          onChange={(next) => { setCma(next); go({ ...current, by: selBy, cma: next }); }} />
      </div>
    </div>
  );
}

/** Chips for the active filters + "Clear all filters". */
export function ColumnFilterChips({ chips }: { chips: { key: ColKey; label: string }[] }) {
  const { current, go } = useColNav();
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-canvas px-6 py-3">
      {chips.map((c) => (
        <span key={c.key} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent/40 bg-accent-soft py-1 pl-3 pr-1.5 font-ui text-xs font-medium text-ink">
          <span className="truncate">{c.label}</span>
          <button type="button" aria-label={`Remove filter ${c.label}`} onClick={() => go(withoutColumn(current, c.key))}
            className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-muted hover:bg-white hover:text-accent">✕</button>
        </span>
      ))}
      <ClearAllFilters />
    </div>
  );
}

export function ClearAllFilters({ button = false }: { button?: boolean }) {
  const { go } = useColNav();
  return (
    <button type="button" onClick={() => go(EMPTY_COL_FILTERS)}
      className={button ? `${pill} mt-3 border border-line text-ink hover:border-accent hover:text-accent` : "font-ui text-xs font-semibold text-accent hover:underline"}>
      Clear all filters
    </button>
  );
}
