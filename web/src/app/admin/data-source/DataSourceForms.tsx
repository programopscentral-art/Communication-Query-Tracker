"use client";

import { useActionState } from "react";
import {
  setDataSourceMode,
  setGoLiveDate,
  addDataSourceAdmin,
  removeDataSourceAdmin,
  type DataSourceState,
} from "@/app/data-source-actions";

/** Go-live date (0051) — only rendered for people on the list; the server checks again. */
export function GoLiveForm({ current }: { current: string | null }) {
  const [state, action, pending] = useActionState<DataSourceState, FormData>(setGoLiveDate, {});
  return (
    <form action={action} className="mt-4 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">Go-live date</span>
          <input name="go_live_date" type="date" defaultValue={current ?? ""} className="filter-input" />
        </label>
        <button
          disabled={pending}
          className="rounded-full bg-ink px-5 py-2 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save go-live date"}
        </button>
      </div>
      <label className="flex items-start gap-2 font-ui text-xs text-muted">
        <input type="checkbox" name="confirm" className="mt-0.5 h-3.5 w-3.5 accent-[var(--color-accent)]" />
        <span>
          I understand: posts and events dated before this date are archived (hidden everywhere, no reminders). Moving the date
          earlier — or clearing it — brings them back; events brought back with an incomplete report can get report reminders again.
        </span>
      </label>
      <Msg state={state} />
    </form>
  );
}

function Msg({ state }: { state: DataSourceState }) {
  if (state.error) return <p role="alert" className="mt-2 font-ui text-sm text-danger">{state.error}</p>;
  if (state.message) return <p role="status" className="mt-2 font-ui text-sm text-success">{state.message}</p>;
  return null;
}

/** "Switch to …" — only rendered for people on the list; the server checks again. */
export function SwitchModeButton({ mode, title }: { mode: "sheet" | "ui"; title: string }) {
  const [state, action, pending] = useActionState<DataSourceState, FormData>(setDataSourceMode, {});
  return (
    <form action={action} className="mt-4">
      <input type="hidden" name="mode" value={mode} />
      <button
        disabled={pending}
        className="w-full rounded-full bg-ink px-5 py-2.5 font-ui text-sm font-semibold text-white transition-colors hover:bg-accent disabled:opacity-60"
      >
        {pending ? "Switching…" : `Switch to ${title}`}
      </button>
      <Msg state={state} />
    </form>
  );
}

export function AddDataSourceAdminForm() {
  const [state, action, pending] = useActionState<DataSourceState, FormData>(addDataSourceAdmin, {});
  return (
    <form action={action} className="mt-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="block">
          <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">Email (a full admin)</span>
          <input name="email" type="email" required placeholder="name@nxtwave.co.in" className="filter-input w-full" />
        </label>
        <label className="block">
          <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">Name to show</span>
          <input name="display_name" required maxLength={80} placeholder="Full name" className="filter-input w-full" />
        </label>
        <button
          disabled={pending}
          className="self-end rounded-full bg-ink px-5 py-2 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60"
        >
          {pending ? "Adding…" : "Add"}
        </button>
      </div>
      <Msg state={state} />
    </form>
  );
}

export function RemoveDataSourceAdminButton({ email, name, disabled }: { email: string; name: string; disabled: boolean }) {
  const [state, action, pending] = useActionState<DataSourceState, FormData>(removeDataSourceAdmin, {});
  return (
    <form action={action} className="text-right">
      <input type="hidden" name="email" value={email} />
      <button
        disabled={pending || disabled}
        title={disabled ? "The list can never be empty" : `Remove ${name}`}
        className="rounded-full border border-line px-3 py-1 font-ui text-xs font-semibold text-muted hover:border-danger hover:text-danger disabled:opacity-40 disabled:hover:border-line disabled:hover:text-muted"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      <Msg state={state} />
    </form>
  );
}
