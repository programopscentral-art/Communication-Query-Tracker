"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteDispatch, remindDispatch, reviewDispatch } from "@/app/assets-actions";
import {
  ACK_FILTER_LABEL, NO_STUDENTS, STAT_CARDS, dueDate, escalationDate, fmtDay, hourLabel, inStat, isWaiting, itemsSummary, matchesFilters, missingLines, shownStatus, istToday, type AckFilter, type AssetTiming, type Filters, type Receiver, type StatFilter,
} from "@/lib/assets";
import type { SavedList } from "@/lib/assetQueries";
import type { UniRef } from "@/lib/studentCsv";
import {
  DispatchFacts, HistorySection, ItemsSection, Label, Photos, StatusPill, Toast, fmtStamp, studentTotals, useToast, type RowDTO,
} from "./AssetBits";
import { StudentsSection } from "./StudentList";
import { StudentLists } from "./StudentLists";
import { DispatchForm, blankForm, emptyLine, type FormInit } from "./DispatchForm";

const TONE: Record<string, string> = {
  ink: "text-ink", amber: "text-warn", red: "text-danger", blue: "text-info", green: "text-success", muted: "text-muted",
};
const DOT: Record<string, string> = {
  ink: "bg-ink", amber: "bg-warn", red: "bg-danger", blue: "bg-info", green: "bg-success", muted: "bg-muted",
};
const EMPTY: Filters = { q: "", mine: true, uni: "", cat: "", product: "", staff: "", from: "", to: "", ack: "" };

export function AdminAssets({
  rows, urls, me, canEdit, universities, staffByUni, suggestions, nextCode, initialSelected, timing, lists, listUniversities,
}: {
  /** Saved student lists (0078). */
  lists: SavedList[];
  /** Universities a list CSV may name: every one not concealed (hidden included). */
  /** null = the page couldn't read them. */
  listUniversities: UniRef[] | null;
  rows: RowDTO[];
  urls: Record<string, string>;
  me: string;
  canEdit: boolean;
  universities: { id: string; name: string }[];
  staffByUni: Record<string, Receiver[]>;
  suggestions: { events: string[]; couriers: string[]; categories: string[]; products: string[] };
  nextCode: string;
  initialSelected: string | null;
  /** Settings → Assets reminders (0075). */
  timing: AssetTiming;
}) {
  const router = useRouter();
  const today = istToday();
  const { toast, show, clear } = useToast();
  const [f, setF] = useState<Filters>(() => (initialSelected && !rows.some((r) => r.d.id === initialSelected && r.d.created_by === me) ? { ...EMPTY, mine: false } : EMPTY));
  const [stat, setStat] = useState<StatFilter>("all");
  const [sel, setSel] = useState<string | null>(initialSelected);
  const [form, setForm] = useState<FormInit | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [tab, setTab] = useState<"dispatches" | "lists">("dispatches");
  const usedBy = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const r of rows) if (r.d.student_list_id) (m[r.d.student_list_id] ??= []).push(r.d.code);
    for (const k of Object.keys(m)) m[k].sort();
    return m;
  }, [rows]);

  const full = useMemo(() => rows.map((r) => ({ ...r, ackMap: new Map(r.acks.map((a) => [a.item_id, a])) })), [rows]);
  const filtered = full.filter((r) => matchesFilters({ ...r, acks: r.ackMap }, f, me));
  const counts = Object.fromEntries(STAT_CARDS.map((c) => [c.key, filtered.filter((r) => inStat(r.d, c.key, today, timing)).length])) as Record<StatFilter, number>;
  const shown = filtered.filter((r) => inStat(r.d, stat, today, timing));
  const selected = full.find((r) => r.d.id === sel) ?? null;

  const anyFilter = f.q || f.uni || f.cat || f.product || f.staff || f.from || f.to || f.ack;
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));
  const opts = useMemo(() => ({
    unis: [...new Map(rows.map((r) => [r.d.university_id, r.universityName])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    cats: [...new Set(rows.flatMap((r) => r.items.map((i) => i.category)))].sort(),
    products: [...new Set(rows.flatMap((r) => r.items.map((i) => i.name)))].sort(),
    staff: [...new Map(rows.flatMap((r) => r.receivers.map((x) => [x.boa_id, x.name] as const))).entries()].sort((a, b) => a[1].localeCompare(b[1])),
  }), [rows]);

  const exportQs = new URLSearchParams(Object.entries({
    q: f.q, mine: f.mine ? "1" : "0", uni: f.uni, cat: f.cat, product: f.product, staff: f.staff, from: f.from, to: f.to, ack: f.ack, stat,
  }).filter(([, v]) => v !== "")).toString();

  function openForm(init: FormInit) {
    setForm(init);
    setFormKey((k) => k + 1);
    setTab("dispatches");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function editInit(r: RowDTO): FormInit {
    const d = r.d;
    const photo = (p: string) => ({ path: p, url: urls[p] ?? "" });
    return {
      id: d.id, code: d.code, university_id: d.university_id, event_name: d.event_name ?? "", origin: d.origin, dispatch_date: d.dispatch_date,
      courier: d.courier, tracking_id: d.tracking_id ?? "", tracking_url: d.tracking_url ?? "", expected_delivery: d.expected_delivery,
      note: d.note ?? "", packed_photos: d.packed_photos.map(photo), receipt_photos: d.receipt_photos.map(photo),
      receivers: r.receivers.map((x) => x.boa_id),
      noStudents: d.no_students,
      listId: d.no_students ? "" : d.student_list_id ?? "",
      // The list was deleted since: it has to be picked again to save.
      deletedListName: !d.no_students && !d.student_list_id ? d.student_list_name : null,
      items: r.items.map((i) => ({
        name: i.name, category: i.category, asset_tag: i.asset_tag ?? "", serial: i.serial ?? "", qty: String(i.qty), condition: i.condition, remarks: i.remarks ?? "",
        match: d.no_students || !d.student_list_id ? "" : i.student_product ?? NO_STUDENTS,
        onlyNew: !!i.student_only_new, auto: false,
      })),
    };
  }
  function missingInit(r: RowDTO & { ackMap: Map<string, RowDTO["acks"][number]> }): FormInit {
    const active = new Set((staffByUni[r.d.university_id] ?? []).map((s) => s.boa_id));
    return {
      ...blankForm(), university_id: r.d.university_id, event_name: r.d.event_name ?? "",
      receivers: r.receivers.map((x) => x.boa_id).filter((id) => active.has(id)),
      items: missingLines(r.items, r.ackMap).map((l) => ({ ...emptyLine(), ...l, asset_tag: l.asset_tag ?? "", serial: l.serial ?? "", remarks: l.remarks ?? "", qty: String(l.qty) })),
    };
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="eyebrow mb-2">Events</p>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">Assets</h1>
          <p className="mt-2 max-w-2xl font-ui text-sm text-muted">Cameras, trophies and other materials sent to universities, and whether they arrived.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a href={`/admin/assets/export?${exportQs}`} className="rounded-full border border-line px-4 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent">⬇ Export CSV</a>
          {canEdit && (
            <button type="button" onClick={() => openForm(blankForm())}
              className="rounded-full bg-accent px-4 py-2 font-ui text-xs font-semibold text-white shadow-[0_8px_30px_-8px_rgba(255,115,0,0.5)] hover:bg-accent-2">+ New dispatch</button>
          )}
        </div>
      </div>

      <div className="mt-5 inline-flex rounded-full border border-line bg-white p-0.5 font-ui text-sm font-semibold" role="tablist">
        {([["dispatches", "Dispatches"], ["lists", `Student lists · ${lists.length}`]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`rounded-full px-4 py-1.5 ${tab === k ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>{l}</button>
        ))}
      </div>

      {tab === "lists" && (
        <StudentLists lists={lists} usedBy={usedBy} universities={listUniversities} canEdit={canEdit} onToast={show} onSaved={() => router.refresh()} />
      )}

      {form && canEdit && tab === "dispatches" && (
        <DispatchForm
          key={formKey}
          init={form}
          universities={universities}
          staffByUni={staffByUni}
          lists={lists}
          timing={timing}
          suggestions={suggestions}
          nextCode={nextCode}
          onClose={() => setForm(null)}
          onError={(m) => show("error", m)}
          onSaved={(m, id) => {
            show("ok", m);
            setForm(null);
            if (id) setSel(id);
            router.refresh();
          }}
        />
      )}

      {tab === "dispatches" && (<>
      {/* stat cards = status filter */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {STAT_CARDS.map((c) => (
          <button key={c.key} type="button" onClick={() => setStat(c.key)} aria-pressed={stat === c.key}
            className={`card p-4 text-left transition-transform hover:-translate-y-0.5 ${stat === c.key ? "ring-2 ring-accent" : ""}`}>
            <span className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${DOT[c.tone]}`} /><span className="font-ui text-[10px] font-semibold uppercase tracking-wider text-muted">{c.label}</span></span>
            <span className={`mt-2 block font-ui text-2xl font-bold ${TONE[c.tone]}`}>{counts[c.key]}</span>
          </button>
        ))}
      </div>

      {/* filters */}
      <div className="card mt-4 flex flex-wrap items-center gap-3 p-4">
        <input value={f.q} onChange={(e) => set("q", e.target.value)} placeholder="Search code, university, courier, tracking ID, staff, event, product, tag, serial…" className="filter-input w-full sm:w-96" />
        <div className="flex rounded-full border border-line p-0.5 font-ui text-xs font-semibold">
          {([[true, "Mine"], [false, "Everyone"]] as const).map(([v, l]) => (
            <button key={l} type="button" onClick={() => set("mine", v)} aria-pressed={f.mine === v}
              className={`rounded-full px-3 py-1.5 ${f.mine === v ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>{l}</button>
          ))}
        </div>
        <Sel label="University" value={f.uni} onChange={(v) => set("uni", v)} options={opts.unis} />
        <Sel label="Asset category" value={f.cat} onChange={(v) => set("cat", v)} options={opts.cats.map((x) => [x, x])} />
        <Sel label="Product name" value={f.product} onChange={(v) => set("product", v)} options={opts.products.map((x) => [x, x])} />
        <Sel label="Receiving staff" value={f.staff} onChange={(v) => set("staff", v)} options={opts.staff} />
        <label className="flex items-center gap-1.5 font-ui text-xs text-muted">Dispatched from <input type="date" className="filter-input" value={f.from} onChange={(e) => set("from", e.target.value)} /></label>
        <label className="flex items-center gap-1.5 font-ui text-xs text-muted">to <input type="date" className="filter-input" value={f.to} onChange={(e) => set("to", e.target.value)} /></label>
        <Sel label="Acknowledgement" value={f.ack} onChange={(v) => set("ack", v as AckFilter | "")} options={(Object.keys(ACK_FILTER_LABEL) as AckFilter[]).map((k) => [k, ACK_FILTER_LABEL[k]])} />
        {anyFilter && <button type="button" onClick={() => setF((x) => ({ ...EMPTY, mine: x.mine }))} className="font-ui text-sm text-muted hover:text-ink">Clear filters</button>}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* list */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="bg-canvas text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                <tr><th className="px-4 py-3">Dispatch</th><th className="px-4 py-3">University</th><th className="px-4 py-3">Items</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {shown.map((r) => {
                  const s = shownStatus(r.d, today, timing);
                  return (
                    <tr key={r.d.id} onClick={() => setSel(r.d.id)} className={`cursor-pointer align-top hover:bg-canvas ${sel === r.d.id ? "bg-accent-soft" : ""}`}>
                      <td className="px-4 py-3">
                        <button type="button" className="text-left font-ui font-semibold text-ink" onClick={() => setSel(r.d.id)}>{r.d.code}</button>
                        <p className="font-ui text-xs text-muted">Sent {fmtDay(r.d.dispatch_date)} · by {r.raiser}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-ui text-sm text-ink">{r.universityName}</p>
                        <p className="font-ui text-xs text-muted">{r.receivers.map((x) => x.name).join(", ")}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-ui text-sm text-ink">{itemsSummary(r.items)}</p>
                        {r.d.event_name && <p className="font-ui text-xs text-muted">{r.d.event_name}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill s={s} />
                        {isWaiting(r.d) && <p className="mt-1 font-ui text-xs text-muted">Due {fmtDay(dueDate(r.d, timing))}</p>}
                        {(() => {
                          const t = studentTotals(r);
                          return t && r.d.status !== "cancelled" && (
                            <div className="mt-1.5 w-28">
                              <p className="font-ui text-xs text-muted">Students {t.given.toLocaleString("en-IN")}/{t.total.toLocaleString("en-IN")}</p>
                              <div className="mt-1 h-1 overflow-hidden rounded-full bg-line-soft">
                                <div className="h-full rounded-full bg-success" style={{ width: `${Math.round((t.given / t.total) * 100)}%` }} />
                              </div>
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={4} className="px-4 py-10 text-center font-ui text-sm text-muted">No dispatches match.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        {/* detail */}
        <div>
          {selected ? (
            <Detail key={selected.d.id} r={selected} urls={urls} canEdit={canEdit} today={today} timing={timing}
              onToast={show}
              onEdit={() => openForm(editInit(selected))}
              onMissing={() => openForm(missingInit(selected))}
              onDeleted={() => { setSel(null); setForm(null); }}
              refresh={() => router.refresh()} />
          ) : (
            <div className="card flex min-h-40 items-center justify-center p-6 font-ui text-sm text-muted">Pick a dispatch to see its details.</div>
          )}
        </div>
      </div>
      </>)}
      <Toast t={toast} onClose={clear} />
    </div>
  );
}

function Sel({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[] }) {
  return (
    <select aria-label={label} className="filter-input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}: all</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

function Detail({
  r, urls, canEdit, today, timing, onToast, onEdit, onMissing, onDeleted, refresh,
}: {
  onDeleted: () => void;
  r: RowDTO & { ackMap: Map<string, RowDTO["acks"][number]> };
  urls: Record<string, string>;
  canEdit: boolean;
  today: string;
  timing: AssetTiming;
  onToast: (tone: "ok" | "error", text: string) => void;
  onEdit: () => void;
  onMissing: () => void;
  refresh: () => void;
}) {
  const d = r.d;
  const [pending, start] = useTransition();
  const [deleting, setDeleting] = useState(false);
  const [remarks, setRemarks] = useState("");
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, after?: () => void) =>
    start(async () => {
      const res = await fn();
      if (res.ok) { onToast("ok", res.message); after?.(); refresh(); } else onToast("error", res.error);
    });
  const s = shownStatus(d, today, timing);
  const waiting = isWaiting(d);
  const hasMissing = d.status === "approved" && missingLines(r.items, r.ackMap).length > 0;

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="font-display text-2xl font-extrabold text-ink">{d.code}</h2>
          <StatusPill s={s} />
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {waiting && (
              <button type="button" disabled={pending} onClick={() => run(() => remindDispatch({ id: d.id }))}
                className="rounded-full border border-line px-3.5 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60">Send reminder now</button>
            )}
            {d.status === "open" && (
              <>
                <button type="button" disabled={pending} onClick={onEdit} className="rounded-full border border-line px-3.5 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent">Edit</button>
                <button type="button" disabled={pending} onClick={() => setDeleting(true)}
                  className="rounded-full bg-danger px-3.5 py-2 font-ui text-xs font-semibold text-white hover:opacity-90">Delete dispatch</button>
              </>
            )}
          </div>
        )}
      </div>

      {deleting && d.status === "open" && (
        <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-4">
          <p className="font-ui text-sm text-red-900">
            Delete {d.code}? It&rsquo;s removed for everyone and its reminders stop. {r.receivers.map((x) => x.name).join(", ") || "The receivers"} get a Teams card saying it was withdrawn. This can&rsquo;t be undone.
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={pending}
              onClick={() => run(() => deleteDispatch({ id: d.id }), () => { setDeleting(false); onDeleted(); })}
              className="rounded-full bg-danger px-4 py-2 font-ui text-xs font-semibold text-white disabled:opacity-60">{pending ? "Deleting…" : "Delete"}</button>
            <button type="button" onClick={() => setDeleting(false)} className="rounded-full border border-line bg-white px-4 py-2 font-ui text-xs font-semibold text-ink">Keep it</button>
          </div>
        </div>
      )}
      {d.status === "cancelled" && (
        <p className="mt-4 rounded-xl border border-line bg-canvas px-4 py-3 font-ui text-sm text-ink">
          Cancelled by {r.cancelledByName ?? "—"} on {fmtStamp(d.cancelled_at)}: {d.cancel_reason}
        </p>
      )}

      <div className="mt-5"><DispatchFacts row={r} /></div>
      {d.note && <div className="mt-4"><Label>Note</Label><p className="mt-0.5 whitespace-pre-line font-ui text-sm text-ink">{d.note}</p></div>}
      <div className="mt-4 flex flex-wrap gap-6">
        <Photos label="Packed box" paths={d.packed_photos} urls={urls} />
        <Photos label="Courier receipt" paths={d.receipt_photos} urls={urls} />
      </div>

      {waiting && (
        <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-ui text-sm text-blue-900">
          Waiting for {r.receivers.map((x) => x.name).join(", ") || "the receivers"} to confirm what arrived. Teams reminder on {fmtDay(dueDate(d, timing))} at {hourLabel(timing.remindHour)}; {r.escalationNames || "PM and COS"} tagged on {fmtDay(escalationDate(d, timing))}.
        </p>
      )}
      {d.status === "sentback" && d.review_remark && (
        <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-ui text-sm text-red-900">
          Sent back {d.rounds > 1 ? `(${d.rounds}×) ` : ""}by {r.reviewedByName ?? "—"} on {fmtStamp(d.reviewed_at)}: {d.review_remark}
        </p>
      )}

      {d.status === "submitted" && (
        <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 p-4">
          <p className="font-ui text-sm font-semibold text-blue-900">Awaiting approval</p>
          {d.rounds > 0 && d.review_remark && (
            <p className="mt-1 font-ui text-xs text-blue-900">🔁 Resubmitted — last sent back by {r.reviewedByName ?? "—"} on {fmtStamp(d.reviewed_at)}, asking for: {d.review_remark}</p>
          )}
          {canEdit ? (
            <>
              <textarea className="filter-input mt-2 min-h-20 w-full" maxLength={1000} placeholder="Remarks (optional to approve, required to send back)" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={pending} onClick={() => run(() => reviewDispatch({ id: d.id, decision: "approve", remarks }))}
                  className="rounded-full bg-success px-4 py-2 font-ui text-xs font-semibold text-white disabled:opacity-60">Approve</button>
                <button type="button" disabled={pending}
                  onClick={() => (remarks.trim() ? run(() => reviewDispatch({ id: d.id, decision: "send_back", remarks })) : onToast("error", "Write remarks so the university knows what to fix."))}
                  className="rounded-full border border-red-200 bg-white px-4 py-2 font-ui text-xs font-semibold text-danger disabled:opacity-60">Send back</button>
              </div>
            </>
          ) : <p className="mt-1 font-ui text-xs text-blue-900">A full admin approves or sends it back.</p>}
        </div>
      )}
      {hasMissing && canEdit && (
        <button type="button" onClick={onMissing} className="mt-3 rounded-full bg-accent px-4 py-2 font-ui text-xs font-semibold text-white hover:bg-accent-2">New dispatch for missing items</button>
      )}

      <div className="mt-6">
        <ItemsSection row={r} urls={urls} defaultOpen={d.status === "submitted"} />
        <StudentsSection row={r} isAdmin canMark={false} onToast={onToast} />
        <HistorySection row={r} />
      </div>
    </div>
  );
}

