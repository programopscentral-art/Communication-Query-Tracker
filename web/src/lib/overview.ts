import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dateWindow, istDateISO } from "@/lib/time";

// Admin Overview — the publish-date filter and the per-university counts, shared by
// the page and its Excel / CSV export so the export always matches the screen.
// IST calendar days, same day boundaries as the Schedule page (lib/time.ts).

export type RangeKey = "today" | "week" | "month" | "last_month" | "custom" | "all";

export const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "custom", label: "Custom range" },
  { value: "all", label: "All" },
];

export const DEFAULT_RANGE: RangeKey = "month";

export type OverviewRange = {
  key: RangeKey;
  /** IST dates, inclusive (null for All). */
  from: string | null;
  to: string | null;
  /** UTC bounds for publish_at (null for All). */
  gte: string | null;
  lt: string | null;
  label: string;
  /** For file names: "2026-11-01_to_2026-11-30" or "all". */
  stamp: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string | null | undefined): s is string =>
  !!s && ISO_DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** YYYY-MM-DD shifted by n days (pure date math, no timezone involved). */
function addDays(d: string, n: number): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
function monthBounds(year: number, month0: number): [string, string] {
  const first = new Date(Date.UTC(year, month0, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(year, month0 + 1, 0)).toISOString().slice(0, 10);
  return [first, last];
}
const fmt = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Reads ?range=…&from=…&to=… (defaults to This month). */
export function parseRange(sp: { range?: string | null; from?: string | null; to?: string | null }, nowMs = Date.now()): OverviewRange {
  const key: RangeKey = RANGE_OPTIONS.some((o) => o.value === sp.range) ? (sp.range as RangeKey) : DEFAULT_RANGE;
  const today = istDateISO(0, nowMs);
  const [y, m] = today.split("-").map(Number);
  let from: string | null = null;
  let to: string | null = null;

  switch (key) {
    case "today":
      from = to = today;
      break;
    case "week": {
      // Monday–Sunday (IST) containing today
      const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
      from = addDays(today, -((dow + 6) % 7));
      to = addDays(from, 6);
      break;
    }
    case "month":
      [from, to] = monthBounds(y, m - 1);
      break;
    case "last_month":
      [from, to] = monthBounds(y, m - 2);
      break;
    case "custom": {
      // Missing / invalid dates: one given → that single day; none → this month (prefills the form)
      const f = validDate(sp.from) ? sp.from : null;
      const t = validDate(sp.to) ? sp.to : null;
      if (f || t) {
        from = f ?? t;
        to = t ?? f;
        if (from! > to!) [from, to] = [to, from];
      } else {
        [from, to] = monthBounds(y, m - 1);
      }
      break;
    }
    case "all":
      break;
  }

  if (!from || !to) return { key, from: null, to: null, gte: null, lt: null, label: "All time", stamp: "all" };
  const preset = RANGE_OPTIONS.find((o) => o.value === key)!.label;
  const span = from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
  return {
    key,
    from,
    to,
    gte: dateWindow(from).gte,
    lt: dateWindow(to).lt,
    label: key === "custom" ? span : `${preset} · ${span}`,
    stamp: `${from}_to_${to}`,
  };
}

/** URL query for a range (what the page and the export links carry). */
export function rangeQuery(r: OverviewRange): string {
  const p = new URLSearchParams({ range: r.key });
  if (r.key === "custom" && r.from && r.to) {
    p.set("from", r.from);
    p.set("to", r.to);
  }
  return p.toString();
}

export type UniRow = {
  university_id: string;
  university: string;
  code: string;
  pending: number;
  in_progress: number;
  published: number;
  blocked: number;
  restricted: number;
  total: number;
  overdue: number;
};

/**
 * Per-university post counts for the range — same definitions as the
 * task_status_by_university view (overdue = pending / in progress and past the
 * publish time). All = the view itself (unchanged). A date range counts posts whose
 * publish time falls in it (posts with no publish time only show under All).
 * Row rules apply as for the view (archived / concealed rows are left out).
 */
export async function loadUniversityCounts(supabase: SupabaseClient, r: OverviewRange): Promise<{ rows: UniRow[]; error?: string }> {
  if (!r.gte || !r.lt) {
    const { data, error } = await supabase.from("task_status_by_university").select("*").order("total", { ascending: false });
    return { rows: (data ?? []) as UniRow[], error: error?.message };
  }

  const { data: unis, error: uErr } = await supabase.from("universities").select("id, name, code").order("name");
  if (uErr) return { rows: [], error: uErr.message };
  const byId = new Map<string, UniRow>(
    (unis ?? []).map((u) => [
      u.id as string,
      { university_id: u.id as string, university: u.name as string, code: u.code as string, pending: 0, in_progress: 0, published: 0, blocked: 0, restricted: 0, total: 0, overdue: 0 },
    ]),
  );

  const now = Date.now();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("tasks")
      .select("id, university_id, execution_status, publish_at")
      .gte("publish_at", r.gte)
      .lt("publish_at", r.lt)
      .order("id")
      .range(from, from + 999);
    if (error) return { rows: [], error: error.message };
    for (const t of data ?? []) {
      const row = byId.get(t.university_id as string);
      if (!row) continue; // same as the view: only posts linked to a university
      const s = t.execution_status as string;
      if (s === "pending" || s === "in_progress" || s === "published" || s === "blocked" || s === "restricted") row[s] += 1;
      row.total += 1;
      if ((s === "pending" || s === "in_progress") && Date.parse(t.publish_at as string) < now) row.overdue += 1;
    }
    if (!data || data.length < 1000) break;
  }

  const rows = [...byId.values()].sort((a, b) => b.total - a.total || a.university.localeCompare(b.university));
  return { rows };
}

/** Failed reminders for posts in the range (All = every failed reminder, as before). */
export async function loadFailedCount(supabase: SupabaseClient, r: OverviewRange): Promise<number> {
  if (!r.gte || !r.lt) {
    const { count } = await supabase.from("reminder_jobs").select("*", { count: "exact", head: true }).eq("status", "failed");
    return count ?? 0;
  }
  const { count } = await supabase
    .from("reminder_jobs")
    .select("id, tasks!inner(publish_at)", { count: "exact", head: true })
    .eq("status", "failed")
    .gte("tasks.publish_at", r.gte)
    .lt("tasks.publish_at", r.lt);
  return count ?? 0;
}

export function sumRows(list: UniRow[]) {
  return list.reduce(
    (a, r) => ({
      pending: a.pending + r.pending,
      in_progress: a.in_progress + r.in_progress,
      published: a.published + r.published,
      blocked: a.blocked + r.blocked,
      overdue: a.overdue + r.overdue,
      total: a.total + r.total,
    }),
    { pending: 0, in_progress: 0, published: 0, blocked: 0, overdue: 0, total: 0 },
  );
}
