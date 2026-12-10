"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { addOption } from "@/app/actions";
import type { Opt } from "@/components/DynamicSelect";
import {
  clickAll, clickGroup, clickUniversity, emptyPick, groupMark, pickSections,
  type PickGroup, type PickState,
} from "@/lib/groupPick";

/** Pick "All universities", one or more university groups (0069), or any subset. Submits one hidden
 *  `university_ids` input per selected university, so the server fans the entry out to each — groups
 *  are only a quick way to tick universities. Rules: lib/groupPick.ts. */
export function UniversityMultiSelect({ options, groups = [] }: { options: Opt[]; groups?: PickGroup[] }) {
  const [opts, setOpts] = useState<Opt[]>(options);
  const [pick, setPick] = useState<PickState>(emptyPick);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const selected = pick.selected;

  const allIds = useMemo(() => opts.map((o) => o.value), [opts]);
  const allChecked = selected.size > 0 && allIds.every((id) => selected.has(id));
  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pickSections(opts, groups, pick.ticked)
      .map((s) => ({ ...s, items: q ? s.items.filter((o) => o.label.toLowerCase().includes(q)) : s.items }))
      .filter((s) => s.items.length > 0);
  }, [opts, groups, pick.ticked, query]);

  // This box sits inside a <label> on the forms; clicking plain text in it would tick the first checkbox.
  const noLabelClick = (e: MouseEvent) => e.preventDefault();

  async function addUni() {
    const v = text.trim();
    if (!v) return;
    setBusy(true);
    try {
      const opt = await addOption("university", v);
      setOpts((p) => (p.some((o) => o.value === opt.value) ? p : [...p, opt]));
      setPick((st) => (st.selected.has(opt.value) ? st : clickUniversity(st, opt.value, groups)));
      setText("");
      setAdding(false);
      router.refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to add");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-canvas p-3">
      {[...selected].map((id) => (
        <input key={id} type="hidden" name="university_ids" value={id} />
      ))}

      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <label className="flex items-center gap-2 font-ui text-sm font-semibold text-ink">
            <input type="checkbox" checked={allChecked} onChange={() => setPick((st) => clickAll(st, allIds, groups))} className="h-4 w-4 accent-[var(--color-accent)]" />
            All universities
            <span className="font-normal text-muted">({selected.size} selected)</span>
          </label>
          {groups.map((g) => {
            const mark = groupMark(g, selected);
            return (
              <label key={g.id} className="flex items-center gap-2 font-ui text-sm font-semibold text-ink" title={mark === "some" ? `Some of ${g.name} ticked — click to tick the rest` : undefined}>
                <input
                  type="checkbox"
                  checked={mark === "all"}
                  ref={(el) => {
                    if (el) el.indeterminate = mark === "some";
                  }}
                  onChange={() => setPick((st) => clickGroup(st, g, groups))}
                  className="h-4 w-4 accent-[var(--color-accent)]"
                />
                {g.name} <span className="font-normal text-muted">({g.members.length})</span>
              </label>
            );
          })}
        </div>
        {!adding && (
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setAdding(true)} className="font-ui text-xs font-semibold text-accent hover:underline">
              ＋ Add university
            </button>
            <a href="/admin/lists#groups" target="_blank" rel="noopener noreferrer" className="font-ui text-xs font-semibold text-muted hover:text-ink hover:underline">
              Manage groups ↗
            </a>
          </div>
        )}
      </div>

      {adding && (
        <div className="mb-2 flex gap-2">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addUni())}
            placeholder="New university name…"
            className="filter-input w-full"
          />
          <button type="button" onClick={addUni} disabled={busy} className="rounded-lg bg-accent px-3 py-2 font-ui text-sm font-semibold text-white disabled:opacity-60">
            {busy ? "…" : "Add"}
          </button>
          <button type="button" onClick={() => { setAdding(false); setText(""); }} className="rounded-lg border border-line px-3 py-2 font-ui text-sm text-muted">
            Cancel
          </button>
        </div>
      )}

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search universities…"
        className="filter-input mb-2 w-full"
      />

      <div className="max-h-52 overflow-y-auto rounded-lg border border-line bg-surface">
        {sections.map((s) => (
          <div key={s.key}>
            {s.title && (
              <p onClick={noLabelClick} className="sticky top-0 z-10 border-b border-line-soft bg-canvas px-3 py-1.5 font-ui text-[11px] font-semibold uppercase tracking-wider text-muted">
                {s.title}
              </p>
            )}
            {s.items.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2 border-b border-line-soft px-3 py-2 last:border-0 hover:bg-canvas">
                <input type="checkbox" checked={selected.has(o.value)} onChange={() => setPick((st) => clickUniversity(st, o.value, groups))} className="h-4 w-4 accent-[var(--color-accent)]" />
                <span className="font-ui text-sm text-ink">{o.label}</span>
              </label>
            ))}
          </div>
        ))}
        {sections.length === 0 && <p onClick={noLabelClick} className="px-3 py-4 text-center font-ui text-xs text-muted">No matches.</p>}
      </div>

      {selected.size > 1 && (
        <p onClick={noLabelClick} className="mt-2 font-ui text-xs text-accent">
          This entry will be created for {allChecked ? "all" : selected.size} universities.
        </p>
      )}
    </div>
  );
}
