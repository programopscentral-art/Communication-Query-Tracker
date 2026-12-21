import * as XLSX from "xlsx";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { applyEventFilters } from "@/lib/eventQueries";
import { fmtEventDate, periodLabel, reportStatus, REPORT_STATUS_LABEL, REPORT_TOTAL, SUBMIT_REPORT_TOTAL, type ReportRow } from "@/lib/events";
import { fmtIST } from "@/lib/format";
import { ALL_BATCHES } from "@/lib/batches";
import { parseColFilters, hasDate, matchesColFilters, fmtDateRange, type FilterableEvent } from "@/lib/eventColumnFilters";

// Export the Event Reports list (current filters) as Excel or CSV — same column
// layout as the Event Reports sheet, plus report status and a PingBoard link.
// Read-only: full admins and read-only admins may export.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Row = Record<string, unknown> & {
  id: string;
  sheet_key: string | null;
  sheet_seen: Record<string, string | null> | null;
  universities: { name: string; code: string } | null;
};

const COLUMNS: { header: string; width: number; get: (r: Row, appUrl: string, names: Map<string, string>) => string }[] = [
  { header: "Unique Key", width: 10, get: (r) => r.sheet_key ?? r.sheet_seen?.sheet_key_raw ?? "" },
  { header: "Event Date", width: 14, get: (r) => (r.event_date_text as string) ?? fmtEventDate(r.event_date as string) },
  { header: "Campus / University Name", width: 18, get: (r) => r.universities?.name ?? (r.university_raw as string) ?? "" },
  { header: "Conducted by", width: 12, get: (r) => str(r.conducted_by) },
  { header: "CMA Assigned", width: 14, get: (r) => str(r.cma_assigned) },
  { header: "Event Category", width: 18, get: (r) => str(r.category) },
  { header: "Event Subcategory", width: 18, get: (r) => str(r.subcategory) },
  { header: "Event Title", width: 32, get: (r) => str(r.title) },
  { header: "Event Coverage by", width: 14, get: (r) => str(r.coverage) },
  { header: "Event Duration\n(in Days)", width: 12, get: (r) => str(r.duration) },
  { header: "Event Mode\n(Online/Offline)", width: 12, get: (r) => str(r.mode) },
  { header: "Event Description\n(3-4 lines)", width: 50, get: (r) => str(r.description) },
  { header: "No of Registrations", width: 12, get: (r) => str(r.registrations) },
  { header: "No of Participants", width: 12, get: (r) => str(r.participants) },
  { header: "Feedback Response Rate (e.g., 150/200)", width: 16, get: (r) => str(r.feedback_rate) },
  { header: "Average Feedback Rating", width: 12, get: (r) => str(r.avg_rating) },
  { header: "Event Feedback", width: 40, get: (r) => str(r.feedback) },
  { header: "What Went Well / Highlights", width: 40, get: (r) => str(r.highlights) },
  { header: "Suggested Improvements", width: 40, get: (r) => str(r.improvements) },
  { header: "Event Photos Link", width: 30, get: (r) => str(r.photos_link) },
  { header: "Registration Response Report", width: 30, get: (r) => str(r.registration_form_link) },
  { header: "Feedback Response Report", width: 30, get: (r) => str(r.feedback_form_link) },
  { header: "Event Recording (If Online)", width: 24, get: (r) => str(r.recording_link) },
  { header: "Loaded to zoho", width: 12, get: (r) => str(r.zoho_status) },
  { header: "Reviewer comments", width: 30, get: (r) => str(r.admin_comments) },
  { header: "Month", width: 10, get: (r) => periodLabel(r.period as string) },
  // Older events: Report pending / in progress / complete (as before); new events (PB-09, 0068): Not submitted / Submitted
  { header: "Report status", width: 16, get: (r) => REPORT_STATUS_LABEL[reportStatus(r as ReportRow)] },
  { header: `Report fields filled (of ${REPORT_TOTAL})`, width: 12, get: (r) => String(r.report_filled ?? 0) },
  { header: "Source", width: 22, get: (r) => (r.origin === "sheet" ? `Sheet · ${r.source_tab} row ${r.source_row}` : "Added in PingBoard") },
  { header: "PingBoard link", width: 40, get: (r, app) => `${app}/admin/events/${r.id}` },
  // 0036 — empty when not set (new columns are only ever appended after it)
  { header: "Batch", width: 16, get: (r) => batchCell(r.batches as string[] | null) },
  // 0068 (PB-09) — appended at the end so no earlier column moves; empty for older events
  { header: `All report fields filled (of ${SUBMIT_REPORT_TOTAL})`, width: 12, get: (r) => (r.report_submit_required ? String(r.report_fields_filled ?? 0) : "") },
  { header: "Submitted at", width: 20, get: (r) => (r.report_submitted_at ? fmtIST(r.report_submitted_at as string) : "") },
  { header: "Submitted by", width: 20, get: (r, _a, names) => (r.report_submitted_by ? names.get(r.report_submitted_by as string) ?? "" : "") },
  // 0072 (approval) — appended; empty for older events and for reports not submitted yet
  { header: "Approval status", width: 18, get: (r) => approvalCell(r) },
  { header: "Reviewed at", width: 20, get: (r) => (r.report_reviewed_at ? fmtIST(r.report_reviewed_at as string) : "") },
  { header: "Reviewed by", width: 20, get: (r, _a, names) => (r.report_reviewed_by ? names.get(r.report_reviewed_by as string) ?? "" : "") },
  { header: "Review remarks", width: 40, get: (r) => str(r.report_review_remarks) },
  { header: "Times sent back", width: 10, get: (r) => (r.report_submit_required ? String(r.report_send_backs ?? 0) : "") },
];

/** Awaiting approval / Sent back / Approved (new events only; "" otherwise). */
function approvalCell(r: Row): string {
  if (!r.report_submit_required) return "";
  const st = reportStatus(r as ReportRow);
  return st === "submitted" || st === "sent_back" || st === "approved" ? REPORT_STATUS_LABEL[st] : "";
}

/** "All" · "2025, 2026" · "" (same words a sheet cell would use). */
function batchCell(b: string[] | null | undefined): string {
  if (!b || b.length === 0) return "";
  return b.includes(ALL_BATCHES) ? ALL_BATCHES : [...b].sort().join(", ");
}

function str(v: unknown): string {
  return v == null ? "" : String(v);
}

/** Neutralise spreadsheet formulas in CSV cells (=, +, @, or "-" not followed by a space). */
function csvSafe(v: string): string {
  return /^[=+@]/.test(v) || /^-[^\s]/.test(v) ? `'${v}` : v;
}
const csvCell = (v: string) => `"${csvSafe(v).replace(/"/g, '""')}"`;

export async function GET(req: Request) {
  await requireAdmin(); // full or read-only admin — exporting only reads
  const url = new URL(req.url);
  const sp = url.searchParams;
  const format = sp.get("format") === "csv" ? "csv" : "xlsx";
  const supabase = await createClient();

  // Column filters on the Events table (cf_*): the export holds exactly the rows shown. A date range may cross
  // months, so it widens the query to all months (as the page does).
  const cf = parseColFilters(sp);
  const filters = {
    month: hasDate(cf) ? "all" : sp.get("month") || "all",
    missingOnly: sp.get("missing") === "1",
  }; // + the column filters below (the toolbar has only the month; old uni / status / q / zoho params are ignored)

  // page through everything (no 1000-row cap)
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await applyEventFilters(
      supabase
        .from("events")
        .select("*, universities(name, code)")
        .order("period")
        .order("event_date", { ascending: true, nullsFirst: false })
        .order("title")
        .range(from, from + 999),
      filters,
    );
    if (error) return new Response(`Export failed: ${error.message}`, { status: 500 });
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) break;
  }
  rows.splice(0, rows.length, ...rows.filter((r) => matchesColFilters(r as unknown as FilterableEvent, cf)));

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? url.origin).replace(/\/$/, "");
  // Who submitted / reviewed each report (names of the people, read once).
  const submitters = [...new Set(rows.flatMap((r) => [r.report_submitted_by, r.report_reviewed_by] as (string | null)[]).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  for (let i = 0; i < submitters.length; i += 200) {
    const { data } = await supabase.from("app_users").select("id, full_name, email").in("id", submitters.slice(i, i + 200));
    for (const u of data ?? []) names.set(u.id as string, (u.full_name as string | null) ?? (u.email as string | null) ?? "");
  }
  const table = [COLUMNS.map((c) => c.header), ...rows.map((r) => COLUMNS.map((c) => c.get(r, appUrl, names)))];
  const stamp = [hasDate(cf) ? fmtDateRange(cf.from, cf.to).replace(/[^\w]+/g, "-") : filters.month === "all" ? "all-months" : filters.month]
    .filter(Boolean)
    .join("_");
  const filename = `pingboard-events_${stamp}.${format}`;

  if (format === "csv") {
    const body = "﻿" + table.map((line) => line.map(csvCell).join(",")).join("\r\n");
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const ws = XLSX.utils.aoa_to_sheet(table);
  ws["!cols"] = COLUMNS.map((c) => ({ wch: c.width }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, table.length - 1), c: COLUMNS.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Events");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
