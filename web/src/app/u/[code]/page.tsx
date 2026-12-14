import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUniversityAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtIST } from "@/lib/format";
import { istWindow, isViewKey, type ViewKey } from "@/lib/time";
import { StatusBadge, PriorityBadge, BatchTag } from "@/components/Badges";
import { getActiveBatches } from "@/lib/activeBatches";
import { Reveal } from "@/components/ui/Reveal";
import { ViewTabs } from "@/components/ViewTabs";
import { STEP_COLUMNS, rolesText, scheduleSummary, type ReminderStep } from "@/lib/reminderSteps";
import { ViewInSheet } from "@/components/ViewInSheet";
import { loadOverdue } from "@/lib/eventQueries";

type Task = {
  id: string;
  team: string | null;
  update_type: string | null;
  category: string | null;
  priority: string | null;
  channel: string | null;
  content_type: string | null;
  publish_at: string | null;
  execution_status: string;
  source_gid: string | null;
  source_row: number | null;
  batches: string[] | null;
  content_edited_at: string | null; // 0063 "Edited"
  channels: string[] | null;        // 0065 (PB-05)
  channels_done: number;
  channel_checklist: boolean;       // only + New posts after 0065
};

export default async function UniversityBoard({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { code } = await params;
  const { view: rawView } = await searchParams;
  const { canEdit } = await requireUniversityAccess(code);
  const view: ViewKey = isViewKey(rawView) ? rawView : "today";
  const supabase = await createClient();

  const { data: uni } = await supabase
    .from("universities")
    .select("id, name, code")
    .eq("code", code)
    .single();
  if (!uni) notFound();

  const { gte, lt } = istWindow(view);
  let q = supabase
    .from("tasks")
    .select("id, team, update_type, category, priority, channel, content_type, publish_at, execution_status, source_gid, source_row, batches, content_edited_at, channels, channels_done, channel_checklist")
    .eq("university_id", uni.id)
    .order("publish_at", { ascending: view !== "yesterday", nullsFirst: false });
  if (gte) q = q.gte("publish_at", gte);
  if (lt) q = q.lt("publish_at", lt);
  if (view === "overdue") q = q.in("execution_status", ["pending", "in_progress"]);

  // schedule + tasks in parallel — one round-trip, not two
  const [{ data: stepRows }, { data }, overdueRows, activeBatches, { data: sentBackRows }] = await Promise.all([
    supabase.from("reminder_steps").select(STEP_COLUMNS).order("position"),
    q.limit(500),
    loadOverdue(supabase, uni.id),
    getActiveBatches(),
    // 0072: reports the Student Engagement team sent back — staff fix and resubmit them.
    supabase
      .from("events")
      .select("id, title, report_review_remarks, report_reviewed_at")
      .eq("university_id", uni.id)
      .eq("report_submit_required", true)
      .eq("report_status", "sent_back")
      .order("report_reviewed_at", { ascending: false })
      .limit(20),
  ]);
  const sentBack = (sentBackRows ?? []) as { id: string; title: string; report_review_remarks: string | null; report_reviewed_at: string | null }[];
  const steps = (stepRows ?? []) as ReminderStep[];
  const tasks = (data ?? []) as Task[];
  const overdueReports = overdueRows.reduce((n, r) => n + r.overdue, 0);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <Reveal>
        <p className="eyebrow mb-2">Your board</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">{uni.name}</h1>
      </Reveal>

      {overdueReports > 0 && (
        <Reveal delay={0.03} className="mt-6">
          <Link
            href={`/u/${code}/events?month=all&status=overdue`}
            className="card flex flex-wrap items-center justify-between gap-3 border-red-200 bg-red-50 px-5 py-4 transition-all hover:-translate-y-0.5"
          >
            <span className="font-ui text-sm text-red-900">
              📋 <b>{overdueReports} event report{overdueReports === 1 ? " is" : "s are"} overdue</b>
              {canEdit ? " — please fill them." : "."}
            </span>
            <span className="font-ui text-sm font-semibold text-red-900">Open event reports →</span>
          </Link>
        </Reveal>
      )}

      {sentBack.length > 0 && (
        <Reveal delay={0.04} className="mt-6">
          <div className="card border-red-200 bg-red-50 px-5 py-4 font-ui text-sm text-red-900">
            <p>
              ↩️ <b>{sentBack.length} event report{sentBack.length === 1 ? " was" : "s were"} sent back</b>
              {canEdit ? " — fix and resubmit." : "."}
            </p>
            <ul className="mt-2 space-y-2">
              {sentBack.map((e) => (
                <li key={e.id}>
                  <Link href={`/u/${code}/events/${e.id}`} className="font-semibold underline-offset-2 hover:underline">
                    {e.title} →
                  </Link>
                  {e.report_reviewed_at && <span className="text-xs text-red-800"> · {fmtIST(e.report_reviewed_at)}</span>}
                  {e.report_review_remarks && (
                    <p className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-ink">{e.report_review_remarks}</p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      )}

      {/* Set centrally on Admin → Teams (migration 0044); the same for every university. */}
      {steps.length > 0 && (
        <Reveal delay={0.05} className="mt-6">
          <details className="card px-5 py-4 font-ui text-sm text-muted">
            <summary className="cursor-pointer">
              <span className="font-semibold text-ink">Reminder schedule:</span> {scheduleSummary(steps)}
            </summary>
            <ul className="mt-2 space-y-1 text-xs">
              {steps
                .filter((s) => s.enabled)
                .map((s) => (
                  <li key={s.key}>
                    <b className="text-ink">{s.label}</b> — {s.minutes} min {s.timing} publish, tags {rolesText(s.roles)}
                    {s.only_ticked ? " (with reminders on)" : ""}
                  </li>
                ))}
              <li className="pt-1">Reminders stop as soon as the post&apos;s status is no longer pending. Set by admins for all universities.</li>
            </ul>
          </details>
        </Reveal>
      )}

      <Reveal delay={0.1} className="mt-8">
        <ViewTabs current={view} />
      </Reveal>

      <div className="mt-6">
        {tasks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
            No tasks in this window — you&apos;re all caught up.
          </p>
        ) : (
          <div className="space-y-2">
            {tasks.map((t) => (
              <div key={t.id} className="group flex items-center gap-2 rounded-xl border border-line bg-surface p-4 transition-all hover:-translate-y-0.5 hover:border-accent hover:shadow-[var(--shadow-card)]">
                  <Link href={`/u/${code}/task/${t.id}`} className="flex min-w-0 flex-1 items-center justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <PriorityBadge priority={t.priority} />
                        <span className="truncate font-ui text-sm font-semibold text-ink">
                          {[t.channel, t.content_type].filter(Boolean).join(" · ") || "Task"}
                        </span>
                      </div>
                      <p className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted">
                        <span className="truncate">{[t.team, t.update_type, t.category].filter(Boolean).join(" / ")}</span>
                        <BatchTag batches={t.batches} active={activeBatches} />
                        {t.content_edited_at && (
                          <span className="shrink-0 rounded-full bg-line-soft px-2 py-0.5 font-ui text-[10px] font-medium text-muted" title="When this post's content was last edited">
                            Edited {fmtIST(t.content_edited_at)}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="ml-3 shrink-0 text-right">
                      <StatusBadge status={t.execution_status} />
                      {t.channel_checklist && (t.channels?.length ?? 0) > 1 && (
                        <p className="mt-1 font-ui text-[11px] font-medium text-muted" title={`${t.channels_done} of ${t.channels!.length} channels done`}>
                          {t.channels_done}/{t.channels!.length} channels
                        </p>
                      )}
                      <p className="mt-1 font-ui text-xs text-muted">{fmtIST(t.publish_at)}</p>
                    </div>
                  </Link>
                  <ViewInSheet compact gid={t.source_gid} row={t.source_row} />
                </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
