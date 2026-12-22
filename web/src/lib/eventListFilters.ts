// Admin → Events: the four toolbar dropdowns next to the month (Date, University, Event type, Conducted by · CMA).
// Pure rules shared by the page and the export route, so the table, the "x of N" count, "Select all" / bulk Zoho
// and the Excel / CSV export always agree. Single values, kept in the URL as cf_date / cf_uni / cf_type / cf_by.
// The options (with counts) come from the selected month's events — the rows the page's query already returns
// (row rules decide: concealed universities never appear). No database change.

import { reportStatus, REPORT_STATUS_LABEL, type ReportRow, type ReportStatus } from "@/lib/events";

export type ListFilters = { date: string; uni: string; type: string; by: string; status: string };
export const LF = { date: "cf_date", uni: "cf_uni", type: "cf_type", by: "cf_by", status: "cf_status" } as const;
export const LF_PARAMS = Object.values(LF) as string[];

export type FilterableEvent = ReportRow & {
  event_date: string | null; event_end_date: string | null; event_last_day: string | null;
  universities: { name: string; code: string } | null;
  subcategory: string | null; conducted_by: string | null; cma_assigned: string | null;
  report_done: boolean; sheet_missing_since: string | null;
};

// ── Report status (the badge in the Report column, + "Overdue" = the red pill) ──
/** Dropdown order: older events (6 key fields), new events (Submit + approval), then Overdue. */
const STATUS_ORDER: ReportStatus[] = ["pending", "partial", "complete", "not_submitted", "submitted", "sent_back", "approved"];
export const STATUS_FILTER_LABEL: Record<string, string> = { ...REPORT_STATUS_LABEL, overdue: "Overdue" };
const STATUS_VALUES = new Set<string>([...STATUS_ORDER, "overdue"]);
/** Same rule as isOverdue() in lib/eventQueries (not done, last day on/before the cutoff, still in the sheet). */
const overdue = (e: FilterableEvent, cutoff: string) =>
  !!cutoff && !e.report_done && !!e.event_last_day && e.event_last_day <= cutoff && !e.sheet_missing_since;

const clean = (s: string | null | undefined, max = 200) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** From a Next.js searchParams object (page) or URLSearchParams (export route). */
export function parseListFilters(src: URLSearchParams | Record<string, string | string[] | undefined>): ListFilters {
  const get = (k: string) => (src instanceof URLSearchParams ? src.get(k) : first(src[k])) ?? "";
  const date = clean(get(LF.date));
  const status = clean(get(LF.status), 30);
  return {
    date: isDay(date) ? date : "", uni: clean(get(LF.uni)), type: clean(get(LF.type)), by: clean(get(LF.by)),
    status: STATUS_VALUES.has(status) ? status : "",
  };
}

export const anyListFilter = (f: ListFilters) => !!(f.date || f.uni || f.type || f.by || f.status);

/** cf_* pairs for a URL (only what is set). */
export function listFilterPairs(f: ListFilters): [string, string][] {
  return (Object.keys(LF) as (keyof ListFilters)[]).filter((k) => f[k]).map((k) => [LF[k], f[k]]);
}

// ── Values per event ────────────────────────────────────────────────────────
const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : null);
/** First and last day of the event (YYYY-MM-DD), or null when it has no readable date. */
export function eventSpan(e: Pick<FilterableEvent, "event_date" | "event_end_date" | "event_last_day">): [string, string] | null {
  const start = day(e.event_date) ?? day(e.event_last_day);
  if (!start) return null;
  const end = day(e.event_end_date) ?? day(e.event_last_day) ?? start;
  return [start, end >= start ? end : start];
}
/** The "Conducted by · CMA" text, as the table shows it ("" when both are empty). */
export const byCma = (e: Pick<FilterableEvent, "conducted_by" | "cma_assigned">) =>
  [clean(e.conducted_by), clean(e.cma_assigned)].filter(Boolean).join(" · ");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** `cutoff` = loadOverdueCutoff() — needed only for the "Overdue" status. */
export function matchesListFilters(e: FilterableEvent, f: ListFilters, cutoff = ""): boolean {
  if (f.status === "overdue" ? !overdue(e, cutoff) : f.status && reportStatus(e) !== f.status) return false;
  if (f.date) {
    const s = eventSpan(e);
    if (!s || f.date < s[0] || f.date > s[1]) return false; // the event's date range includes that date
  }
  if (f.uni && !(e.universities && same(e.universities.code, f.uni))) return false;
  if (f.type && !same(clean(e.subcategory), f.type)) return false;
  if (f.by && !same(byCma(e), f.by)) return false;
  return true;
}

// ── Dropdown options (value, label with count) ───────────────────────────────
export type Opt = { value: string; label: string };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-01" → "01 Dec" (+ year when `withYear`). */
export const fmtOptDay = (d: string, withYear = false) => `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1]}${withYear ? ` ${d.slice(0, 4)}` : ""}`;
const addDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

/** `month` = "YYYY-MM" (dates outside it are left out) or "all". */
export function listFilterOptions(rows: FilterableEvent[], month: string, cutoff = ""): { date: Opt[]; uni: Opt[]; type: Opt[]; by: Opt[]; status: Opt[] } {
  const statuses = new Map<string, number>();
  for (const r of rows) {
    const st = reportStatus(r);
    statuses.set(st, (statuses.get(st) ?? 0) + 1);
    if (overdue(r, cutoff)) statuses.set("overdue", (statuses.get("overdue") ?? 0) + 1);
  }
  const dates = new Map<string, number>();
  const unis = new Map<string, { name: string; n: number }>();
  const types = new Map<string, { label: string; n: number }>();
  const bys = new Map<string, { label: string; n: number }>();
  const inMonth = (d: string) => month === "all" || d.startsWith(month);
  for (const r of rows) {
    const s = eventSpan(r);
    if (s) {
      // every day of the event's range (capped at 62 days, ranges longer than 31 days keep only the start anyway)
      for (let d = s[0], i = 0; d <= s[1] && i < 62; d = addDay(d), i++) if (inMonth(d)) dates.set(d, (dates.get(d) ?? 0) + 1);
    }
    if (r.universities?.code) {
      const u = unis.get(r.universities.code) ?? { name: r.universities.name, n: 0 };
      unis.set(r.universities.code, { ...u, n: u.n + 1 });
    }
    const t = clean(r.subcategory);
    if (t) { const x = types.get(t.toLowerCase()) ?? { label: t, n: 0 }; types.set(t.toLowerCase(), { ...x, n: x.n + 1 }); }
    const b = byCma(r);
    if (b) { const x = bys.get(b.toLowerCase()) ?? { label: b, n: 0 }; bys.set(b.toLowerCase(), { ...x, n: x.n + 1 }); }
  }
  const years = new Set([...dates.keys()].map((d) => d.slice(0, 4)));
  return {
    date: [...dates].sort(([a], [b]) => a.localeCompare(b)).map(([d, n]) => ({ value: d, label: `${fmtOptDay(d, years.size > 1)} (${n})` })),
    uni: [...unis].sort((a, b) => byName(a[1].name, b[1].name)).map(([code, u]) => ({ value: code, label: `${u.name} (${u.n})` })),
    type: [...types.values()].sort((a, b) => byName(a.label, b.label)).map((t) => ({ value: t.label, label: `${t.label} (${t.n})` })),
    by: [...bys.values()].sort((a, b) => byName(a.label, b.label)).map((t) => ({ value: t.label, label: `${t.label} (${t.n})` })),
    status: [...STATUS_ORDER, "overdue"].filter((s) => statuses.get(s))
      .map((s) => ({ value: s, label: `${STATUS_FILTER_LABEL[s]} (${statuses.get(s)})` })),
  };
}

/** "All …" first; a value in the URL that the month no longer has stays selectable (shown with 0). */
export function withAll(all: string, opts: Opt[], current: string, label: (v: string) => string = (v) => v): Opt[] {
  const known = !current || opts.some((o) => same(o.value, current));
  return [{ value: "", label: all }, ...opts, ...(known ? [] : [{ value: current, label: `${label(current)} (0)` }])];
}
