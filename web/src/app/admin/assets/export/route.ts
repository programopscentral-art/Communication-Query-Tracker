import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadAssetTiming, loadDispatches, userNames } from "@/lib/assetQueries";
import {
  ACK_FILTER_LABEL, STATUS_LABEL, ackLabel, fmtDay, inStat, istToday, matchesFilters, shownStatus,
  type AckFilter, type Filters, type StatFilter,
} from "@/lib/assets";

// Admin → Assets → Export CSV: the dispatches matching the screen's filters + status card + Mine / Everyone,
// one row per product. UTF-8 with BOM (Excel), formula guard. Full + read-only admins (row rules decide).
export const dynamic = "force-dynamic";

const HEADERS = [
  "Dispatch ID", "Raised by", "Dispatch date", "From", "University", "Receivers", "Event", "Courier", "Tracking ID",
  "Expected delivery", "Status", "Product", "Category", "Asset tag", "Serial", "Condition", "Qty sent", "Acknowledgement",
  "Qty received", "Confirmed by", "Remarks", "Approved / sent back by",
];
const STATS = new Set<StatFilter>(["all", "not_submitted", "overdue", "submitted", "sentback", "approved", "cancelled"]);

function cell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // formula guard
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const p = req.nextUrl.searchParams;
  const g = (k: string) => (p.get(k) ?? "").slice(0, 200);
  const ack = g("ack") as AckFilter | "";
  const f: Filters = {
    q: g("q"), mine: g("mine") !== "0", uni: g("uni"), cat: g("cat"), product: g("product"), staff: g("staff"),
    from: g("from"), to: g("to"), ack: ack in ACK_FILTER_LABEL ? ack : "",
  };
  const stat = (STATS.has(g("stat") as StatFilter) ? g("stat") : "all") as StatFilter;

  const supabase = await createClient();
  const today = istToday();
  const [loaded, timing] = await Promise.all([loadDispatches(supabase), loadAssetTiming()]);
  const rows = loaded.filter((r) => matchesFilters(r, f, me.id) && inStat(r.d, stat, today, timing));
  const names = await userNames(rows.flatMap((r) => [r.d.ack_by, r.d.reviewed_by]));

  const lines = [HEADERS.map(cell).join(",")];
  for (const r of rows) {
    const d = r.d;
    const reviewed = d.reviewed_by ? `${names.get(d.reviewed_by) ?? "—"} (${d.status === "sentback" ? "sent back" : "approved"})` : "";
    for (const i of r.items) {
      const a = r.acks.get(i.id);
      const showAck = d.status === "submitted" || d.status === "approved" || d.status === "sentback";
      lines.push([
        d.code, r.raiser, fmtDay(d.dispatch_date), d.origin, r.universityName, r.receivers.map((x) => x.name).join(", "), d.event_name,
        d.courier, d.tracking_id, fmtDay(d.expected_delivery), STATUS_LABEL[shownStatus(d, today, timing)],
        i.name, i.category, i.asset_tag, i.serial, i.condition, i.qty,
        ackLabel(showAck ? a : undefined), showAck && a ? a.qty_received : "",
        d.ack_by ? names.get(d.ack_by) ?? "" : "", d.ack_note, reviewed,
      ].map(cell).join(","));
    }
  }
  return new NextResponse(`﻿${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="assets-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
