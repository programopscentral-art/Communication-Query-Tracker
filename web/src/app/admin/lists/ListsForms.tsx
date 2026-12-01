"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  renameUniversity,
  setUniversityHidden,
  deleteUniversity,
  renameBatch,
  setBatchHidden,
  deleteBatch,
  type ListsState,
} from "@/app/lists-actions";

function Msg({ state }: { state: ListsState }) {
  if (state.error) return <p role="alert" className="mt-1 font-ui text-xs text-danger">{state.error}</p>;
  if (state.message) return <p role="status" className="mt-1 font-ui text-xs text-success">{state.message}</p>;
  return null;
}
const btn = "rounded-full border border-line px-3 py-1 font-ui text-xs font-semibold text-ink hover:border-accent disabled:opacity-50";

/** A section's rows with a search box on top; the list scrolls inside its card. */
export function SearchableList({ label, placeholder, items }: {
  label: string;
  placeholder: string;
  items: { key: string; search: string; node: ReactNode }[];
}) {
  const [q, setQ] = useState("");
  const k = q.trim().toLowerCase();
  const shown = k ? items.filter((i) => i.search.includes(k)) : items;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          aria-label={label}
          className="filter-input w-full sm:max-w-sm"
        />
        <span className="font-ui text-xs text-muted" aria-live="polite">
          {k ? `${shown.length} of ${items.length}` : `${items.length} total`}
        </span>
      </div>
      <div className="card max-h-[32rem] divide-y divide-line-soft overflow-y-auto overscroll-contain">
        {shown.length ? (
          shown.map((i) => <div key={i.key}>{i.node}</div>)
        ) : (
          <p className="p-4 font-ui text-sm text-muted">Nothing matches “{q.trim()}”.</p>
        )}
      </div>
    </>
  );
}

export function RenameForm({ kind, id, current }: { kind: "university" | "batch"; id: string; current: string }) {
  const [state, action, pending] = useActionState<ListsState, FormData>(kind === "university" ? renameUniversity : renameBatch, {});
  return (
    <form action={action} className="min-w-0">
      <input type="hidden" name={kind === "university" ? "id" : "value"} value={id} />
      <div className="flex flex-wrap items-center gap-2">
        <input name="name" defaultValue={current} required maxLength={kind === "university" ? 80 : 40} aria-label={`New name for ${current}`} className="filter-input w-48" />
        <button disabled={pending} className={btn}>{pending ? "Saving…" : "Rename"}</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

export function HideButton({ kind, id, hidden }: { kind: "university" | "batch"; id: string; hidden: boolean }) {
  const [state, action, pending] = useActionState<ListsState, FormData>(kind === "university" ? setUniversityHidden : setBatchHidden, {});
  return (
    <form action={action}>
      <input type="hidden" name={kind === "university" ? "id" : "value"} value={id} />
      <input type="hidden" name="hidden" value={hidden ? "false" : "true"} />
      <button disabled={pending} className={btn}>{pending ? "…" : hidden ? "Show in pickers" : "Hide from pickers"}</button>
      <Msg state={state} />
    </form>
  );
}

export function DeleteForm({ kind, id, name, inUse }: { kind: "university" | "batch"; id: string; name: string; inUse: string | null }) {
  const [state, action, pending] = useActionState<ListsState, FormData>(kind === "university" ? deleteUniversity : deleteBatch, {});
  if (inUse) {
    return <p className="font-ui text-[11px] text-muted" title={inUse}>Can&apos;t delete — in use ({inUse}). Hide it instead.</p>;
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name={kind === "university" ? "id" : "value"} value={id} />
      <label className="flex items-center gap-1 font-ui text-[11px] text-muted">
        <input type="checkbox" name="confirm" className="h-3.5 w-3.5" /> delete “{name}”
      </label>
      <button disabled={pending} className={`${btn} hover:border-danger hover:text-danger`}>{pending ? "Deleting…" : "Delete"}</button>
      <Msg state={state} />
    </form>
  );
}
