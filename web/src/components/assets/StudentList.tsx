"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { getStudents, markStudents, replaceStudents, type StudentsResult } from "@/app/assets-actions";
import { fmtDay, hasConfirmed } from "@/lib/assets";
import {
  countsOf, distribution, filterStudents, previewLine, studentsSummary,
  type ParsedList, type StudentFilter, type StudentRow,
} from "@/lib/studentCsv";
import { CsvButton, Section, downloadTemplate, fmtStamp, pillBtn, useOpen, type RowDTO } from "./AssetBits";

const PAGE = 200;
const STATUS_PILL: Record<string, [string, string]> = {
  given: ["Given", "bg-green-100 text-green-800"],
  not_given: ["Not given", "bg-red-100 text-red-800"],
  none: ["Not marked", "bg-gray-100 text-gray-600"],
};

/** The Students line of a dispatch (0076). Loads the list only when opened.
 *  canManage = full admin (upload / replace); isAdmin = admin screen or an admin on a board (watch only);
 *  canMark = a ticked receiver who isn't a full admin (marking also needs the SE team's approval — 0077). */
export function StudentsSection({
  row, isAdmin, canManage, canMark, onToast,
}: {
  row: RowDTO; isAdmin: boolean; canManage: boolean; canMark: boolean; onToast: (tone: "ok" | "error", text: string) => void;
}) {
  const d = row.d;
  const router = useRouter();
  const [open, setOpen] = useOpen(`${d.id}:students`, false);
  const [data, setData] = useState<StudentsResult | null>(null);
  const [preview, setPreview] = useState<{ p: ParsedList; file: string } | null>(null);
  const [filter, setFilter] = useState<StudentFilter>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [notGiven, setNotGiven] = useState<{ id: string; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Load when the line is opened (and again after a replace, which clears `data`).
  useEffect(() => {
    if (!open || data) return;
    let alive = true;
    getStudents(d.id).then((r) => { if (alive) setData(r); });
    return () => { alive = false; };
  }, [open, data, d.id]);

  const students = data?.ok ? data.students : null;
  const counts = students ? countsOf(students) : row.studentCounts;
  const hasList = !!counts?.total;
  const confirmed = hasConfirmed(d);
  const marking = canMark && d.status === "approved";
  const shownAll = useMemo(() => (students ? filterStudents(students, filter, q) : []), [students, filter, q]);
  const shown = shownAll.slice(0, limit);
  const shownUnmarked = shown.filter((s) => !s.status);
  const allPicked = shownUnmarked.length > 0 && shownUnmarked.every((s) => picked.has(s.id));
  const chipCount = (f: StudentFilter) => (students ? filterStudents(students, f, "").length : 0);

  // Hidden: cancelled; staff when there's no list.
  if (d.status === "cancelled") return null;
  if (!isAdmin && !row.studentCounts?.total && !hasList) return null;

  const received = confirmed ? new Map(row.acks.map((a) => [a.item_id, a.qty_received])) : null;
  const dist = distribution(row.items, received, counts?.given ?? 0);
  const pct = counts?.total ? Math.round((counts.given / counts.total) * 100) : 0;

  function mark(ids: string[], status: "given" | "not_given" | null, remarks?: string, bulk?: boolean) {
    start(async () => {
      const r = await markStudents({ id: d.id, ids, status, remarks, bulk });
      if (!r.ok) return onToast("error", r.error);
      const byId = new Map(r.rows.map((x) => [x.id, x]));
      setData((cur) => (cur?.ok ? { ...cur, students: cur.students.map((s) => byId.get(s.id) ?? s), names: { ...cur.names, ...r.names } } : cur));
      setPicked(new Set());
      setNotGiven(null);
      if (bulk) onToast("ok", r.message);
    });
  }
  function saveList() {
    if (!preview) return;
    start(async () => {
      const r = await replaceStudents({ id: d.id, file: preview.file, students: preview.p.students });
      if (!r.ok) return onToast("error", r.error);
      onToast("ok", r.message);
      setPreview(null);
      setPicked(new Set());
      setData(null);
      router.refresh();
    });
  }

  const summary = d.no_students && !hasList ? "none for this dispatch" : studentsSummary(counts);
  return (
    <Section title="Students" summary={summary} open={open} onToggle={setOpen}>
      {!data ? (
        <p className="font-ui text-sm text-muted">Loading students…</p>
      ) : !data.ok ? (
        <p className="font-ui text-sm text-danger">{data.error}</p>
      ) : (
        <div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-ui text-sm font-semibold text-ink">
                Students{hasList ? ` · ${counts!.given.toLocaleString("en-IN")} of ${counts!.total.toLocaleString("en-IN")} given` : ""}
              </p>
              {hasList && d.student_list_file && (
                <p className="mt-0.5 font-ui text-xs text-muted">
                  List from {d.student_list_file}{row.studentListByName ? `, uploaded by ${row.studentListByName}` : ""}{d.student_list_at ? ` on ${fmtDay(d.student_list_at.slice(0, 10))}` : ""}
                </p>
              )}
              {!hasList && (
                <p className="mt-0.5 font-ui text-xs text-muted">{d.no_students ? "Sent as \u201cNo students for this dispatch\u201d." : "No student list yet."}</p>
              )}
            </div>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <CsvButton label={hasList ? "Replace student list" : "Upload student list (CSV)"} disabled={pending}
                  onParsed={(p, file) => setPreview({ p, file })} onError={(m) => onToast("error", m)} />
                <button type="button" className={pillBtn} onClick={downloadTemplate}>CSV template</button>
              </div>
            )}
          </div>

          {preview && (
            <div className="mt-3 rounded-2xl border border-accent/40 bg-accent-soft p-4">
              <p className="font-ui text-sm text-ink">{previewLine(preview.p, students ?? [])}</p>
              <p className="mt-0.5 font-ui text-xs text-muted">From {preview.file}</p>
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={pending} onClick={saveList}
                  className="rounded-full bg-accent px-4 py-2 font-ui text-xs font-semibold text-white hover:bg-accent-2 disabled:opacity-60">{pending ? "Saving…" : "Save list"}</button>
                <button type="button" disabled={pending} onClick={() => setPreview(null)} className={pillBtn}>Cancel</button>
              </div>
            </div>
          )}

          {hasList && (
            <>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-line-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Students given">
                <div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead className="text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="py-2 pr-3">Item</th><th className="px-3 py-2 text-right">Allocated</th><th className="px-3 py-2 text-right">Received</th>
                      <th className="px-3 py-2 text-right">Given to students</th><th className="py-2 pl-3 text-right">Left with university</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft font-ui">
                    {dist.map((x) => (
                      <tr key={x.id}>
                        <td className="py-2 pr-3 text-ink">{x.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{x.allocated.toLocaleString("en-IN")}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{x.received === null ? "—" : x.received.toLocaleString("en-IN")}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{x.given.toLocaleString("en-IN")}</td>
                        <td className={`py-2 pl-3 text-right tabular-nums ${x.left !== null && x.left < 0 ? "font-semibold text-danger" : ""}`}>{x.left === null ? "—" : x.left.toLocaleString("en-IN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {isAdmin && hasList && (
            <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-ui text-sm text-blue-900">The university team marks students. You can watch progress here.</p>
          )}
          {!isAdmin && canMark && d.status !== "approved" && (
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 font-ui text-sm text-amber-900">
              {d.status === "submitted"
                ? "Waiting for the SE team to approve what arrived. Then you can mark students."
                : "Confirm what arrived above first. Once the SE team approves it, you can mark students."}
            </p>
          )}

          {hasList && students && (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {([["all", "All"], ["pending", "Pending"], ["given", "Given"], ["not_given", "Not given"]] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setLimit(PAGE); }}
                    className={`rounded-full px-3 py-1.5 font-ui text-xs font-semibold ${filter === k ? "bg-ink text-white" : "border border-line text-muted hover:text-ink"}`}>
                    {l} · {chipCount(k).toLocaleString("en-IN")}
                  </button>
                ))}
                <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Search name, student ID, batch…"
                  aria-label="Search students" className="filter-input w-full sm:ml-auto sm:w-64" />
              </div>

              {marking && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 font-ui text-xs text-muted">
                    <input type="checkbox" className="accent-[#ff7300]" checked={allPicked} disabled={!shownUnmarked.length || pending}
                      onChange={(e) => setPicked(e.target.checked ? new Set(shownUnmarked.map((s) => s.id)) : new Set())} />
                    Select all shown not marked ({shownUnmarked.length.toLocaleString("en-IN")})
                  </label>
                  {picked.size > 0 && (
                    <button type="button" disabled={pending} onClick={() => mark([...picked], "given", undefined, true)}
                      className="rounded-full bg-success px-4 py-2 font-ui text-xs font-semibold text-white disabled:opacity-60">
                      Mark {picked.size.toLocaleString("en-IN")} selected as Given
                    </button>
                  )}
                </div>
              )}

              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-canvas text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      {marking && <th className="w-8 px-2 py-2"><span className="sr-only">Select</span></th>}
                      <th className="px-3 py-2">Student ID</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Batch</th>
                      <th className="px-3 py-2">Status</th>{marking && <th className="px-3 py-2"><span className="sr-only">Actions</span></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft font-ui">
                    {shown.map((s) => (
                      <StudentLine key={s.id} s={s} names={data.names} marking={marking} pending={pending}
                        picked={picked.has(s.id)}
                        onPick={(v) => setPicked((x) => { const n = new Set(x); if (v) n.add(s.id); else n.delete(s.id); return n; })}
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
                <button type="button" onClick={() => setLimit((n) => n + PAGE)} className={`${pillBtn} mt-3`}>
                  Show more ({(shownAll.length - shown.length).toLocaleString("en-IN")} left)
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
      <td className="px-3 py-2.5 text-ink">{s.student_id}</td>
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

