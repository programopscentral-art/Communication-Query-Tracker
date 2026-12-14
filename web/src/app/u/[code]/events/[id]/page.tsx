import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUniversityAccess, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Reveal } from "@/components/ui/Reveal";
import { ReportBadge, ReportMeter, DetailsCard, EventWhen } from "@/components/events/EventBits";
import { getActiveBatches } from "@/lib/activeBatches";
import { EventReportForm } from "@/components/events/EventForms";
import { periodLabel, REPORT_TOTAL, SUBMIT_REPORT_TOTAL, DESCRIPTION_FIELD, usesSubmit } from "@/lib/events";
import { fmtIST } from "@/lib/format";

export default async function UniversityEvent({ params }: { params: Promise<{ code: string; id: string }> }) {
  const { code, id } = await params;
  const access = await requireUniversityAccess(code);
  const { canEdit } = access;
  const supabase = await createClient();

  const { data: ev } = await supabase.from("events").select("*, universities(name, code)").eq("id", id).maybeSingle();
  if (!ev) notFound();
  const uni = ev.universities as { name: string; code: string } | null;
  // an event is always viewed under its own university (edit rights are per-university)
  if (uni && uni.code !== code) redirect(`/u/${uni.code}/events/${id}`);
  if (!uni) notFound();
  // PB-09 (0068): only events flagged by the database (new events) have the Submit step.
  const submitFlow = usesSubmit(ev);
  // Who submitted (the staff member's name; staff can read their colleagues' names on their own board).
  let submittedBy: string | null = null;
  if (ev.report_submitted_by) {
    const { data: who } = await supabase.from("app_users").select("full_name, email").eq("id", ev.report_submitted_by).maybeSingle();
    submittedBy = (who?.full_name as string | null) ?? (who?.email as string | null) ?? null;
  }
  // 0072: the last Approve / Send back. The approver is a Student Engagement admin; if their name isn't readable
  // here, say "the Student Engagement team".
  let reviewedBy: string | null = null;
  if (ev.report_reviewed_by) {
    const { data: who } = await supabase.from("app_users").select("full_name, email").eq("id", ev.report_reviewed_by).maybeSingle();
    reviewedBy = (who?.full_name as string | null) ?? (who?.email as string | null) ?? "the Student Engagement team";
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Reveal>
        <Link href={`/u/${code}/events?month=${String(ev.period).slice(0, 7)}`} className="font-ui text-sm text-accent hover:underline">
          ← Events · {periodLabel(ev.period)}
        </Link>
        <p className="eyebrow mb-1 mt-3"><EventWhen date={ev.event_date} end={ev.event_end_date} text={ev.event_date_text} /></p>
        <h1 className="break-words font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">{ev.title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ReportBadge ev={ev} />
          <ReportMeter ev={ev} />
          {ev.report_submitted_at ? (
            <span className="font-ui text-xs text-muted">Submitted {fmtIST(ev.report_submitted_at)}{submittedBy ? ` by ${submittedBy}` : ""}</span>
          ) : (
            ev.report_updated_at && <span className="font-ui text-xs text-muted">Last updated {fmtIST(ev.report_updated_at)}</span>
          )}
        </div>
      </Reveal>

      <Reveal delay={0.05} className="mt-6">
        <div className="card space-y-4 p-6">
          <p className="font-ui text-xs font-semibold uppercase tracking-wider text-muted">Event details · from the Student Engagement team</p>
          <DetailsCard event={ev} universityName={uni.name} activeBatches={await getActiveBatches()} />
          {ev.admin_comments && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 font-ui text-sm text-amber-900">
              <b>Note from the Student Engagement team:</b> {ev.admin_comments}
            </p>
          )}
        </div>
      </Reveal>

      <Reveal delay={0.08} className="mt-8">
        <h2 className="mb-1 font-ui text-sm font-semibold text-ink">Your event report</h2>
        <p className="mb-3 font-ui text-xs text-muted">
          {submitFlow ? (
            <>
              Fill all {SUBMIT_REPORT_TOTAL} fields after the event, then submit. Write <b className="text-ink">NA</b> for anything
              that doesn&apos;t apply. Once submitted, the report goes to the Student Engagement team for approval and is locked. If
              they send it back, their remarks show here — fix the report and press Resubmit.
            </>
          ) : (
            <>
              Fill these after the event. The {REPORT_TOTAL} key fields (registrations, participants, feedback, highlights,
              improvements, photos) make the report complete.
            </>
          )}
        </p>
        {/* Read-only: written by the Student Engagement team. */}
        <div className="card mb-4 p-6">
          <p className="font-ui text-xs font-semibold uppercase tracking-wider text-muted">
            {DESCRIPTION_FIELD.label} · from the Student Engagement team
          </p>
          <p className="mt-2 whitespace-pre-line break-words text-sm text-ink">
            {ev.description || <span className="text-muted">Not added yet.</span>}
          </p>
        </div>
        <EventReportForm
          event={ev}
          mode={!canEdit ? "view" : isFullAdmin(access) ? "admin" : submitFlow ? "staff" : "legacy"}
          submittedBy={submittedBy}
          review={ev.report_reviewed_at ? { by: reviewedBy, at: fmtIST(ev.report_reviewed_at), remarks: ev.report_review_remarks } : undefined}
        />
      </Reveal>
    </div>
  );
}
