// Admin → Events: column filters on the event table (Date, University, Event, Conducted by · CMA).
// Pure rules shared by the page (server), the filter panels (browser) and the export route, so the table, the
// count, "Select all" / bulk Zoho and the Excel / CSV export always agree. Kept in the URL as cf_* params
// (repeated params for lists, so values containing commas are safe). No database change: the rows are the ones
// the page's existing query already returns (row rules decide — concealed universities never appear).

export type ColFilters = { from: string; to: string; unis: string[]; q: string; by: string[]; cma: string[] };
export type ColKey = "date" | "uni" | "event" | "by" | "cma";

export const CF = { from: "cf_from", to: "cf_to", uni: "cf_uni", q: "cf_q", by: "cf_by", cma: "cf_cma" } as const;
const ALL_KEYS = Object.values(CF) as string[];
export const EMPTY_COL_FILTERS: ColFilters = { from: "", to: "", unis: [], q: "", by: [], cma: [] };

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const clean = (s: string | null | undefined, max = 200) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const uniqList = (xs: string[]) => [...new Map(xs.map((x) => clean(x)).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].slice(0, 200);

type Getter = { get: (k: string) => string | null; getAll: (k: string) => string[] };

/** From URLSearchParams (browser, export route) or a Next.js searchParams object (page). */
export function parseColFilters(src: Getter | Record<string, string | string[] | undefined>): ColFilters {
  const g: Getter = "getAll" in src && typeof src.getAll === "function"
    ? (src as Getter)
    : {
        get: (k) => { const v = (src as Record<string, string | string[] | undefined>)[k]; return Array.isArray(v) ? v[0] ?? null : v ?? null; },
        getAll: (k) => { const v = (src as Record<string, string | string[] | undefined>)[k]; return v == null ? [] : Array.isArray(v) ? v : [v]; },
      };
  let from = clean(g.get(CF.from)), to = clean(g.get(CF.to));
  if (!isDay(from)) from = "";
  if (!isDay(to)) to = "";
  if (from && to && from > to) [from, to] = [to, from];
  return {
    from, to,
    unis: uniqList(g.getAll(CF.uni)),
    q: clean(g.get(CF.q), 100),
    by: uniqList(g.getAll(CF.by)),
    cma: uniqList(g.getAll(CF.cma)),
  };
}

export const hasDate = (f: ColFilters) => !!(f.from || f.to);
export function activeColumns(f: ColFilters): Record<"date" | "uni" | "event" | "by", boolean> {
  return { date: hasDate(f), uni: f.unis.length > 0, event: !!f.q, by: f.by.length > 0 || f.cma.length > 0 };
}
export const anyColFilter = (f: ColFilters) => Object.values(activeColumns(f)).some(Boolean);

/** cf_* pairs for a URL (only what is set). */
export function colFilterPairs(f: ColFilters): [string, string][] {
  const out: [string, string][] = [];
  if (f.from) out.push([CF.from, f.from]);
  if (f.to) out.push([CF.to, f.to]);
  for (const u of f.unis) out.push([CF.uni, u]);
  if (f.q) out.push([CF.q, f.q]);
  for (const b of f.by) out.push([CF.by, b]);
  for (const c of f.cma) out.push([CF.cma, c]);
  return out;
}

/** The current URL's params with the cf_* ones replaced by `f` (every other param kept). */
export function withColFilters(current: string, f: ColFilters): string {
  const p = new URLSearchParams(current);
  for (const k of ALL_KEYS) p.delete(k);
  for (const [k, v] of colFilterPairs(f)) p.append(k, v);
  return p.toString();
}

/** Clear one column's filter. */
export function withoutColumn(f: ColFilters, k: ColKey): ColFilters {
  switch (k) {
    case "date": return { ...f, from: "", to: "" };
    case "uni": return { ...f, unis: [] };
    case "event": return { ...f, q: "" };
    case "by": return { ...f, by: [] };
    case "cma": return { ...f, cma: [] };
  }
}

// ── Matching ─────────────────────────────────────────────────────────────────
export type FilterableEvent = {
  event_date: string | null; event_end_date: string | null; event_last_day: string | null;
  universities: { name: string; code: string } | null;
  title: string | null; category: string | null; subcategory: string | null; mode: string | null;
  conducted_by: string | null; cma_assigned: string | null;
};

const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : null);
const lc = (s: string | null | undefined) => clean(s).toLowerCase();

/** Does the event's date range (start … end / last day) overlap [from, to]? An event 01–02 Dec matches From 02 Dec. */
export function overlapsRange(e: Pick<FilterableEvent, "event_date" | "event_end_date" | "event_last_day">, from: string, to: string): boolean {
  const start = day(e.event_date) ?? day(e.event_last_day);
  if (!start) return false; // no readable date → can't be in a date range
  const end = day(e.event_end_date) ?? day(e.event_last_day) ?? start;
  return (!to || start <= to) && (!from || (end >= start ? end : start) >= from);
}

export function matchesColFilters(e: FilterableEvent, f: ColFilters): boolean {
  if (hasDate(f) && !overlapsRange(e, f.from, f.to)) return false;
  if (f.unis.length && !(e.universities && f.unis.some((u) => u.toLowerCase() === e.universities!.code.toLowerCase()))) return false;
  if (f.q) {
    const hay = [e.title, e.category, e.subcategory, e.mode].map(lc).join(" ");
    if (!lc(f.q).split(" ").every((w) => hay.includes(w))) return false;
  }
  if (f.by.length && !f.by.some((b) => lc(b) === lc(e.conducted_by))) return false;
  if (f.cma.length && !f.cma.some((c) => lc(c) === lc(e.cma_assigned))) return false;
  return true;
}

// ── Panel options (from the rows before the column filters) ─────────────────
export type ColOptions = { unis: { code: string; name: string }[]; by: string[]; cma: string[] };

export function colOptions(rows: FilterableEvent[]): ColOptions {
  const unis = new Map<string, string>();
  const by = new Map<string, string>(), cma = new Map<string, string>();
  for (const r of rows) {
    if (r.universities?.code) unis.set(r.universities.code, r.universities.name);
    const b = clean(r.conducted_by), c = clean(r.cma_assigned);
    if (b && !by.has(b.toLowerCase())) by.set(b.toLowerCase(), b);
    if (c && !cma.has(c.toLowerCase())) cma.set(c.toLowerCase(), c);
  }
  const sort = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
  return {
    unis: [...unis].map(([code, name]) => ({ code, name })).sort((a, b) => sort(a.name, b.name)),
    by: [...by.values()].sort(sort),
    cma: [...cma.values()].sort(sort),
  };
}

// ── Chips ────────────────────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (d: string) => `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** "01–05 Dec", "28 Nov–05 Dec", "28 Dec 2026–03 Jan 2027", "From 02 Dec", "Until 05 Dec". */
export function fmtDateRange(from: string, to: string): string {
  if (from && to) {
    if (from.slice(0, 4) !== to.slice(0, 4)) return `${dm(from)} ${from.slice(0, 4)}–${dm(to)} ${to.slice(0, 4)}`;
    if (from.slice(0, 7) === to.slice(0, 7)) return from === to ? dm(from) : `${from.slice(8, 10)}–${dm(to)}`;
    return `${dm(from)}–${dm(to)}`;
  }
  return from ? `From ${dm(from)}` : to ? `Until ${dm(to)}` : "";
}

const few = (xs: string[]) => (xs.length <= 3 ? xs.join(", ") : `${xs.slice(0, 3).join(", ")} +${xs.length - 3} more`);

export function colFilterChips(f: ColFilters, uniName: (code: string) => string | undefined): { key: ColKey; label: string }[] {
  const out: { key: ColKey; label: string }[] = [];
  if (hasDate(f)) out.push({ key: "date", label: `Date: ${fmtDateRange(f.from, f.to)}` });
  if (f.unis.length) out.push({ key: "uni", label: `University: ${few(f.unis.map((c) => uniName(c) ?? c))}` });
  if (f.q) out.push({ key: "event", label: `Event: “${f.q}”` });
  if (f.by.length) out.push({ key: "by", label: `Conducted by: ${few(f.by)}` });
  if (f.cma.length) out.push({ key: "cma", label: `CMA: ${few(f.cma)}` });
  return out;
}
