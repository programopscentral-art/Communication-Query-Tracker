import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dateWindow, istDateISO } from "@/lib/time";

// Admin Overview — the publish-date range, the filters (university, channels, category, status, created by) and the
// per-university counts, shared by the page and its Excel / CSV export so the export always matches the
// screen. IST calendar days, same day boundaries as the Schedule page (lib/time.ts). Row rules apply as
// everywhere: archived posts (before go-live) and concealed universities are left out.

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
  /** For the "Showing and exporting" line: "1–31 Dec 2026 (This month)", "5–18 Nov 2026", "all posts since go-live". */
  scope: string;
  /** For the export buttons: "Dec 2026", "5–18 Nov", "all". */
  short: string;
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

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ymd = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return { y, m, d: day };
};
/** "10 Dec 2026", "1–31 Dec 2026", "24 Nov – 7 Dec 2026", "28 Dec 2026 – 3 Jan 2027"; without the year when `year` is false
 *  (a span across two years always shows both). */
export function spanText(from: string, to: string, year = true): string {
  const a = ymd(from), b = ymd(to);
  const y = year ? ` ${b.y}` : "";
  if (from === to) return `${a.d} ${MON[a.m - 1]}${y}`;
  if (a.y !== b.y) return `${a.d} ${MON[a.m - 1]} ${a.y} – ${b.d} ${MON[b.m - 1]} ${b.y}`;
  if (a.m === b.m) return `${a.d}–${b.d} ${MON[a.m - 1]}${y}`;
  return `${a.d} ${MON[a.m - 1]} – ${b.d} ${MON[b.m - 1]}${y}`;
}
/** True when from–to is exactly one calendar month. */
function wholeMonth(from: string, to: string): boolean {
  const a = ymd(from);
  const [f, t] = monthBounds(a.y, a.m - 1);
  return from === f && to === t;
}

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

  if (!from || !to) return { key, from: null, to: null, gte: null, lt: null, scope: "all posts since go-live", short: "all", stamp: "all" };
  const preset = RANGE_OPTIONS.find((o) => o.value === key)!.label;
  const span = spanText(from, to);
  return {
    key,
    from,
    to,
    gte: dateWindow(from).gte,
    lt: dateWindow(to).lt,
    scope: key === "custom" ? span : `${span} (${preset})`,
    short: wholeMonth(from, to) ? `${MON[ymd(from).m - 1]} ${ymd(from).y}` : spanText(from, to, false),
    stamp: `${from}_to_${to}`,
  };
}

// ── filters ──────────────────────────────────────────────────────────────────────────────────────
export const CHANNEL_OPTIONS = ["Student Whatsapp", "Parent Whatsapp", "Student App", "Parent App"];
export const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In progress" },
  { value: "published", label: "Published" },
  { value: "blocked", label: "Blocked" },
  { value: "restricted", label: "Restricted" },
  { value: "overdue", label: "Overdue" },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the URL asks for (?uni=<code>&channel=…&channel=…&category=…&status=…&by=<user id>); invalid values are
 *  ignored ("All"). `channels`: any number of the 4 channels (a post matches if it has ANY of them); old links with
 *  one ?channel= still work. */
export type FilterParams = { uni: string | null; channels: string[]; category: string | null; status: string | null; by: string | null };

type Param = string | string[] | null | undefined;
const one = (v: Param) => (Array.isArray(v) ? v[0] : v) ?? null;
const many = (v: Param) => (Array.isArray(v) ? v : v ? [v] : []);

export function parseFilters(sp: { uni?: Param; channel?: Param; category?: Param; status?: Param; by?: Param }): FilterParams {
  const uni = one(sp.uni)?.trim();
  const category = one(sp.category)?.trim();
  const status = one(sp.status);
  const by = one(sp.by);
  const picked = new Set(many(sp.channel));
  return {
    uni: uni ? uni : null,
    channels: CHANNEL_OPTIONS.filter((c) => picked.has(c)), // list order, no duplicates, unknown values dropped
    category: category ? category.slice(0, 200) : null,
    status: status && STATUS_OPTIONS.some((o) => o.value === status) ? status : null,
    by: by && UUID.test(by) ? by : null,
  };
}

/** Filters resolved against the database: the university (visible ones only) and the creator's name. */
export type OverviewFilters = FilterParams & { universityId: string | null; universityName: string | null; byName: string | null };

export async function resolveFilters(supabase: SupabaseClient, p: FilterParams): Promise<OverviewFilters> {
  const [{ data: u }, { data: who }] = await Promise.all([
    p.uni
      ? supabase.from("universities").select("id, name").eq("code", p.uni).eq("hidden", false).maybeSingle()
      : Promise.resolve({ data: null }),
    p.by ? supabase.from("app_users").select("full_name, email").eq("id", p.by).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    ...p,
    uni: u ? p.uni : null, // unknown / hidden / concealed university → All universities
    universityId: (u?.id as string | undefined) ?? null,
    universityName: (u?.name as string | undefined) ?? null,
    byName: p.by ? ((who?.full_name as string | null) || (who?.email as string | null) || "unknown") : null,
  };
}

export const anyFilter = (f: FilterParams) => !!(f.uni || f.channels.length || f.category || f.status || f.by);

/** "University: NIU · Channels: Student App, Parent App · Category: GRIT · Status: Overdue · Created by: …" — or
 *  "all universities, all channels". */
export function filtersText(f: OverviewFilters): string {
  const bits = [
    f.universityName && `University: ${f.universityName}`,
    f.channels.length && `${f.channels.length === 1 ? "Channel" : "Channels"}: ${f.channels.join(", ")}`,
    f.category && `Category: ${f.category}`,
    f.status && `Status: ${STATUS_OPTIONS.find((o) => o.value === f.status)?.label ?? f.status}`,
    f.by && `Created by: ${f.byName}`,
  ].filter(Boolean);
  return bits.length ? bits.join(" · ") : "all universities, all channels";
}

/** URL query for the range + filters (what the page links and the export links carry). */
export function overviewQuery(r: OverviewRange, f: FilterParams): string {
  const p = new URLSearchParams({ range: r.key });
  if (r.key === "custom" && r.from && r.to) {
    p.set("from", r.from);
    p.set("to", r.to);
  }
  if (f.uni) p.set("uni", f.uni);
  for (const c of f.channels) p.append("channel", c);
  if (f.category) p.set("category", f.category);
  if (f.status) p.set("status", f.status);
  if (f.by) p.set("by", f.by);
  return p.toString();
}

/** Admins who created posts (live posts only, as the row rules show them), for the "Created by" filter. */
export async function loadCreators(supabase: SupabaseClient): Promise<{ id: string; name: string }[]> {
  const { data: admins } = await supabase.from("app_users").select("id, full_name, email").eq("role", "admin");
  const out = await Promise.all(
    (admins ?? []).map(async (a) => {
      const { count } = await supabase.from("tasks").select("id", { count: "exact", head: true }).eq("created_source_by", a.id as string);
      return count ? { id: a.id as string, name: ((a.full_name as string | null) || (a.email as string | null) || "unknown") } : null;
    }),
  );
  return out.filter((x): x is { id: string; name: string } => !!x).sort((a, b) => a.name.localeCompare(b.name));
}

/** Categories that live posts use (archived posts are hidden by the row rules), most used first, with counts — for
 *  the Category filter. Exact values, as stored ("Creator lab" and "Creators lab" are two options). */
export async function loadCategories(supabase: SupabaseClient): Promise<{ value: string; count: number }[]> {
  const counts = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("tasks").select("id, category").not("category", "is", null).order("id").range(from, from + 999);
    if (error) break;
    for (const t of data ?? []) {
      const c = t.category as string | null;
      if (c?.trim()) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    if (!data || data.length < 1000) break;
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

// ── counts ───────────────────────────────────────────────────────────────────────────────────────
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

/** The few filter methods used here (keeps TypeScript from expanding the full query-builder types). */
interface FilterQuery {
  eq(col: string, v: string): FilterQuery;
  in(col: string, v: string[]): FilterQuery;
  lt(col: string, v: string): FilterQuery;
  gte(col: string, v: string): FilterQuery;
  contains(col: string, v: string[]): FilterQuery;
  overlaps(col: string, v: string[]): FilterQuery;
}
/** Adds the range + filters to a tasks query (`prefix` = "tasks." when filtering through an embedded join). */
function applyFilters<T>(query: T, r: OverviewRange, f: OverviewFilters, nowIso: string, prefix = ""): T {
  let q = query as unknown as FilterQuery;
  if (r.gte && r.lt) q = q.gte(`${prefix}publish_at`, r.gte).lt(`${prefix}publish_at`, r.lt);
  if (f.universityId) q = q.eq(`${prefix}university_id`, f.universityId);
  // a post matches if it goes out on ANY ticked channel (a multi-channel post still counts once)
  if (f.channels.length) q = q.overlaps(`${prefix}channels`, f.channels);
  if (f.category) q = q.eq(`${prefix}category`, f.category);
  if (f.by) q = q.eq(`${prefix}created_source_by`, f.by);
  // Overdue = pending or in progress and past the publish time (same as the Overdue card / the view)
  if (f.status === "overdue") q = q.in(`${prefix}execution_status`, ["pending", "in_progress"]).lt(`${prefix}publish_at`, nowIso);
  else if (f.status) q = q.eq(`${prefix}execution_status`, f.status);
  return q as unknown as T;
}

/**
 * Per-university post counts for the range + filters — same definitions as the task_status_by_university
 * view (overdue = pending / in progress and past the publish time). Date All + no filter = the view itself.
 * A date range counts posts whose publish time falls in it. With a university filter only that university's
 * row is listed; otherwise every university (as the view), zeros included.
 */
export async function loadUniversityCounts(supabase: SupabaseClient, r: OverviewRange, f: OverviewFilters): Promise<{ rows: UniRow[]; error?: string }> {
  if (!r.gte && !anyFilter(f)) {
    const { data, error } = await supabase.from("task_status_by_university").select("*").order("total", { ascending: false });
    return { rows: (data ?? []) as UniRow[], error: error?.message };
  }

  let uq = supabase.from("universities").select("id, name, code").order("name");
  if (f.universityId) uq = uq.eq("id", f.universityId);
  const { data: unis, error: uErr } = await uq;
  if (uErr) return { rows: [], error: uErr.message };
  const byId = new Map<string, UniRow>(
    (unis ?? []).map((u) => [
      u.id as string,
      { university_id: u.id as string, university: u.name as string, code: u.code as string, pending: 0, in_progress: 0, published: 0, blocked: 0, restricted: 0, total: 0, overdue: 0 },
    ]),
  );

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await applyFilters(
      supabase.from("tasks").select("id, university_id, execution_status, publish_at"),
      r, f, nowIso,
    )
      .order("id")
      .range(from, from + 999);
    if (error) return { rows: [], error: error.message };
    for (const t of data ?? []) {
      const row = byId.get(t.university_id as string);
      if (!row) continue; // same as the view: only posts linked to a university
      const s = t.execution_status as string;
      if (s === "pending" || s === "in_progress" || s === "published" || s === "blocked" || s === "restricted") row[s] += 1;
      row.total += 1;
      if ((s === "pending" || s === "in_progress") && t.publish_at && Date.parse(t.publish_at as string) < now) row.overdue += 1;
    }
    if (!data || data.length < 1000) break;
  }

  const rows = [...byId.values()].sort((a, b) => b.total - a.total || a.university.localeCompare(b.university));
  return { rows };
}

/** Failed reminders for the posts in the range + filters (date All + no filter = every failed reminder, as before). */
export async function loadFailedCount(supabase: SupabaseClient, r: OverviewRange, f: OverviewFilters): Promise<number> {
  if (!r.gte && !anyFilter(f)) {
    const { count } = await supabase.from("reminder_jobs").select("*", { count: "exact", head: true }).eq("status", "failed");
    return count ?? 0;
  }
  const { count } = await applyFilters(
    supabase.from("reminder_jobs").select("id, tasks!inner(id)", { count: "exact", head: true }).eq("status", "failed"),
    r, f, new Date().toISOString(), "tasks.",
  );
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
