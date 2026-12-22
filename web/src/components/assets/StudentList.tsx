"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { getStudents, markStudents, type StudentsResult } from "@/app/assets-actions";
import { fmtDay, hasConfirmed } from "@/lib/assets";
import {
  countsOf, distribution, filterStudents, perProductLine,
  type ItemCounts, type StudentFilter, type StudentRow,
} from "@/lib/studentCsv";
import { Section, fmtStamp, pillBtn, useOpen, type RowDTO } from "./AssetBits";

const PAGE = 200;
const STATUS_PILL: Record<string, [string, string]> = {
  given: ["Given", "bg-green-100 text-green-800"],
  not_given: ["Not given", "bg-red-100 text-red-800"],
  none: ["Not marked", "bg-gray-100 text-gray-600"],
};
const n = (x: number) => x.toLocaleString("en-IN");

/** The Students line of a dispatch (0078: per product line, copied from a saved list). Loads the students only
 *  when opened. isAdmin = admin screen or an admin on a board (watch only); canMark = a ticked receiver who isn't
 *  a full admin (marking also needs the SE team's approval — 0077). */
export function StudentsSection({
  row, isAdmin, canMark, onToast,
}: {
  row: RowDTO; isAdmin: boolean; canMark: boolean; onToast: (tone: "ok" | "error", text: string) => void;
}) {
  const d = row.d;
  const [open, setOpen] = useOpen(`${d.id}:students`, false);
  const [data, setData] = useState<StudentsResult | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [filter, setFilter] = useState<StudentFilter>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [notGiven, setNotGiven] = useState<{ id: string; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!open || data) return;
    let alive = true;
    getStudents(d.id).then((r) => { if (alive) setData(r); });
    return () => { alive = false; };
  }, [open, data, d.id]);

  const students = data?.ok ? data.students : null;
  // Counts per product line: from the loaded students once opened (they follow marks), else from the page.
  const counts: ItemCounts[] = useMemo(() => {
    if (!students) return row.studentItems;
    return row.items.flatMap((i) => {
      const rows = students.filter((s) => s.item_id === i.id);
      return rows.length ? [{ item_id: i.id, ...countsOf(rows) }] : [];
    });
  }, [students, row.items, row.studentItems]);
  const withStudents = row.items.filter((i) => counts.some((c) => c.item_id === i.id && c.total));
  const current = withStudents.find((i) => i.id === itemId) ?? withStudents[0] ?? null;
  const mine = students && current ? students.filter((s) => s.item_id === current.id) : [];
  const shownAll = filterStudents(mine, filter, q);
  const shown = shownAll.slice(0, limit);
  const shownUnmarked = shown.filter((s) => !s.status);
  const allPicked = shownUnmarked.length > 0 && shownUnmarked.every((s) => picked.has(s.id));
  const chipCount = (f: StudentFilter) => filterStudents(mine, f, "").length;
  const marking = canMark && d.status === "approved";

  // Hidden: cancelled; staff when no product has students.
  if (d.status === "cancelled") return null;
  if (!isAdmin && !withStudents.length) return null;

  if (!withStudents.length) {
    return (
      <Section title="Students" summary="none on this dispatch" open={open} onToggle={setOpen}>
        <p className="font-ui text-sm text-ink">
          {d.no_students ? "Sent with \u201cNo students for this dispatch\u201d." : "No product on this dispatch is matched to a student list."}
        </p>
        <p className="mt-1 font-ui text-xs text-muted">To change it, use Edit while the university hasn&rsquo;t confirmed yet.</p>
      </Section>
    );
  }

  const confirmed = hasConfirmed(d);
  const received = confirmed ? new Map(row.acks.map((a) => [a.item_id, a.qty_received])) : null;
  const dist = distribution(row.items, received, counts);
  const cur = current ? counts.find((c) => c.item_id === current.id) : undefined;
  const pct = cur?.total ? Math.round((cur.given / cur.total) * 100) : 0;
  const pick = (id: string) => { setItemId(id); setPicked(new Set()); setNotGiven(null); setFilter("all"); setQ(""); setLimit(PAGE); };

  function mark(ids: string[], status: "given" | "not_given" | null, remarks?: string, bulk?: boolean) {
    if (!current) return;
    start(async () => {
      const r = await markStudents({ id: d.id, itemId: current.id, ids, status, remarks, bulk });
      if (!r.ok) return onToast("error", r.error);
      const byId = new Map(r.rows.map((x) => [x.id, x]));
      setData((c) => (c?.ok ? { ...c, students: c.students.map((s) => byId.get(s.id) ?? s), names: { ...c.names, ...r.names } } : c));
      setPicked(new Set());
      setNotGiven(null);
      if (bulk) onToast("ok", r.message);
    });
  }

  return (
    <Section title="Students" summary={perProductLine(row.items, counts)} open={open} onToggle={setOpen}>
      {!data ? (
        <p className="font-ui text-sm text-muted">Loading students…</p>
      ) : !data.ok ? (
        <p className="font-ui text-sm text-danger">{data.error}</p>
      ) : (
        <div>
          <p className="font-ui text-xs text-muted">
            From saved list <span className="font-semibold text-ink">{d.student_list_name ?? "—"}</span>
            {!d.student_list_id && " (since deleted)"}
            {row.studentListByName ? `, picked by ${row.studentListByName}` : ""}
            {d.student_list_at ? ` on ${fmtDay(d.student_list_at.slice(0, 10))}` : ""}. Only {row.universityName} students.
          </p>

          <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Products">
            {withStudents.map((i) => {
              const c = counts.find((x) => x.item_id === i.id)!;
              const on = current?.id === i.id;
              return (
                <button key={i.id} type="button" role="tab" aria-selected={on} onClick={() => pick(i.id)}
                  className={`rounded-full px-3.5 py-1.5 font-ui text-xs font-semibold ${on ? "bg-accent text-white" : "border border-line text-ink hover:border-accent hover:text-accent"}`}>
                  {i.name} · {n(c.given)}/{n(c.total)}
                </button>
              );
            })}
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2 pr-3">Product</th><th className="px-3 py-2">List product</th>
                  <th className="px-3 py-2 text-right">Allocated</th><th className="px-3 py-2 text-right">Received</th>
                  <th className="px-3 py-2 text-right">Given to students</th><th className="py-2 pl-3 text-right">Left with university</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft font-ui">
                {dist.map((x) => (
                  <tr key={x.id} className={current?.id === x.id ? "bg-accent-soft/60" : ""}>
                    <td className="py-2 pr-3 text-ink">{x.name}</td>
                    <td className="px-3 py-2 text-muted">{x.listProduct ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{n(x.allocated)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{x.received === null ? "—" : n(x.received)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{x.listProduct ? n(x.given) : "—"}</td>
                    <td className={`py-2 pl-3 text-right tabular-nums ${x.left !== null && x.left < 0 ? "font-semibold text-danger" : ""}`}>{x.left === null ? "—" : n(x.left)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {current && cur && (
            <>
              <div className="mt-4 flex items-center gap-3">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-line-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${current.name}: students given`}>
                  <div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
                </div>
                <span className="font-ui text-xs text-muted">{current.name}: {n(cur.given)} of {n(cur.total)} given{cur.not_given ? ` · ${n(cur.not_given)} not given` : ""}</span>
              </div>

              {isAdmin && (
                <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-ui text-sm text-blue-900">The university team marks students. You can watch progress here.</p>
              )}
              {!isAdmin && canMark && d.status !== "approved" && (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 font-ui text-sm text-amber-900">
                  {d.status === "submitted"
                    ? "Waiting for the SE team to approve what arrived. Then you can mark students."
                    : "Confirm what arrived above first. Once the SE team approves it, you can mark students."}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {([["all", "All"], ["pending", "Pending"], ["given", "Given"], ["not_given", "Not given"]] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setLimit(PAGE); }}
                    className={`rounded-full px-3 py-1.5 font-ui text-xs font-semibold ${filter === k ? "bg-ink text-white" : "border border-line text-muted hover:text-ink"}`}>
                    {l} · {n(chipCount(k))}
                  </button>
                ))}
                <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Search name, NIAT ID, batch…"
                  aria-label="Search students" className="filter-input w-full sm:ml-auto sm:w-64" />
              </div>

              {marking && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 font-ui text-xs text-muted">
                    <input type="checkbox" className="accent-[#ff7300]" checked={allPicked} disabled={!shownUnmarked.length || pending}
                      onChange={(e) => setPicked(e.target.checked ? new Set(shownUnmarked.map((s) => s.id)) : new Set())} />
                    Select all shown not marked ({n(shownUnmarked.length)})
                  </label>
                  {picked.size > 0 && (
                    <button type="button" disabled={pending} onClick={() => mark([...picked], "given", undefined, true)}
                      className="rounded-full bg-success px-4 py-2 font-ui text-xs font-semibold text-white disabled:opacity-60">
                      Mark {n(picked.size)} selected as Given
                    </button>
                  )}
                </div>
              )}

              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-canvas text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      {marking && <th className="w-8 px-2 py-2"><span className="sr-only">Select</span></th>}
                      <th className="px-3 py-2">NIAT ID</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Batch</th>
                      <th className="px-3 py-2">Status</th>{marking && <th className="px-3 py-2"><span className="sr-only">Actions</span></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft font-ui">
                    {shown.map((s) => (
                      <StudentLine key={s.id} s={s} names={data.names} marking={marking} pending={pending}
                        picked={picked.has(s.id)}
                        onPick={(v) => setPicked((x) => { const nx = new Set(x); if (v) nx.add(s.id); else nx.delete(s.id); return nx; })}
                        notGiven={notGiven?.id === s.id ? notGiven.text : null}
                        onNotGiven={(text) => setNotGiven(text === null ? null : { id: s.id, text })}
                        onMark={(status, remarks) => mark([s.id], status, remarks)}
                        onError={(m) => onToast("error", m)} />
                    ))}
                    {!shown.length && (
                      <tr><td colSpan={marking ? 6 : 4} className="px-3 py-6 text-center text-sm text-muted">No students match.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {shownAll.length > shown.length && (
                <button type="button" onClick={() => setLimit((x) => x + PAGE)} className={`${pillBtn} mt-3`}>
                  Show more ({n(shownAll.length - shown.length)} left)
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Section>
  );
}

function StudentLine({
  s, names, marking, pending, picked, onPick, notGiven, onNotGiven, onMark, onError,
}: {
  s: StudentRow; names: Record<string, string>; marking: boolean; pending: boolean; picked: boolean; onPick: (v: boolean) => void;
  notGiven: string | null; onNotGiven: (text: string | null) => void;
  onMark: (status: "given" | "not_given" | null, remarks?: string) => void; onError: (m: string) => void;
}) {
  const [label, style] = STATUS_PILL[s.status ?? "none"];
  return (
    <tr className="align-top">
      {marking && (
        <td className="px-2 py-2.5">
          {!s.status && <input type="checkbox" aria-label={`Select ${s.name}`} className="accent-[#ff7300]" checked={picked} disabled={pending} onChange={(e) => onPick(e.target.checked)} />}
        </td>
      )}
      <td className="px-3 py-2.5 text-ink">{s.niat_id}</td>
      <td className="px-3 py-2.5 text-ink">{s.name}</td>
      <td className="px-3 py-2.5 text-muted">{s.batch || "—"}</td>
      <td className="px-3 py-2.5">
        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${style}`}>{label}</span>
        {s.remarks && <p className="mt-1 max-w-xs whitespace-pre-line text-xs text-ink">{s.remarks}</p>}
        {s.marked_at && <p className="mt-0.5 text-[11px] text-muted">{(s.marked_by && names[s.marked_by]) || "—"} · {fmtStamp(s.marked_at)}</p>}
      </td>
      {marking && (
        <td className="px-3 py-2.5">
          {notGiven !== null ? (
            <div className="w-56">
              <textarea autoFocus value={notGiven} maxLength={1000} onChange={(e) => onNotGiven(e.target.value)} placeholder="Why wasn't it given? (required)"
                aria-label={`Why wasn't it given to ${s.name}`} className="filter-input min-h-16 w-full" />
              <div className="mt-1.5 flex gap-2">
                <button type="button" disabled={pending}
                  onClick={() => (notGiven.trim() ? onMark("not_given", notGiven) : onError("Write why it wasn't given."))}
                  className="rounded-full bg-danger px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">Save</button>
                <button type="button" disabled={pending} onClick={() => onNotGiven(null)} className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold text-ink">Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap justify-end gap-1.5">
              {s.status !== "given" && (
                <button type="button" disabled={pending} onClick={() => onMark("given")}
                  className="rounded-full border border-green-300 px-3 py-1 text-xs font-semibold text-green-800 hover:bg-green-50 disabled:opacity-60">Given</button>
              )}
              {s.status !== "not_given" && (
                <button type="button" disabled={pending} onClick={() => onNotGiven("")}
                  className="rounded-full border border-red-200 px-3 py-1 text-xs font-semibold text-danger hover:bg-red-50 disabled:opacity-60">Not given</button>
              )}
              {s.status && (
                <button type="button" disabled={pending} onClick={() => onMark(null)}
                  className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted hover:text-ink disabled:opacity-60">Undo</button>
              )}
            </div>
          )}
        </td>
      )}
    </tr>
  );
}
