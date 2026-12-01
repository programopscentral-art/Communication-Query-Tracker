// Admin → Archive (0051): posts and events dated before the go-live date. They are
// hidden from every page by a database rule; archive_posts() / archive_events()
// (full + read-only admins) are the only way to read them.
import type { SupabaseClient } from "@supabase/supabase-js";

export type ArchiveTab = "posts" | "events";
export type ArchiveFilters = { tab: ArchiveTab; universityId: string | null; month: string | null; status: string | null; q: string | null };
export type ArchiveRow = { rec: Record<string, unknown>; university: string | null; university_code: string | null; day: string | null; total: number };

export function parseArchiveFilters(sp: Record<string, string | undefined>, uniByCode: Map<string, string>): ArchiveFilters {
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : null;
  return {
    tab: sp.tab === "events" ? "events" : "posts",
    universityId: (sp.uni && uniByCode.get(sp.uni)) || null,
    month,
    status: sp.status && /^[a-z_]+$/.test(sp.status) ? sp.status : null,
    q: sp.q?.trim() ? sp.q.trim().slice(0, 100) : null,
  };
}

/** One page of archived rows (or everything, for the export). */
export async function loadArchive(supabase: SupabaseClient, f: ArchiveFilters, limit: number, offset: number) {
  const r =
    f.tab === "events"
      ? await supabase.rpc("archive_events", { p_university: f.universityId, p_month: f.month, p_q: f.q, p_limit: limit, p_offset: offset })
      : await supabase.rpc("archive_posts", { p_university: f.universityId, p_month: f.month, p_status: f.status, p_q: f.q, p_limit: limit, p_offset: offset });
  const rows = (r.data ?? []) as ArchiveRow[];
  return { rows, total: rows[0]?.total ? Number(rows[0].total) : 0, error: r.error?.message ?? null };
}

/** Neutralise spreadsheet formulas in CSV cells (same rule as the Events export). */
const csvSafe = (v: string) => (/^[=+@]/.test(v) || /^-[^\s]/.test(v) ? `'${v}` : v);
const csvCell = (v: unknown) => {
  const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return `"${csvSafe(s).replace(/"/g, '""')}"`;
};

/** Every stored field of every row — nothing is lost — plus university and day first. */
export function archiveCsv(rows: ArchiveRow[]): string {
  const keys: string[] = [];
  for (const r of rows) for (const k of Object.keys(r.rec)) if (!keys.includes(k)) keys.push(k);
  const header = ["university", "university_code", "archive_day", ...keys];
  const lines = rows.map((r) => [r.university, r.university_code, r.day, ...keys.map((k) => r.rec[k])].map(csvCell).join(","));
  return "﻿" + [header.map(csvCell).join(","), ...lines].join("\r\n");
}
