import * as XLSX from "xlsx";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// Export the Overview "By university" table as Excel or CSV — the same rows and
// columns the Overview page shows, plus a totals row. Read-only: full admins and
// read-only admins may export.
export const dynamic = "force-dynamic";

type Row = {
  university: string;
  pending: number;
  in_progress: number;
  published: number;
  blocked: number;
  total: number;
  overdue: number;
};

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
  const format = new URL(req.url).searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("task_status_by_university")
    .select("*")
    .order("total", { ascending: false });
  if (error) return new Response(`Export failed: ${error.message}`, { status: 500 });

  const list = (data ?? []) as Row[];
  const totals: Row = list.reduce(
    (a, r) => ({
      university: a.university,
      pending: a.pending + r.pending,
      in_progress: a.in_progress + r.in_progress,
      published: a.published + r.published,
      blocked: a.blocked + r.blocked,
      overdue: a.overdue + r.overdue,
      total: a.total + r.total,
    }),
    { university: "All universities", pending: 0, in_progress: 0, published: 0, blocked: 0, overdue: 0, total: 0 },
  );

  const table = [COLUMNS.map((c) => c.header), ...[...list, totals].map((r) => COLUMNS.map((c) => c.get(r)))];
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const filename = `pingboard-overview_${stamp}.${format}`;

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
