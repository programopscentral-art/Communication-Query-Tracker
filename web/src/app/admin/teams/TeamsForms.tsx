"use client";

import { useActionState, useEffect, useRef, useState, startTransition, type FormEvent, type ReactNode } from "react";
import {
  saveTeamsSettings,
  saveTeamsWebhook,
  removeTeamsWebhook,
  setTeamsUniversity,
  sendTeamsTestCard,
  saveReminderSteps,
  type TeamsFormState,
} from "@/app/teams-actions";
import { LIMITS, ROLES, type ReminderStep } from "@/lib/reminderSteps";

/** Submit without React's automatic form reset, so typed values survive an error. */
const keepValues = (action: (fd: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  startTransition(() => action(fd));
};

function Msg({ state }: { state: TeamsFormState }) {
  if (!state.message) return null;
  const bad = state.tone === "error";
  return (
    <div
      role={bad ? "alert" : "status"}
      className={`rounded-xl border px-4 py-2.5 font-ui text-sm ${bad ? "border-danger/40 bg-red-50 text-danger" : "border-green-200 bg-green-50 text-success"}`}
    >
      <p className="font-semibold">{state.message}</p>
      {state.detail && <p className={`mt-1 whitespace-pre-line text-xs ${bad ? "text-danger/90" : "text-ink/80"}`}>{state.detail}</p>}
    </div>
  );
}

const label = "mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted";

export type UniStatus = "on" | "off" | "nohook";
const UNI_FILTERS: { key: "all" | UniStatus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "on", label: "On" },
  { key: "off", label: "Off" },
  { key: "nohook", label: "No webhook yet" },
];

/** The Universities card's list with a search box and On / Off / No webhook yet filters (counts on each). */
export function UniversityFilterList({ items }: { items: { key: string; search: string; status: UniStatus; node: ReactNode }[] }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | UniStatus>("all");
  const k = q.trim().toLowerCase();
  const matching = k ? items.filter((i) => i.search.includes(k)) : items;
  const count = (f: "all" | UniStatus) => (f === "all" ? matching.length : matching.filter((i) => i.status === f).length);
  const shown = show === "all" ? matching : matching.filter((i) => i.status === show);
  return (
    <>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name, board code or channel"
          aria-label="Search universities"
          className="filter-input w-full sm:max-w-xs"
        />
        <div role="group" aria-label="Show universities" className="flex flex-wrap gap-1.5">
          {UNI_FILTERS.map((f) => {
            const on = show === f.key;
            return (
              <button
                key={f.key}
                type="button"
                aria-pressed={on}
                onClick={() => setShow(f.key)}
                className={`min-h-9 rounded-full border px-3 py-1 font-ui text-xs font-semibold transition-colors ${
                  on ? "border-ink bg-ink text-white" : "border-line text-muted hover:border-accent hover:text-ink"
                }`}
              >
                {f.label} ({count(f.key)})
              </button>
            );
          })}
        </div>
      </div>
      <ul className="mt-2 divide-y divide-line-soft">
        {shown.map((i) => <li key={i.key} className="py-4">{i.node}</li>)}
      </ul>
      {shown.length === 0 && (
        <p className="mt-3 font-ui text-sm text-muted" aria-live="polite">
          No university matches{k ? ` “${q.trim()}”` : ""}{show !== "all" ? ` under “${UNI_FILTERS.find((f) => f.key === show)!.label}”` : ""}.
        </p>
      )}
    </>
  );
}

/** A collapsible block inside the Settings card; the closed row shows the current values. */
export function SettingsDropdown({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  return (
    <details className="group rounded-xl border border-line">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block font-ui text-sm font-semibold text-ink">{title}</span>
          <span className="block truncate font-ui text-xs text-muted">{summary}</span>
        </span>
        <span aria-hidden className="shrink-0 font-ui text-xs text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}

export function TeamsSettingsForm({ settings }: { settings: { enabled: boolean; quietStart: string; quietEnd: string; maxLateMin: number } }) {
  const [state, action, pending] = useActionState<TeamsFormState, FormData>(saveTeamsSettings, {});
  const [enabled, setEnabled] = useState(settings.enabled);
  return (
    <form
      onSubmit={keepValues(action)}
      // An invalid field inside a closed dropdown can't show its message — open the dropdown first.
      onInvalidCapture={(e) => (e.target as HTMLElement).closest("details")?.setAttribute("open", "")}
      className="space-y-5"
    >
      <label className="flex items-start gap-3">
        <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]" />
        <span>
          <span className="block font-ui text-sm font-semibold text-ink">Send Teams reminders</span>
          <span className="block font-ui text-xs text-muted">
            Master switch. Off = nothing is sent. Only universities switched on below get cards. WhatsApp must be off.
          </span>
        </span>
      </label>
      <SettingsDropdown
        title="Quiet hours"
        summary={`${settings.quietStart}–${settings.quietEnd} IST · skip if late by more than ${settings.maxLateMin} min`}
      >
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block">
          <span className={label}>Quiet hours from (IST)</span>
          <input type="time" name="quiet_start" defaultValue={settings.quietStart} className="filter-input w-full" />
        </label>
        <label className="block">
          <span className={label}>Until (IST)</span>
          <input type="time" name="quiet_end" defaultValue={settings.quietEnd} className="filter-input w-full" />
        </label>
        <label className="block">
          <span className={label}>Skip if late by more than</span>
          <div className="flex items-center gap-2">
            <input type="number" name="max_late" min={1} max={60} defaultValue={settings.maxLateMin} className="filter-input w-20" />
            <span className="font-ui text-xs text-muted">min</span>
          </div>
        </label>
      </div>
      <p className="mt-3 font-ui text-xs text-muted">Saved with “Save settings” below, together with the master switch.</p>
      </SettingsDropdown>
      {enabled && !settings.enabled && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 font-ui text-xs text-amber-900">
          <b>Before switching on:</b> send a test card to each university you turned on, and one that tags someone who is <i>not</i> in the team.
        </p>
      )}
      <Msg state={state} />
      <button disabled={pending} className="rounded-full bg-ink px-5 py-2 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60">
        {pending ? "Saving…" : "Save settings"}
      </button>
    </form>
  );
}

/** The 4-step reminder schedule. Read-only admins see the same form, disabled. */
export function ReminderStepsForm({ steps, readOnly }: { steps: ReminderStep[]; readOnly: boolean }) {
  const [state, action, pending] = useActionState<TeamsFormState, FormData>(saveReminderSteps, {});
  return (
    <form onSubmit={keepValues(action)} className="space-y-4">
      <fieldset disabled={readOnly || pending} className="space-y-4">
        {steps.map((s) => (
          <div key={s.key} className="rounded-xl border border-line p-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2">
                <input type="checkbox" name={`${s.key}.enabled`} defaultChecked={s.enabled} className="h-4 w-4 accent-[var(--color-accent)]" />
                <span className="font-ui text-sm font-semibold text-ink">
                  {s.position}. {s.label}
                </span>
              </label>
              <label className="flex items-center gap-2 font-ui text-sm text-muted">
                <input
                  type="number"
                  name={`${s.key}.minutes`}
                  min={LIMITS.minMinutes}
                  max={LIMITS.maxMinutes}
                  step={1}
                  required
                  defaultValue={s.minutes}
                  aria-label={`${s.label}: minutes ${s.timing} publish`}
                  className="filter-input w-20"
                />
                min <b className="text-ink">{s.timing}</b> publish
              </label>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 font-ui text-xs text-muted">
              <span className="font-ui text-[10px] uppercase tracking-wider text-muted">Tag</span>
              {ROLES.map((r) => (
                <label key={r} className="flex items-center gap-1.5">
                  <input type="checkbox" name={`${s.key}.role.${r}`} defaultChecked={s.roles.includes(r)} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
                  <span className="text-ink">{r}</span>
                </label>
              ))}
              <label className="flex items-center gap-1.5">
                <input type="checkbox" name={`${s.key}.only_ticked`} defaultChecked={s.only_ticked} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
                <span>only staff with “receive reminders” on</span>
              </label>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={label}>Card heading</span>
                <input name={`${s.key}.heading`} defaultValue={s.heading} maxLength={LIMITS.heading} required className="filter-input w-full" />
              </label>
              <label className="block">
                <span className={label}>Message (after the @tags)</span>
                <textarea name={`${s.key}.message`} defaultValue={s.message} maxLength={LIMITS.message} required rows={2} className="filter-input w-full" />
              </label>
            </div>
          </div>
        ))}
      </fieldset>
      {!readOnly && (
        <>
          <Msg state={state} />
          <button disabled={pending} className="rounded-full bg-ink px-5 py-2 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60">
            {pending ? "Saving…" : "Save schedule"}
          </button>
        </>
      )}
    </form>
  );
}

export function UniversityToggle({ universityId, enabled, canEnable }: { universityId: string; enabled: boolean; canEnable: boolean }) {
  const [state, action, pending] = useActionState<TeamsFormState, FormData>(setTeamsUniversity, {});
  return (
    <form onSubmit={keepValues(action)} className="space-y-2">
      <input type="hidden" name="university_id" value={universityId} />
      <input type="hidden" name="enabled" value={enabled ? "off" : "on"} />
      <button
        disabled={pending || (!enabled && !canEnable)}
        title={!enabled && !canEnable ? "Save a webhook first" : undefined}
        className={`rounded-full px-3 py-1 font-ui text-xs font-semibold disabled:opacity-50 ${
          enabled ? "bg-green-100 text-success hover:bg-green-200" : "bg-line-soft text-muted hover:bg-line"
        }`}
      >
        {pending ? "…" : enabled ? "On — turn off" : "Off — turn on"}
      </button>
      {state.tone === "error" && <Msg state={state} />}
    </form>
  );
}

export function WebhookForm({ universityId, channelName, hasWebhook }: { universityId: string; channelName: string | null; hasWebhook: boolean }) {
  const [state, action, pending] = useActionState<TeamsFormState, FormData>(saveTeamsWebhook, {});
  const urlRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Never keep the secret in the page after it's saved.
    if (state.tone === "success" && urlRef.current) urlRef.current.value = "";
  }, [state]);
  return (
    <form onSubmit={keepValues(action)} className="space-y-3">
      <input type="hidden" name="university_id" value={universityId} />
      <label className="block">
        <span className={label}>{hasWebhook ? "Replace webhook URL" : "Webhook URL"} · from the Teams workflow</span>
        <input
          ref={urlRef}
          name="url"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://…/workflows/…"
          className="filter-input w-full font-mono"
        />
      </label>
      <label className="block">
        <span className={label}>Channel name (label only)</span>
        <input name="channel_name" defaultValue={channelName ?? ""} placeholder="PingBoard CDU" className="filter-input w-full" />
      </label>
      <Msg state={state} />
      <button disabled={pending} className="rounded-full bg-ink px-4 py-1.5 font-ui text-xs font-semibold text-white hover:bg-accent disabled:opacity-60">
        {pending ? "Saving…" : "Save webhook"}
      </button>
    </form>
  );
}

export function RemoveWebhookButton({ universityId }: { universityId: string }) {
  const [state, action, pending] = useActionState<TeamsFormState, FormData>(removeTeamsWebhook, {});
  return (
    <form
      onSubmit={(e) => {
        if (!confirm("Remove this webhook? Teams reminders for this university will stop.")) {
          e.preventDefault();
          return;
        }
        keepValues(action)(e);
      }}
      className="space-y-2"
    >
      <input type="hidden" name="university_id" value={universityId} />
      <button disabled={pending} className="font-ui text-xs font-semibold text-danger hover:underline disabled:opacity-60">
        {pending ? "Removing…" : "Remove webhook"}
      </button>
      <Msg state={state} />
    </form>
  );
}

export function TestCardForm({ universityId }: { universityId: string }) {
  const [state, action, pending] = useActionState<TeamsFormState, FormData>(sendTeamsTestCard, {});
  return (
    <form onSubmit={keepValues(action)} className="space-y-3">
      <input type="hidden" name="university_id" value={universityId} />
      <label className="block">
        <span className={label}>Also tag (optional) · an @nxtwave.co.in email</span>
        <input name="tag_email" type="email" placeholder="name@nxtwave.co.in" className="filter-input w-full" />
      </label>
      <Msg state={state} />
      <button disabled={pending} className="rounded-full bg-accent px-4 py-1.5 font-ui text-xs font-semibold text-white disabled:opacity-60">
        {pending ? "Sending…" : "Send test card"}
      </button>
      <p className="font-ui text-[11px] text-muted">Works even while Teams reminders are off. Posts a real card to this university&apos;s channel.</p>
    </form>
  );
}
