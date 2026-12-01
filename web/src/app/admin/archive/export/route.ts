import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { archiveCsv, loadArchive, parseArchiveFilters } from "@/lib/archive";

// CSV (opens in Excel) of the archive with the current filters: every stored field
// of every archived post / event. Full and read-only admins.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  await requireAdmin();
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const supabase = await createClient();
  const { data: unis } = await supabase.from("universities").select("id, code");
  const f = parseArchiveFilters(sp, new Map((unis ?? []).map((u) => [u.code as string, u.id as string])));
  const { rows, error } = await loadArchive(supabase, f, 50000, 0);
  if (error) return new Response(`Export failed: ${error}`, { status: 500 });
  const stamp = [f.tab, sp.uni, f.month, f.status].filter(Boolean).join("_");
  return new Response(archiveCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="pingboard-archive_${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
