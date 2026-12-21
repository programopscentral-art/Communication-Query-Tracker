import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUniversityAccess, hasAdminAccess, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadAssetTiming, loadDispatches, loadStudentCounts, rowPhotos, signPhotos, toDTOs, universityStaff } from "@/lib/assetQueries";
import { dueDate, fmtDay, isWaiting, itemsSummary, shownStatus, istToday } from "@/lib/assets";
import { StatusPill } from "@/components/assets/AssetBits";
import { StaffDispatch } from "@/components/assets/StaffAssets";

// Staff → Assets (0074): dispatches this person is a ticked receiver of (row rules: not cancelled), at this
// university. Admins looking at a board see the university's dispatches, view only.
export const dynamic = "force-dynamic";

const ORDER: Record<string, number> = { open: 0, sentback: 0, submitted: 1, approved: 2 };

export default async function StaffAssetsPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ d?: string }> }) {
  const { code } = await params;
  const sp = await searchParams;
  const user = await requireUniversityAccess(code);
  const supabase = await createClient();
  const { data: uni } = await supabase.from("universities").select("id, name, code").eq("code", code).single();
  if (!uni) notFound();

  const mine = (r: { receivers: { boa_id: string }[] }) => !!user.boa_id && r.receivers.some((x) => x.boa_id === user.boa_id);
  const [loaded, timing] = await Promise.all([loadDispatches(supabase), loadAssetTiming()]);
  const all = loaded.filter((r) => r.d.university_id === uni.id && r.d.status !== "cancelled");
  // Staff: only their own (the row rules already do this). Admins looking at a board: the university's, view only
  // (they can confirm only dispatches they are ticked on).
  const rows = hasAdminAccess(user) ? all : all.filter(mine);
  rows.sort((a, b) => (ORDER[a.d.status] ?? 3) - (ORDER[b.d.status] ?? 3) || dueDate(a.d, timing).localeCompare(dueDate(b.d, timing)));
  const today = istToday();
  const waitingMine = rows.filter((r) => isWaiting(r.d) && mine(r)).length;

  const selected = sp.d ? rows.find((r) => r.d.id === sp.d) : undefined;
  if (selected) {
    const staffByUni = await universityStaff(supabase, [uni.id]);
    const [dto] = await toDTOs(supabase, [selected], staffByUni);
    const urls = await signPhotos(rowPhotos(selected));
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <Link href={`/u/${code}/assets`} className="font-ui text-sm font-semibold text-muted hover:text-ink">← All dispatches</Link>
        <StaffDispatch row={dto} urls={urls} canAck={user.canEdit && mine(selected) && isWaiting(selected.d)}
          canMark={user.canEdit && mine(selected) && !isFullAdmin(user)} asAdmin={hasAdminAccess(user) && !mine(selected)} timing={timing} />
      </div>
    );
  }

  const studentCounts = await loadStudentCounts(supabase, rows.map((r) => r.d.id));
  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <p className="eyebrow mb-2">{uni.name}</p>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">Assets</h1>
      <p className="mt-2 font-ui text-sm text-muted">
        {waitingMine ? `${waitingMine} dispatch${waitingMine === 1 ? "" : "es"} need${waitingMine === 1 ? "s" : ""} you to confirm what arrived.` : "Nothing to confirm right now."}
      </p>

      <div className="mt-6 space-y-2">
        {!rows.length && (
          <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">No dispatches for you yet.</p>
        )}
        {rows.map((r) => {
          const s = shownStatus(r.d, today, timing);
          const meta = [r.d.code, r.d.courier, r.d.event_name].filter(Boolean).join(" / ");
          return (
            <Link key={r.d.id} href={`/u/${code}/assets?d=${r.d.id}`}
              className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 transition-all hover:-translate-y-0.5 hover:border-accent hover:shadow-[var(--shadow-card)]">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-full bg-line-soft px-2 py-0.5 font-ui text-[11px] font-medium text-muted">{r.items.length} item{r.items.length === 1 ? "" : "s"}</span>
                  <span className="truncate font-ui text-sm font-semibold text-ink">{itemsSummary(r.items)}</span>
                </div>
                <p className="mt-1 flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="truncate">{meta}</span>
                  <span className="shrink-0 rounded-full bg-line-soft px-2 py-0.5 font-ui text-[10px] font-medium text-muted">Expected {fmtDay(r.d.expected_delivery)}</span>
                  {(() => {
                    const c = studentCounts.get(r.d.id);
                    return c?.total ? <span className="shrink-0 rounded-full bg-line-soft px-2 py-0.5 font-ui text-[10px] font-medium text-muted">Students {c.given.toLocaleString("en-IN")}/{c.total.toLocaleString("en-IN")} given</span> : null;
                  })()}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <StatusPill s={s} />
                <p className="mt-1 font-ui text-xs text-muted">{isWaiting(r.d) ? `Due ${fmtDay(dueDate(r.d, timing))}` : `Sent ${fmtDay(r.d.dispatch_date)}`}</p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
