import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Reveal } from "@/components/ui/Reveal";
import { StatusBadge } from "@/components/Badges";
import { fmtIST } from "@/lib/format";
import { fmtDay } from "@/lib/activity";
import { REPORT_TOTAL } from "@/lib/events";
import { loadArchive, parseArchiveFilters } from "@/lib/archive";

// Admin → Archive (0051): everything dated before the go-live date — hidden from every
// other page, never reminded, never deleted. Full and read-only admins.
const PER = 50;
const STATUSES = ["pending", "in_progress", "published", "blocked", "restricted"];
type SP = { tab?: string; uni?: string; month?: string; status?: string; q?: string; page?: string };

export default async function ArchivePage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: unis }, goLive] = await Promise.all([
    supabase.from("universities").select("id, name, code").order("name"),
    supabase.from("app_settings").select("go_live_date").eq("id", 1).single(),
  ]);
  const f = parseArchiveFilters(sp, new Map((unis ?? []).map((u) => [u.code as string, u.id as string])));
  const page = Math.max(1, Number(sp.page ?? "1") || 1);
  const { rows, total, error } = await loadArchive(supabase, f, PER, (page - 1) * PER);
  const goLiveDate = (goLive.data?.go_live_date as string | null | undefined) ?? null;
  const pages = Math.max(1, Math.ceil(total / PER));
  const qs = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ tab: f.tab, uni: sp.uni, month: f.month ?? undefined, status: f.status ?? undefined, q: f.q ?? undefined, ...over })
      .filter((e): e is [string, string] => !!e[1]));
    return `?${p.toString()}`;
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <Reveal>
        <p className="eyebrow mb-2">Admin · read-only</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">Archive</h1>
        <p className="mt-2 max-w-3xl font-ui text-sm text-muted">
          {goLiveDate ? (
            <>Posts and events dated before the go-live date, <b className="text-ink">{fmtDay(goLiveDate)}</b>. </>
          ) : (
            <>No go-live date is set, so nothing is archived. </>
          )}
          They&apos;re hidden from every other page and count, and never get reminders. Nothing has been deleted — export any of it as
          CSV (opens in Excel). The go-live date is on Admin → Source.
        </p>
      </Reveal>

      <Reveal delay={0.04} className="mt-6">
        <div className="flex flex-wrap items-center gap-2">
          {(["posts", "events"] as const).map((t) => (
            <Link
              key={t}
              href={`?tab=${t}`}
              className={`rounded-full px-4 py-1.5 font-ui text-sm font-semibold ${f.tab === t ? "bg-ink text-white" : "border border-line text-ink hover:border-accent"}`}
            >
              {t === "posts" ? "Posts" : "Events"}
            </Link>
          ))}
        </div>
        <form className="mt-4 flex flex-wrap items-end gap-3" method="get">
          <input type="hidden" name="tab" value={f.tab} />
          <select name="uni" defaultValue={sp.uni ?? ""} className="filter-input">
            <option value="">All universities</option>
            {(unis ?? []).map((u) => (
              <option key={u.id as string} value={u.code as string}>{u.name as string}</option>
            ))}
          </select>
          <input type="month" name="month" defaultValue={f.month ?? ""} className="filter-input" aria-label="Month" />
          {f.tab === "posts" && (
            <select name="status" defaultValue={f.status ?? ""} className="filter-input">
              <option value="">Any status</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
            </select>
          )}
          <input name="q" defaultValue={f.q ?? ""} placeholder={f.tab === "posts" ? "Search message / channel" : "Search title"} className="filter-input" />
          <button className="rounded-full bg-ink px-4 py-2 font-ui text-sm font-semibold text-white hover:bg-accent">Filter</button>
          <a href={`/admin/archive/export${qs({})}`} className="rounded-full border border-line px-4 py-2 font-ui text-sm font-semibold text-ink hover:border-accent">
            Export CSV ({total.toLocaleString("en-IN")})
          </a>
        </form>
      </Reveal>

      <Reveal delay={0.06} className="mt-6">
        <div className="card overflow-x-auto">
          {error ? (
            <p className="p-6 font-ui text-sm text-danger">The archive isn&apos;t available yet ({error}).</p>
          ) : rows.length === 0 ? (
            <p className="p-6 font-ui text-sm text-muted">Nothing archived matches these filters.</p>
          ) : f.tab === "posts" ? (
            <table className="w-full text-left font-ui text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
                <tr><th className="px-4 py-3">Day</th><th className="px-4 py-3">University</th><th className="px-4 py-3">Post</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Message</th></tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {rows.map((r) => (
                  <tr key={String(r.rec.id)}>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{r.rec.publish_at ? fmtIST(String(r.rec.publish_at)) : r.day ? fmtDay(r.day) : "—"}</td>
                    <td className="px-4 py-3">{r.university ?? "—"}</td>
                    <td className="px-4 py-3">{[r.rec.channel, r.rec.content_type].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="px-4 py-3"><StatusBadge status={String(r.rec.execution_status)} /></td>
                    <td className="max-w-md truncate px-4 py-3 text-muted">{String(r.rec.message_content ?? "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left font-ui text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
                <tr><th className="px-4 py-3">Day</th><th className="px-4 py-3">University</th><th className="px-4 py-3">Event</th><th className="px-4 py-3">Report</th><th className="px-4 py-3">Category</th></tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {rows.map((r) => (
                  <tr key={String(r.rec.id)}>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{r.day ? fmtDay(r.day) : String(r.rec.event_date_text ?? "—")}</td>
                    <td className="px-4 py-3">{r.university ?? String(r.rec.university_raw ?? "—")}</td>
                    <td className="px-4 py-3">{String(r.rec.title ?? "—")}</td>
                    <td className="px-4 py-3 text-muted">{Number(r.rec.report_filled ?? 0)}/{REPORT_TOTAL}</td>
                    <td className="px-4 py-3 text-muted">{[r.rec.category, r.rec.subcategory].filter(Boolean).join(" · ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-between font-ui text-sm text-muted">
            <span>Page {page} of {pages} · {total.toLocaleString("en-IN")} archived {f.tab}</span>
            <span className="flex gap-2">
              {page > 1 && <Link href={qs({ page: String(page - 1) })} className="rounded-full border border-line px-3 py-1 hover:border-accent">← Newer</Link>}
              {page < pages && <Link href={qs({ page: String(page + 1) })} className="rounded-full border border-line px-3 py-1 hover:border-accent">Older →</Link>}
            </span>
          </div>
        )}
      </Reveal>
    </div>
  );
}
