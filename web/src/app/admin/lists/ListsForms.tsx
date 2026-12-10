"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  renameUniversity,
  setUniversityHidden,
  deleteUniversity,
  renameBatch,
  setBatchHidden,
  deleteBatch,
  createUniversityGroup,
  updateUniversityGroup,
  deleteUniversityGroup,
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

// ── University groups (0069) ─────────────────────────────────────────────────────────────────────
export type GroupUni = { id: string; name: string; hidden: boolean };

/** "+ New group" (no `group`) or "Edit" (with `group`): name + searchable tick list. Hidden universities
 *  can't be added; one already in the group stays ticked and can be removed. Closes after a save. */
export function GroupEditor({ group, universities }: { group?: { id: string; name: string; memberIds: string[] }; universities: GroupUni[] }) {
  const [open, setOpen] = useState(false);
  const save = group ? updateUniversityGroup : createUniversityGroup;
  const [state, action, pending] = useActionState<ListsState, FormData>(async (prev, fd) => {
    const r = await save(prev, fd);
    if (!r.error) setOpen(false);
    return r;
  }, {});

  if (!open) {
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)} className={group ? btn : "rounded-full bg-accent px-4 py-2 font-ui text-sm font-semibold text-white"}>
          {group ? "Edit" : "＋ New group"}
        </button>
        <Msg state={state} />
      </div>
    );
  }
  return (
    <form action={action} className="w-full rounded-xl border border-line bg-canvas p-3">
      {group && <input type="hidden" name="id" value={group.id} />}
      <label className="block">
        <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">Group name (2–60 characters)</span>
        <input name="name" defaultValue={group?.name ?? ""} required minLength={2} maxLength={60} autoFocus className="filter-input w-full sm:max-w-sm" />
      </label>
      <GroupUniPicker universities={universities} initial={group?.memberIds ?? []} />
      <div className="mt-3 flex items-center gap-2">
        <button disabled={pending} className="rounded-full bg-accent px-4 py-1.5 font-ui text-xs font-semibold text-white disabled:opacity-60">
          {pending ? "Saving…" : group ? "Save group" : "Create group"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={btn}>Cancel</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

function GroupUniPicker({ universities, initial }: { universities: GroupUni[]; initial: string[] }) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(initial));
  const [q, setQ] = useState("");
  const was = new Set(initial);
  const k = q.trim().toLowerCase();
  const shown = k ? universities.filter((u) => u.name.toLowerCase().includes(k)) : universities;
  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  return (
    <div className="mt-3">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search universities…" aria-label="Search universities" className="filter-input w-full sm:max-w-sm" />
        <span className="font-ui text-xs text-muted" aria-live="polite">{sel.size} ticked</span>
      </div>
      <div className="max-h-64 overflow-y-auto rounded-lg border border-line bg-surface">
        {shown.map((u) => {
          const blocked = u.hidden && !was.has(u.id); // hidden: can't be added, but a member can be removed
          return (
            <label key={u.id} className={`flex items-center gap-2 border-b border-line-soft px-3 py-2 last:border-0 ${blocked ? "opacity-60" : "cursor-pointer hover:bg-canvas"}`}>
              <input type="checkbox" name="university_ids" value={u.id} checked={sel.has(u.id)} disabled={blocked} onChange={() => toggle(u.id)} className="h-4 w-4 accent-[var(--color-accent)]" />
              <span className="font-ui text-sm text-ink">{u.name}</span>
              {u.hidden && (
                <span className="rounded-full bg-line-soft px-2 py-0.5 font-ui text-[11px] text-muted">
                  {blocked ? "hidden — can't be added" : "hidden — left out of selections"}
                </span>
              )}
            </label>
          );
        })}
        {shown.length === 0 && <p className="px-3 py-4 text-center font-ui text-xs text-muted">No matches.</p>}
      </div>
    </div>
  );
}

export function DeleteGroupForm({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState<ListsState, FormData>(deleteUniversityGroup, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="flex items-center gap-1 font-ui text-[11px] text-muted">
        <input type="checkbox" name="confirm" className="h-3.5 w-3.5" /> delete “{name}” (posts and events already created are not changed)
      </label>
      <button disabled={pending} className={`${btn} hover:border-danger hover:text-danger`}>{pending ? "Deleting…" : "Delete"}</button>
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
