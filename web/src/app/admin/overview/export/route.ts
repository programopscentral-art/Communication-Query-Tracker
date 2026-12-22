import * as XLSX from "xlsx";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { parseRange, parseFilters, resolveFilters, loadUniversityCounts, sumRows, type UniRow } from "@/lib/overview";

// Export the Overview "By university" table as Excel or CSV — the same rows, columns, publish-date
// range and filters (university, channels, category, status, created by) the Overview page shows (same loader,
// lib/overview.ts), plus an "All universities" totals row. Read-only: full admins and read-only admins may export.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Row = Pick<UniRow, "university" | "pending" | "in_progress" | "published" | "blocked" | "total" | "overdue">;

const COLUMNS: { header: string; width: number; get: (r: Row) => string | number }[] = [
  { header: "University", width: 34, get: (r) => r.university },
  { header: "Pending", width: 10, get: (r) => r.pending },
  { header: "In Progress", width: 12, get: (r) => r.in_progress },
  { header: "Overdue", width: 10, get: (r) => r.overdue },
  { header: "Blocked", width: 10, get: (r) => r.blocked },
  { header: "Published", width: 11, get: (r) => r.published },
  { header: "Total", width: 10, get: (r) => r.total },
];

/** Neutralise spreadsheet formulas in CSV cells (=, +, @, or "-" not followed by a space). */
function csvSafe(v: string): string {
  return /^[=+@]/.test(v) || /^-[^\s]/.test(v) ? `'${v}` : v;
}
const csvCell = (v: string | number) => `"${csvSafe(String(v)).replace(/"/g, '""')}"`;

export async function GET(req: Request) {
  await requireAdmin(); // full or read-only admin — exporting only reads
  const sp = new URL(req.url).searchParams;
  const format = sp.get("format") === "csv" ? "csv" : "xlsx";
  const range = parseRange({ range: sp.get("range"), from: sp.get("from"), to: sp.get("to") });
  const supabase = await createClient();
  const filters = await resolveFilters(
    supabase,
    parseFilters({ uni: sp.get("uni"), channel: sp.getAll("channel"), category: sp.get("category"), status: sp.get("status"), by: sp.get("by") }),
  );

  const { rows: list, error } = await loadUniversityCounts(supabase, range, filters);
  if (error) return new Response(`Export failed: ${error}`, { status: 500 });

  const totals: Row = { university: "All universities", ...sumRows(list) };
  const table = [COLUMNS.map((c) => c.header), ...[...list, totals].map((r) => COLUMNS.map((c) => c.get(r)))];
  const filename = `pingboard-overview_${range.stamp}.${format}`;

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
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "By university");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
