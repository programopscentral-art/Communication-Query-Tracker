import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Reveal, RevealGroup } from "@/components/ui/Reveal";
import { StatCard } from "@/components/ui/StatCard";
import { ParamSelect } from "@/components/ParamSelect";
import { UniSelect } from "@/components/UniSelect";
import { ParamMultiSelect } from "@/components/ParamMultiSelect";
import {
  CHANNEL_OPTIONS, STATUS_OPTIONS,
  parseRange, parseFilters, resolveFilters, anyFilter, filtersText, overviewQuery,
  loadUniversityCounts, loadFailedCount, loadCreators, loadCategories, sumRows,
} from "@/lib/overview";

type SP = {
  range?: string; from?: string; to?: string; uni?: string; channel?: string | string[]; category?: string; status?: string; by?: string;
};

export default async function AdminHome({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  const sp = await searchParams;
  const supabase = await createClient();

  // Publish date (IST days; default This month) + university / channels (several) / category / status / created by
  // (default All) — they apply to everything below and to the export (same loader, lib/overview.ts).
  const range = parseRange(sp);
  const [filters, { data: unis }, creators, categories] = await Promise.all([
    resolveFilters(supabase, parseFilters(sp)),
    supabase.from("universities").select("code, name").eq("hidden", false).order("name"), // visible universities only
    loadCreators(supabase),
    loadCategories(supabase),
  ]);
  // a category from an old link that no live post uses any more still shows (as 0) so the dropdown matches the URL
  const categoryOptions = filters.category && !categories.some((c) => c.value === filters.category)
    ? [...categories, { value: filters.category, count: 0 }]
    : categories;
  const [{ rows: list }, failedCount] = await Promise.all([
    loadUniversityCounts(supabase, range, filters),
    loadFailedCount(supabase, range, filters),
  ]);
  const t = sumRows(list);
  const qs = overviewQuery(range, filters);
  // the From / To boxes start on this month (the default range); "Clear filters" shows once anything differs
  const month = parseRange({});
  const changed = anyFilter(filters) || range.from !== month.from || range.to !== month.to;

  const seg = [
    { label: "Published", val: t.published, color: "var(--color-success)" },
    { label: "Pending", val: t.pending, color: "var(--color-warn)" },
    { label: "In Progress", val: t.in_progress, color: "var(--color-info)" },
    { label: "Blocked", val: t.blocked, color: "var(--color-danger)" },
  ];
  const segTotal = seg.reduce((s, x) => s + x.val, 0) || 1;

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <Reveal>
        <p className="eyebrow mb-2">Overview</p>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">
            Communication Command Center
          </h1>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/admin/announcements" className="font-ui text-sm font-semibold text-accent hover:underline">
              Announcement bar →
            </Link>
            <p className="font-ui text-sm text-muted">{list.length} {list.length === 1 ? "university" : "universities"} · live</p>
          </div>
        </div>
      </Reveal>

      {/* filters + export — same filter controls and layout as the Events tab; the export carries every filter */}
      <Reveal delay={0.05} className="mt-6 flex flex-wrap items-center gap-3">
        {/* Publish date: From / To (IST days, inclusive); key forces fresh boxes when the URL changes */}
        <form key={`${range.from}_${range.to}`} className="flex flex-wrap items-center gap-2" action="/admin" method="get">
          <input type="hidden" name="range" value="custom" />
          {filters.uni && <input type="hidden" name="uni" value={filters.uni} />}
          {filters.channels.map((c) => <input key={c} type="hidden" name="channel" value={c} />)}
          {filters.category && <input type="hidden" name="category" value={filters.category} />}
          {filters.status && <input type="hidden" name="status" value={filters.status} />}
          {filters.by && <input type="hidden" name="by" value={filters.by} />}
          <span className="font-ui text-sm text-muted">Publish date</span>
          <input type="date" name="from" defaultValue={range.from ?? ""} aria-label="From date" className="filter-input" />
          <span className="font-ui text-sm text-muted">to</span>
          <input type="date" name="to" defaultValue={range.to ?? ""} aria-label="To date" className="filter-input" />
          <button type="submit" className="rounded-full border border-line px-3.5 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent">
            Apply
          </button>
        </form>
        <UniSelect options={unis ?? []} current={filters.uni ?? ""} />
        <ParamMultiSelect param="channel" label="Channels" options={CHANNEL_OPTIONS} current={filters.channels} allLabel="All channels" noun="channels" />
        <ParamSelect param="category" label="Category" options={[{ value: "", label: "All categories" }, ...categoryOptions.map((c) => ({ value: c.value, label: `${c.value} (${c.count})` }))]} current={filters.category ?? ""} />
        <ParamSelect param="status" label="Status" options={[{ value: "", label: "All statuses" }, ...STATUS_OPTIONS]} current={filters.status ?? ""} />
        <ParamSelect param="by" label="Created by" options={[{ value: "", label: "Everyone" }, ...creators.map((c) => ({ value: c.id, label: c.name }))]} current={filters.by ?? ""} />
        {changed && (
          <Link href="/admin" className="font-ui text-sm text-muted hover:text-ink">Clear filters</Link>
        )}
        <div className="ml-auto flex items-center gap-2">
          <a href={`/admin/overview/export?${qs}&format=xlsx`} className="rounded-full border border-line px-3.5 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent">
            ⬇ Excel ({range.short})
          </a>
          <a href={`/admin/overview/export?${qs}&format=csv`} className="rounded-full border border-line px-3.5 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent">
            ⬇ CSV ({range.short})
          </a>
        </div>
      </Reveal>

      <p className="mt-4 font-ui text-sm text-muted">
        Showing and exporting: <span className="font-semibold text-ink">{range.scope}</span> · {filtersText(filters)} ·{" "}
        <span className="font-semibold text-ink">{t.total.toLocaleString("en-IN")} post{t.total === 1 ? "" : "s"}</span>
      </p>

      {/* stat row */}
      <RevealGroup className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Total" value={t.total} tone="ink" />
        <StatCard label="Pending" value={t.pending} tone="amber" />
        <StatCard label="In Progress" value={t.in_progress} tone="blue" />
        <StatCard label="Overdue" value={t.overdue} tone="red" hint="past publish time" />
        <StatCard label="Blocked" value={t.blocked} tone="red" />
        <StatCard label="Failed pings" value={failedCount} tone="muted" />
      </RevealGroup>

      {/* distribution bar */}
      <Reveal delay={0.1} className="mt-8">
        <div className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-ui text-sm font-semibold text-ink">Status distribution</h2>
            <span className="font-ui text-xs text-muted">{t.total.toLocaleString("en-IN")} tasks</span>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-line-soft">
            {seg.map((s) => (
              <div
                key={s.label}
                style={{ width: `${(s.val / segTotal) * 100}%`, background: s.color }}
                title={`${s.label}: ${s.val}`}
              />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
            {seg.map((s) => (
              <div key={s.label} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                <span className="font-ui text-xs text-muted">
                  {s.label} <span className="font-semibold text-ink">{s.val.toLocaleString("en-IN")}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </Reveal>

      {/* university table */}
      <Reveal delay={0.15} className="mt-8">
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <h2 className="font-ui text-sm font-semibold text-ink">By university</h2>
            <Link href="/admin/tasks" className="font-ui text-xs font-semibold text-accent hover:underline">
              View all tasks →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="bg-canvas text-left font-ui text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-6 py-3">University</th>
                  <th className="px-4 py-3 text-right">Pending</th>
                  <th className="px-4 py-3 text-right">In Progress</th>
                  <th className="px-4 py-3 text-right">Overdue</th>
                  <th className="px-4 py-3 text-right">Blocked</th>
                  <th className="px-4 py-3 text-right">Published</th>
                  <th className="px-6 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {list.map((r) => (
                  <tr key={r.university_id} className="transition-colors hover:bg-canvas">
                    <td className="px-6 py-3 font-medium">
                      <Link href={`/u/${r.code}`} className="text-ink hover:text-accent">
                        {r.university}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.pending}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.in_progress}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${r.overdue ? "font-semibold text-danger" : "text-muted"}`}>
                      {r.overdue}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.blocked}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">{r.published}</td>
                    <td className="px-6 py-3 text-right font-ui font-semibold tabular-nums">{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Reveal>
    </div>
  );
}
