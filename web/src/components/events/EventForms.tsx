"use client";

import { useActionState, useEffect, useState, startTransition, type FormEvent } from "react";
import { beforeGoLive, goLiveEventMessage } from "@/lib/goLive";
import { Toast, useToast } from "@/components/assets/AssetBits";
import {
  createEvents,
  updateEventDetails,
  saveEventReport,
  deleteEvent,
  mapCampusName,
  syncEventsNow,
  saveNudgeSettings,
  runNudgesNow,
  sendEventReportNow,
  bulkSetZoho,
  reviewEventReport,
  type EventFormState,
  type EventSyncState,
} from "@/app/events-actions";
import { DETAIL_FIELDS, TRACKING_FIELDS, STAFF_REPORT_FIELDS, DESCRIPTION_FIELD, REVIEW_REMARKS_MAX, isFilled, type FieldDef } from "@/lib/events";
import { isLinkOrNA, LINK_MESSAGE } from "@/lib/links";
import { UniversityMultiSelect } from "@/components/UniversityMultiSelect";
import type { PickGroup } from "@/lib/groupPick";
import { BatchMultiSelect } from "@/components/BatchMultiSelect";
import { LinkInput } from "@/components/LinkInput";

type Opt = { value: string; label: string };
type Vals = Record<string, string | null | undefined>;

/** Submit without React's automatic form reset, so what was typed is never lost
 *  (e.g. a long report that fails validation). */
const keepValues = (action: (fd: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  startTransition(() => action(fd));
};

function Msg({ state }: { state: EventFormState }) {
  if (!state.message) return null;
  return (
    <p
      role={state.tone === "error" ? "alert" : "status"}
      className={`rounded-xl border px-4 py-2.5 font-ui text-sm ${
        state.tone === "error" ? "border-danger/40 bg-red-50 text-danger" : "border-green-200 bg-green-50 text-success"
      }`}
    >
      {state.message}
    </p>
  );
}

function Label({ f, children }: { f: { label: string; hint?: string }; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">
        {f.label}
        {f.hint && <span className="ml-1 normal-case tracking-normal text-muted/80">· {f.hint}</span>}
      </span>
      {children}
    </label>
  );
}

function FieldInput({ f, value, options, disabled, strictLink, linkError }: { f: FieldDef; value?: string | null; options?: string[]; disabled?: boolean; strictLink?: boolean; linkError?: boolean }) {
  if (f.kind === "textarea") {
    return <textarea name={f.key} defaultValue={value ?? ""} rows={3} disabled={disabled} className="filter-input w-full" />;
  }
  if (f.kind === "link") {
    return <LinkInput name={f.key} defaultValue={value} disabled={disabled} placeholder="https://… or NA" strict={strictLink} showError={linkError} openable />;
  }
  const listId = f.kind === "choice" && options?.length ? `opts-${f.key}` : undefined;
  return (
    <>
      <input
        name={f.key}
        defaultValue={value ?? ""}
        list={listId}
        disabled={disabled}
        placeholder={f.hint ?? ""}
        className="filter-input w-full"
      />
      {listId && (
        <datalist id={listId}>
          {options!.map((o) => <option key={o} value={o} />)}
        </datalist>
      )}
    </>
  );
}

/** Event details — create (multi-university) or edit (single). Full admins only. */
export function EventDetailsForm({
  mode,
  event,
  universities,
  groups,
  options,
  batchOptions,
  goLive,
}: {
  mode: "create" | "edit";
  event?: Vals & { id: string };
  universities: Opt[];
  options: Record<string, string[]>;
  /** The shared ref_batch list (same as ＋New posts). */
  batchOptions: Opt[];
  /** University groups for the create form (0069). */
  groups?: PickGroup[];
  /** Go-live date (0051) — create refuses a start date before it (the event would be archived on arrival). */
  goLive?: string | null;
}) {
  const [state, action, pending] = useActionState<EventFormState, FormData>(
    mode === "create" ? createEvents : updateEventDetails,
    {},
  );
  const { toast, show, clear } = useToast();
  const [dateError, setDateError] = useState<string | null>(null);
  const checkDate = (v: string) => (mode === "create" && goLive && beforeGoLive(v, goLive) ? goLiveEventMessage(goLive) : null);
  // The server's refusal (e.g. a page opened before the go-live date changed) shows the same way: next to the date
  // until the date is changed, and as a toast until closed (7 s).
  const server = state.tone === "error" && state.message?.startsWith("Events dated before the go-live date") ? { at: state.at ?? 0, text: state.message } : null;
  const [editedAt, setEditedAt] = useState(0);
  const [toastClosedAt, setToastClosedAt] = useState(0);
  const shownDateError = dateError ?? (server && server.at !== editedAt ? server.text : null);
  const serverToast = server && server.at !== toastClosedAt ? { tone: "error" as const, text: server.text, n: server.at } : null;
  useEffect(() => {
    if (!server) return;
    const id = setTimeout(() => setToastClosedAt(server.at), 7000);
    return () => clearTimeout(id);
  }, [server?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const problem = checkDate(String(new FormData(e.currentTarget).get("event_date") ?? ""));
    if (problem) { e.preventDefault(); setDateError(problem); show("error", problem); return; }
    keepValues(action)(e);
  };
  return (
    <form onSubmit={submit} className="card space-y-5 p-6 sm:p-8">
      {event && <input type="hidden" name="id" value={event.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label f={{ label: "Event title *" }}>
            <input name="title" required defaultValue={event?.title ?? ""} className="filter-input w-full" />
          </Label>
        </div>
        <div className="sm:col-span-2">
          {mode === "create" ? (
            <Label f={{ label: "University / campus * (one event is created per university)" }}>
              <UniversityMultiSelect options={universities} groups={groups} />
            </Label>
          ) : (
            <Label f={{ label: "University / campus" }}>
              <select name="university_id" defaultValue={event?.university_id ?? ""} className="filter-input w-full">
                <option value="">— not linked —</option>
                {universities.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            </Label>
          )}
        </div>
        <div className="sm:col-span-2">
          {/* not a <label>: the picker has its own checkboxes and buttons */}
          <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">
            {mode === "create" ? "Batches (optional — every selected university gets the same batches)" : "Batches (optional)"}
          </span>
          <BatchMultiSelect options={batchOptions} defaultValue={(event?.batches as unknown as string[] | null | undefined) ?? null} />
        </div>
        <Label f={{ label: mode === "create" ? "Event date *" : "Event date" }}>
          <input type="date" name="event_date" required={mode === "create"} defaultValue={event?.event_date ?? ""} className="filter-input w-full"
            aria-invalid={!!shownDateError} onChange={(e) => { setDateError(checkDate(e.target.value)); setEditedAt(state.at ?? 0); }} />
          {shownDateError && <span role="alert" className="mt-1 block font-ui text-xs text-danger">{shownDateError}</span>}
        </Label>
        <Label f={{ label: "End date", hint: "multi-day events" }}>
          <input type="date" name="event_end_date" defaultValue={event?.event_end_date ?? ""} className="filter-input w-full" />
        </Label>
        {/* "Event coverage by" is not asked on the New event form (saved empty); it stays on the edit form. */}
        {DETAIL_FIELDS.filter((f) => mode === "edit" || f.key !== "coverage").map((f) => (
          <Label key={f.key} f={f}>
            <FieldInput f={f} value={event?.[f.key]} options={options[f.key]} />
          </Label>
        ))}
        {/* Written by the admin; staff see it read-only. Required when creating (same text for every university). */}
        <div className="sm:col-span-2">
          <Label f={{ ...DESCRIPTION_FIELD, label: mode === "create" ? `${DESCRIPTION_FIELD.label} *` : DESCRIPTION_FIELD.label }}>
            <textarea
              name="description"
              required={mode === "create"}
              defaultValue={event?.description ?? ""}
              rows={3}
              className="filter-input w-full"
            />
          </Label>
        </div>
      </div>
      <div className="grid gap-4 rounded-xl border border-dashed border-line bg-canvas p-4 sm:grid-cols-2">
        {/* "Loaded to Zoho" is set later (event page / bulk bar), not when creating. */}
        {TRACKING_FIELDS.filter((f) => mode === "edit" || f.key !== "zoho_status").map((f) => (
          <div key={f.key} className={f.kind === "textarea" ? "sm:col-span-2" : ""}>
            <Label f={f}>
              <FieldInput f={f} value={event?.[f.key]} options={options[f.key]} />
            </Label>
          </div>
        ))}
      </div>
      <Msg state={state} />
      <button
        disabled={pending}
        className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5 disabled:opacity-60"
      >
        {pending ? "Saving…" : mode === "create" ? "Create event" : "Save details"}
      </button>
      {mode === "create" && (
        <p className="font-ui text-xs text-muted">
          The report fields (registrations, participants, feedback, photos…) are filled by the university&apos;s staff.
        </p>
      )}
      <Toast t={toast ?? serverToast} onClose={() => { clear(); if (server) setToastClosedAt(server.at); }} />
    </form>
  );
}

const FILL_TO_SUBMIT = "Fill this to submit";

/** The last Approve / Send back (0072), ready to show: who, when (already formatted), remarks. */
export type ReviewInfo = { by?: string | null; at?: string | null; remarks?: string | null };

/** The event report.
 *  • staff — NEW events only (PB-09, 0068: events.report_submit_required): every field is mandatory ("NA" / "N/A"
 *    counts) and there are no drafts — the only button is Submit. Missing fields are highlighted ("Fill this to
 *    submit") and listed at the top. After submit it's locked while it awaits approval (0072); approved = locked for
 *    good; sent back = open again with the approver's remarks, and the button is Resubmit.
 *  • legacy — staff on OLDER events: exactly as before (Save anytime, 6 key fields make it complete).
 *  • admin (full admins): Save anytime, no mandatory rule, in any approval state.
 *  • view: read-only. */
export function EventReportForm({
  event,
  mode,
  submittedBy,
  review,
}: {
  event: Vals & { id: string };
  mode: "staff" | "legacy" | "admin" | "view";
  submittedBy?: string | null;
  review?: ReviewInfo;
}) {
  const [state, action, pending] = useActionState<EventFormState, FormData>(saveEventReport, {});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const submitFlow = (event as Record<string, unknown>).report_submit_required === true;
  const status = submitFlow ? String(event.report_status ?? "not_submitted") : "";
  const awaiting = status === "submitted";
  const approved = status === "approved";
  const sentBack = status === "sent_back";
  const staffLocked = mode === "staff" && (awaiting || approved);
  const editable = mode === "admin" || mode === "legacy" || (mode === "staff" && !staffLocked);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (mode === "staff") {
      const found: Record<string, string> = {};
      for (const f of STAFF_REPORT_FIELDS) {
        const v = String(fd.get(f.key) ?? "");
        if (!isFilled(v)) found[f.key] = FILL_TO_SUBMIT;
        else if (f.kind === "link" && !isLinkOrNA(v)) found[f.key] = LINK_MESSAGE;
      }
      setProblems(found);
      if (Object.keys(found).length) {
        const first = e.currentTarget.querySelector<HTMLElement>(`[name="${Object.keys(found)[0]}"]`);
        first?.focus();
        return;
      }
      const q = sentBack
        ? "Resubmit this report? It goes back to the Student Engagement team for approval and is locked until they decide."
        : "Submit this report? It goes to the Student Engagement team for approval; after submitting, only they can change it.";
      if (!window.confirm(q)) return;
    }
    startTransition(() => action(fd));
  };
  // Clear a field's mark as soon as it's filled.
  const onChange = (e: FormEvent<HTMLFormElement>) => {
    const t = e.target as HTMLInputElement | HTMLTextAreaElement;
    if (!t.name || !problems[t.name]) return;
    const f = STAFF_REPORT_FIELDS.find((x) => x.key === t.name);
    if (isFilled(t.value) && !(f?.kind === "link" && !isLinkOrNA(t.value))) {
      setProblems((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== t.name)));
    }
  };
  const missingLabels = STAFF_REPORT_FIELDS.filter((f) => problems[f.key]).map((f) => f.label);

  return (
    <form onSubmit={onSubmit} onChange={onChange} noValidate={mode === "staff"} className="card space-y-5 p-6 sm:p-8">
      <input type="hidden" name="id" value={event.id} />
      {awaiting && (
        <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 font-ui text-sm text-blue-900">
          ⏳ Report submitted{submittedBy ? ` by ${submittedBy}` : ""} — awaiting approval.
          {staffLocked && " It's locked while the Student Engagement team reviews it."}
          {mode === "admin" && " You can still edit it as an admin."}
        </p>
      )}
      {approved && (
        <p className="rounded-xl border border-green-200 bg-green-50 px-4 py-2.5 font-ui text-sm text-success">
          ✓ Report approved{review?.by ? ` by ${review.by}` : ""}{review?.at ? ` on ${review.at}` : ""}.
          {staffLocked && " It's locked — contact the Student Engagement team to change it."}
          {mode === "admin" && " You can still edit it as an admin (recorded in History)."}
          {review?.remarks && <span className="mt-1 block whitespace-pre-line break-words text-ink">Remarks: {review.remarks}</span>}
        </p>
      )}
      {sentBack && (
        <div role={mode === "staff" ? "alert" : undefined} className="rounded-xl border border-danger/40 bg-red-50 px-4 py-3 font-ui text-sm text-danger">
          <p className="font-semibold">
            ↩️ Sent back{review?.by ? ` by ${review.by}` : ""}{review?.at ? ` on ${review.at}` : ""}
            {mode === "staff" ? " — fix the report and press Resubmit." : " — waiting for the staff to fix and resubmit."}
          </p>
          {review?.remarks && <p className="mt-1 whitespace-pre-line break-words text-ink">{review.remarks}</p>}
        </div>
      )}
      {missingLabels.length > 0 && (
        <div role="alert" className="rounded-xl border border-danger/40 bg-red-50 px-4 py-2.5 font-ui text-sm text-danger">
          <b>Fill these to submit:</b> {missingLabels.join(", ")}
        </div>
      )}
      <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
        {STAFF_REPORT_FIELDS.map((f) => (
          <div
            key={f.key}
            className={`${f.kind === "textarea" ? "sm:col-span-2" : ""} ${problems[f.key] ? "rounded-xl ring-2 ring-danger/60 ring-offset-4 ring-offset-surface" : ""}`}
          >
            <Label f={{ ...f, label: mode === "staff" ? `${f.label} *` : f.label }}>
              <FieldInput f={f} value={event[f.key]} strictLink={mode === "staff"} linkError={problems[f.key] === LINK_MESSAGE} />
            </Label>
            {problems[f.key] === FILL_TO_SUBMIT && <span className="mt-1 block font-ui text-xs font-semibold text-danger">{FILL_TO_SUBMIT}</span>}
          </div>
        ))}
      </fieldset>
      <Msg state={state} />
      {editable && (
        <div className={mode === "staff" ? "flex flex-col items-start gap-2" : "flex flex-wrap items-center gap-3"}>
          <button
            disabled={pending}
            className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5 disabled:opacity-60"
          >
            {pending
              ? mode === "staff" ? (sentBack ? "Resubmitting…" : "Submitting…") : "Saving…"
              : mode === "staff" ? (sentBack ? "Resubmit report" : "Submit report") : "Save report"}
          </button>
          <span className="font-ui text-xs text-muted">
            {mode === "staff" ? (
              sentBack ? "Sends your updated report back to the SE team for approval." : "Sends your report to the SE team for approval."
            ) : mode === "admin" && submitFlow ? (
              <>Admin edit: fields can be left empty here.</>
            ) : (
              <>Write <b className="text-ink">NA</b> for anything that doesn&apos;t apply. Save anytime — you can come back and finish it.</>
            )}
          </span>
        </div>
      )}
    </form>
  );
}

/** Approve / Send back a report that is awaiting approval (full admins; 0072). Remarks are required to send back
 *  and optional to approve; the database re-checks everything (review_event_report). */
export function ReviewReportPanel({ eventId, university }: { eventId: string; university: string }) {
  const [state, action, pending] = useActionState<EventFormState, FormData>(reviewEventReport, {});
  const [remarksError, setRemarksError] = useState("");
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fd = new FormData(e.currentTarget, submitter);
    const decision = String(fd.get("decision") ?? "");
    const remarks = String(fd.get("remarks") ?? "").trim();
    if (decision === "send_back" && !remarks) {
      setRemarksError("Write remarks so the staff know what to fix.");
      e.currentTarget.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      return;
    }
    setRemarksError("");
    const q = decision === "approve"
      ? "Approve this report? It stays locked for the university's staff."
      : `Send this report back to ${university}? Their staff can edit and resubmit it, and a Teams card with your remarks goes to them.`;
    if (!window.confirm(q)) return;
    startTransition(() => action(fd));
  };
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="event_id" value={eventId} />
      <label className="block">
        <span className="font-ui text-xs font-semibold text-ink">Remarks <span className="font-normal text-muted">(needed to send back; optional to approve)</span></span>
        <textarea
          name="remarks"
          rows={3}
          maxLength={REVIEW_REMARKS_MAX}
          onChange={() => remarksError && setRemarksError("")}
          className={`filter-input mt-1 w-full ${remarksError ? "ring-2 ring-danger/60" : ""}`}
          placeholder="e.g. The photos link doesn't open — share it with view access. Participants should be the number who attended."
        />
        {remarksError && <span className="mt-1 block font-ui text-xs font-semibold text-danger">{remarksError}</span>}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          name="decision"
          value="approve"
          disabled={pending}
          className="rounded-full bg-success px-5 py-2 font-ui text-sm font-semibold text-white transition-all hover:-translate-y-0.5 disabled:opacity-60"
        >
          {pending ? "Saving…" : "✓ Approve"}
        </button>
        <button
          name="decision"
          value="send_back"
          disabled={pending}
          className="rounded-full border border-danger/50 bg-white px-5 py-2 font-ui text-sm font-semibold text-danger transition-colors hover:bg-red-50 disabled:opacity-60"
        >
          ↩️ Send back
        </button>
      </div>
      <Msg state={state} />
    </form>
  );
}

export function EventSyncButton() {
  const [state, action, pending] = useActionState<EventSyncState, FormData>(syncEventsNow, {});
  return (
    <form action={action}>
      <button
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 font-ui text-sm font-semibold text-white transition-colors hover:bg-accent disabled:opacity-60"
      >
        <span className={pending ? "animate-spin" : ""}>↻</span>
        {pending ? "Syncing…" : "Sync now"}
      </button>
      {state.message && <p className="mt-2 max-w-md font-ui text-xs text-success">{state.message}</p>}
      {state.error && <p className="mt-2 max-w-md font-ui text-xs text-danger">{state.error}</p>}
    </form>
  );
}

export function CampusMapRow({ raw, current, universities, count }: { raw: string; current: string | null; universities: Opt[]; count: number }) {
  const [state, action, pending] = useActionState<EventFormState, FormData>(mapCampusName, {});
  return (
    <form onSubmit={keepValues(action)} className="flex flex-wrap items-center gap-2 py-2">
      <input type="hidden" name="raw" value={raw} />
      <span className="w-full truncate font-ui text-sm text-ink sm:w-40" title={raw}>
        {raw} <span className="text-xs text-muted">({count})</span>
      </span>
      <span className="hidden text-muted sm:inline">→</span>
      <select name="university_id" defaultValue={current ?? ""} className="filter-input min-w-0 flex-1 sm:min-w-[12rem]">
        <option value="">— not mapped —</option>
        {universities.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
      </select>
      <button disabled={pending} className="rounded-full border border-line px-3 py-1.5 font-ui text-xs font-semibold text-muted hover:border-accent hover:text-accent disabled:opacity-60">
        {pending ? "…" : "Save"}
      </button>
      {state.message && <span className={`w-full font-ui text-xs ${state.tone === "error" ? "text-danger" : "text-success"}`}>{state.message}</span>}
    </form>
  );
}

/** Reminder settings for pending event reports (full admins). */
export function ReminderSettingsForm({
  settings,
}: {
  settings: { enabled: boolean; after: number; escalate: number; lookback: number };
}) {
  const [state, action, pending] = useActionState<EventFormState, FormData>(saveNudgeSettings, {});
  const num = (name: string, value: number, label: string, hint: string) => (
    <label className="block">
      <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">{label}</span>
      <div className="flex items-center gap-2">
        <input name={name} type="number" min={0} defaultValue={value} className="filter-input w-20" />
        <span className="font-ui text-xs text-muted">{hint}</span>
      </div>
    </label>
  );
  return (
    <form onSubmit={keepValues(action)} className="space-y-4">
      <label className="flex items-center gap-2">
        <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="h-4 w-4 accent-[var(--color-accent)]" />
        <span className="font-ui text-sm font-semibold text-ink">Remind staff about pending reports</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        {num("after", settings.after, "Remind after", "days after the event")}
        {num("escalate", settings.escalate, "Escalate after", "days after the event")}
        {num("lookback", settings.lookback, "Only chase events from the last", "days")}
      </div>
      <Msg state={state} />
      <button disabled={pending} className="rounded-full bg-ink px-5 py-2 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60">
        {pending ? "Saving…" : "Save settings"}
      </button>
    </form>
  );
}

/** Preview (dry run) or queue reminders now (full admins). */
export function RunNudgesButtons() {
  const [state, action, pending] = useActionState<EventFormState, FormData>(runNudgesNow, {});
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fd = new FormData(e.currentTarget);
    fd.set("mode", submitter?.value ?? "preview");
    startTransition(() => action(fd));
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button value="preview" disabled={pending} className="rounded-full border border-line px-4 py-2 font-ui text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60">
          Preview
        </button>
        <button value="run" disabled={pending} className="rounded-full bg-accent px-4 py-2 font-ui text-sm font-semibold text-white disabled:opacity-60">
          {pending ? "Working…" : "Queue reminders now"}
        </button>
      </div>
      <Msg state={state} />
    </form>
  );
}

/** Send one event's report reminder to its university's Teams channel now (full admins). */
export function SendReportNowButton({ eventId }: { eventId: string }) {
  const [state, action, pending] = useActionState<EventFormState, FormData>(sendEventReportNow, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="event_id" value={eventId} />
      <button disabled={pending} className="rounded-full bg-ink px-4 py-2 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60">
        {pending ? "Posting…" : "Send report reminder now"}
      </button>
      <Msg state={state} />
    </form>
  );
}

/** Toolbar for bulk "Loaded to Zoho"; row checkboxes join it via form="bulk-zoho". */
export function BulkZohoBar() {
  const [state, action, pending] = useActionState<EventFormState, FormData>(bulkSetZoho, {});
  const [count, setCount] = useState(0);
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>('input[form="bulk-zoho"][name="ids"]')];
  const refresh = () => setCount(boxes().filter((b) => b.checked).length);
  const toggleAll = (on: boolean) => { boxes().forEach((b) => (b.checked = on)); refresh(); };

  // Row checkboxes sit in the table (outside this form in the DOM), so listen on the document.
  useEffect(() => {
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | null;
      if (t?.getAttribute("form") === "bulk-zoho") refresh();
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, []);
  // After a successful update, clear the ticks.
  useEffect(() => {
    if (state.tone === "success") toggleAll(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.at]);

  return (
    <form
      id="bulk-zoho"
      onSubmit={keepValues(action)}
      className="flex flex-wrap items-center gap-2 border-b border-line bg-canvas px-6 py-3"
    >
      <button type="button" onClick={() => toggleAll(count === 0)} className="rounded-full border border-line px-3 py-1.5 font-ui text-xs font-semibold text-muted hover:border-accent hover:text-accent">
        {count === 0 ? "Select all" : "Clear selection"}
      </button>
      <span className="font-ui text-xs text-muted">{count} selected →</span>
      <select name="zoho_value" defaultValue="Yes" aria-label="Loaded to Zoho" className="filter-input">
        <option value="Yes">Loaded to Zoho: Yes</option>
        <option value="No">Loaded to Zoho: No</option>
        <option value="NA">Loaded to Zoho: NA</option>
        <option value="clear">Clear Zoho status</option>
      </select>
      <button disabled={pending || count === 0} className="rounded-full bg-ink px-4 py-1.5 font-ui text-xs font-semibold text-white hover:bg-accent disabled:opacity-50">
        {pending ? "Applying…" : "Apply"}
      </button>
      {state.message && (
        <span className={`font-ui text-xs ${state.tone === "error" ? "text-danger" : "text-success"}`}>{state.message}</span>
      )}
    </form>
  );
}

export function DeleteEventButton({ id, fromSheet }: { id: string; fromSheet: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState<EventFormState, FormData>(deleteEvent, {});
  if (!confirming) {
    return (
      <button onClick={() => setConfirming(true)} className="rounded-full border border-line px-4 py-2 font-ui text-sm font-semibold text-danger hover:border-danger">
        Delete
      </button>
    );
  }
  return (
    <form action={action} className="flex flex-col items-end gap-1.5">
      <input type="hidden" name="id" value={id} />
      <span className="max-w-xs text-right font-ui text-xs text-muted">
        Delete this event and its report permanently?
        {fromSheet && " It's still in the Google Sheet, so the next sync will bring it back — remove it from the sheet too."}
      </span>
      <div className="flex gap-2">
        <button disabled={pending} className="rounded-full bg-danger px-4 py-1.5 font-ui text-sm font-semibold text-white disabled:opacity-60">
          {pending ? "Deleting…" : "Yes, delete"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} className="rounded-full border border-line px-4 py-1.5 font-ui text-sm text-muted">
          Cancel
        </button>
      </div>
      {state.message && <span className="font-ui text-xs text-danger">{state.message}</span>}
    </form>
  );
}
