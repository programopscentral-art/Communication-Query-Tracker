"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { getStudents, saveDispatch } from "@/app/assets-actions";
import { parsedSummary, type ParsedList, type StudentIn } from "@/lib/studentCsv";
import {
  CONDITIONS, days, formProblem, hourLabel, isBlankLine, isPoc, istToday, slotOf, sortReceivers, splitLine,
  type AssetTiming, type Condition, type ItemLine, type Receiver,
} from "@/lib/assets";
import { CsvButton, Label, PhotoPicker, downloadTemplate, pillBtn, type PickedPhoto } from "./AssetBits";

export type FormInit = {
  id?: string;
  code?: string;
  university_id: string;
  event_name: string;
  origin: string;
  dispatch_date: string;
  courier: string;
  tracking_id: string;
  tracking_url: string;
  expected_delivery: string;
  note: string;
  packed_photos: PickedPhoto[];
  receipt_photos: PickedPhoto[];
  receivers: string[];
  items: Omit<ItemLine, "key">[];
  /** 0076: "No students for this dispatch", and the list already attached (edit). */
  noStudents: boolean;
  existingList: { count: number; file: string | null } | null;
};

export const emptyLine = (): Omit<ItemLine, "key"> => ({ name: "", category: "", asset_tag: "", serial: "", qty: "1", condition: "New", remarks: "" });
export const blankForm = (): FormInit => ({
  university_id: "", event_name: "", origin: "Hyderabad", dispatch_date: istToday(), courier: "", tracking_id: "", tracking_url: "",
  expected_delivery: "", note: "", packed_photos: [], receipt_photos: [], receivers: [], items: [emptyLine()],
  noStudents: false, existingList: null,
});

let keySeq = 0;
const newKey = () => `l${++keySeq}`;

export function DispatchForm({
  init, universities, staffByUni, timing, suggestions, nextCode, onClose, onSaved, onError,
}: {
  init: FormInit;
  universities: { id: string; name: string }[];
  staffByUni: Record<string, Receiver[]>;
  timing: AssetTiming;
  suggestions: { events: string[]; couriers: string[]; categories: string[]; products: string[] };
  nextCode: string;
  onClose: () => void;
  onSaved: (message: string, id?: string) => void;
  onError: (message: string) => void;
}) {
  const editing = !!init.id;
  const [f, setF] = useState(() => ({ ...init, items: init.items.map((i) => ({ ...i, key: newKey() })) }));
  const [pending, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  // Students (0076): a new upload, or the list already attached (edit) until it's removed / replaced.
  const [upload, setUpload] = useState<{ p: ParsedList; file: string } | null>(null);
  const [existing, setExisting] = useState(init.existingList);
  const [existingRows, setExistingRows] = useState<StudentIn[] | null>(null);
  const [noStudents, setNoStudents] = useState(init.noStudents);
  const [tried, setTried] = useState(false);
  const hasStudents = !!upload || !!existing;
  const listChanged = !!upload || (!!init.existingList && !existing);
  const studentsBad = tried && !hasStudents && !noStudents;
  useEffect(() => {
    if (!init.id || !init.existingList) return;
    let alive = true;
    getStudents(init.id).then((r) => {
      if (alive && r.ok) setExistingRows(r.students.slice(0, 3).map((x) => ({ student_id: x.student_id, name: x.name, batch: x.batch ?? "" })));
    });
    return () => { alive = false; };
  }, [init.id, init.existingList]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const staff = useMemo(() => sortReceivers(staffByUni[f.university_id] ?? []), [staffByUni, f.university_id]);
  // On edit, someone ticked earlier who is no longer active staff there is still shown (so they can be unticked).
  const tickedOutside = f.receivers.filter((id) => !staff.some((s) => s.boa_id === id));

  function chooseUniversity(id: string) {
    const list = staffByUni[id] ?? [];
    setF((x) => ({ ...x, university_id: id, receivers: list.filter(isPoc).map((s) => s.boa_id) }));
  }
  const setLine = (key: string, patch: Partial<ItemLine>) => set("items", f.items.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function submit() {
    setTried(true);
    const problem = formProblem({ ...f, hasStudents, noStudents });
    if (problem) return onError(problem);
    start(async () => {
      const r = await saveDispatch({
        id: f.id,
        university_id: f.university_id, event_name: f.event_name, origin: f.origin, dispatch_date: f.dispatch_date, courier: f.courier,
        tracking_id: f.tracking_id, tracking_url: f.tracking_url, expected_delivery: f.expected_delivery, note: f.note,
        packed_photos: f.packed_photos.map((p) => p.path), receipt_photos: f.receipt_photos.map((p) => p.path), receivers: f.receivers,
        items: f.items.filter((l) => !isBlankLine(l)).map((l) => ({ name: l.name, category: l.category, asset_tag: l.asset_tag, serial: l.serial, qty: l.qty, condition: l.condition, remarks: l.remarks })),
        no_students: noStudents && !hasStudents,
        ...(listChanged ? { students: upload ? upload.p.students : [], student_file: upload?.file ?? null } : {}),
      });
      if (r.ok) onSaved(r.message, r.id);
      else onError(r.error);
    });
  }

  const input = "filter-input w-full";
  return (
    <div ref={top} className="card mt-6 p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-extrabold text-ink">{editing ? `Edit ${init.code}` : "New dispatch"}</h2>
          <p className="mt-1 font-ui text-xs text-muted">{editing ? "University stays fixed" : `${nextCode} · assigned on send`}</p>
        </div>
        <button type="button" onClick={onClose} className="font-ui text-sm font-semibold text-muted hover:text-ink">✕ Close</button>
      </div>

      <datalist id="asset-events">{suggestions.events.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="asset-couriers">{suggestions.couriers.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="asset-categories">{suggestions.categories.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="asset-products">{suggestions.products.map((x) => <option key={x} value={x} />)}</datalist>

      <fieldset disabled={pending} className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label="Dispatch date"><input type="date" className={input} value={f.dispatch_date} onChange={(e) => set("dispatch_date", e.target.value)} /></Field>
        <Field label="Dispatch location"><input className={input} value={f.origin} maxLength={100} onChange={(e) => set("origin", e.target.value)} /></Field>
        <Field label="University and campus">
          <select className={input} value={f.university_id} disabled={editing} onChange={(e) => chooseUniversity(e.target.value)}>
            <option value="">Choose the university…</option>
            {universities.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="For event (optional)"><input className={input} list="asset-events" maxLength={200} value={f.event_name} onChange={(e) => set("event_name", e.target.value)} /></Field>

        <div className="sm:col-span-2">
          <Label>Receiving staff</Label>
          {!f.university_id ? (
            <p className="mt-1 font-ui text-sm text-muted">Choose the university first.</p>
          ) : !staff.length && !tickedOutside.length ? (
            <p className="mt-1 font-ui text-sm text-danger">No active staff are linked to this university (Admin → Staff).</p>
          ) : (
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
              {staff.map((s) => (
                <label key={s.boa_id} className="flex cursor-pointer items-start gap-2 rounded-xl border border-line px-3 py-2 hover:border-accent">
                  <input type="checkbox" className="mt-0.5 accent-[#ff7300]" checked={f.receivers.includes(s.boa_id)}
                    onChange={(e) => set("receivers", e.target.checked ? [...f.receivers, s.boa_id] : f.receivers.filter((x) => x !== s.boa_id))} />
                  <span className="font-ui text-sm text-ink">
                    {s.name} <span className="text-muted">· {slotOf(s)}{s.employee_id ? ` · ${s.employee_id}` : ""}</span>
                  </span>
                </label>
              ))}
              {tickedOutside.map((id) => (
                <label key={id} className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                  <input type="checkbox" className="mt-0.5" checked onChange={() => set("receivers", f.receivers.filter((x) => x !== id))} />
                  <span className="font-ui text-sm text-amber-900">Ticked earlier, no longer active staff here — untick to remove</span>
                </label>
              ))}
            </div>
          )}
          <p className="mt-1.5 font-ui text-xs text-muted">Ticked people get the Teams reminders and can confirm it. PM and COS are tagged on the escalation anyway.</p>
        </div>

        <Field label="Courier partner"><input className={input} list="asset-couriers" maxLength={100} value={f.courier} onChange={(e) => set("courier", e.target.value)} /></Field>
        <Field label="Tracking ID / AWB (optional)"><input className={input} maxLength={100} value={f.tracking_id} onChange={(e) => set("tracking_id", e.target.value)} /></Field>
        <Field label="Tracking URL (optional)"><input className={input} type="url" placeholder="https://…" maxLength={1000} value={f.tracking_url} onChange={(e) => set("tracking_url", e.target.value)} /></Field>
        <Field label="Expected delivery"><input type="date" className={input} value={f.expected_delivery} onChange={(e) => set("expected_delivery", e.target.value)} /></Field>

        <div className="sm:col-span-2">
          <Label>Products</Label>
          <div className="mt-1.5 space-y-3">
            {f.items.map((l, idx) => {
              const qty = Number(l.qty);
              return (
                <div key={l.key} className="rounded-2xl border border-line bg-canvas p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-ui text-xs font-semibold text-muted">Product {idx + 1}</span>
                    <div className="flex items-center gap-3">
                      {Number.isInteger(qty) && qty > 1 && qty <= 200 && (
                        <button type="button" className="font-ui text-xs font-semibold text-accent hover:underline"
                          onClick={() => set("items", f.items.flatMap((x) => (x.key === l.key ? splitLine(x, newKey) : [x])))}>
                          Split into {qty} units
                        </button>
                      )}
                      <button type="button" disabled={f.items.length === 1} className="font-ui text-xs font-semibold text-muted hover:text-danger disabled:opacity-40"
                        onClick={() => set("items", f.items.filter((x) => x.key !== l.key))}>Remove</button>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Product name"><input className={input} list="asset-products" maxLength={200} value={l.name} onChange={(e) => setLine(l.key, { name: e.target.value })} /></Field>
                    <Field label="Category"><input className={input} list="asset-categories" maxLength={100} value={l.category} onChange={(e) => setLine(l.key, { category: e.target.value })} /></Field>
                    <Field label="Asset tag (optional)"><input className={input} maxLength={100} value={l.asset_tag} onChange={(e) => setLine(l.key, { asset_tag: e.target.value })} /></Field>
                    <Field label="Serial number (optional)"><input className={input} maxLength={100} value={l.serial} onChange={(e) => setLine(l.key, { serial: e.target.value })} /></Field>
                    <Field label="Quantity"><input type="number" min={1} step={1} className={input} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></Field>
                    <Field label="Condition">
                      <select className={input} value={l.condition} onChange={(e) => setLine(l.key, { condition: e.target.value as Condition })}>
                        {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
                      </select>
                    </Field>
                    <div className="sm:col-span-3"><Field label="Remarks (optional)"><input className={input} maxLength={1000} value={l.remarks} onChange={(e) => setLine(l.key, { remarks: e.target.value })} /></Field></div>
                  </div>
                </div>
              );
            })}
          </div>
          <button type="button" onClick={() => set("items", [...f.items, { ...emptyLine(), key: newKey() }])}
            className="mt-3 rounded-full border border-line px-3.5 py-2 font-ui text-xs font-semibold text-ink hover:border-accent hover:text-accent">+ Add product</button>
        </div>

        <div className="sm:col-span-2">
          <Label>Students who receive these items</Label>
          <StudentsBox
            upload={upload} existing={existing} existingRows={existingRows} noStudents={noStudents} bad={studentsBad}
            linkedTo={linkedText(universities.find((u) => u.id === f.university_id)?.name, f.event_name)}
            onUpload={(p, file) => { setUpload({ p, file }); setNoStudents(false); }}
            onRemove={() => { setUpload(null); setExisting(null); }}
            onNoStudents={setNoStudents}
            onError={onError} />
        </div>

        <PhotoPicker scope="se" label="Courier receipt photo (optional, up to 3)" value={f.receipt_photos} onChange={(v) => set("receipt_photos", v)} />
        <PhotoPicker scope="se" label="Packed box photo (optional, up to 3)" value={f.packed_photos} onChange={(v) => set("packed_photos", v)} />
        <div className="sm:col-span-2">
          <Field label="Dispatch remarks (optional)"><textarea className={`${input} min-h-20`} maxLength={2000} value={f.note} onChange={(e) => set("note", e.target.value)} /></Field>
        </div>
      </fieldset>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="button" onClick={submit} disabled={pending}
          className="rounded-full bg-accent px-5 py-2.5 font-ui text-sm font-semibold text-white shadow-[0_8px_30px_-8px_rgba(255,115,0,0.5)] hover:bg-accent-2 disabled:opacity-60">
          {pending ? "Saving…" : editing ? "Save changes" : "Send dispatch"}
        </button>
        <button type="button" onClick={onClose} disabled={pending} className="rounded-full border border-line px-5 py-2.5 font-ui text-sm font-semibold text-ink hover:border-accent hover:text-accent">Cancel</button>
        <p className="font-ui text-xs text-muted">
          {editing ? "Only newly ticked people get a Teams card." : `The ticked people get a Teams card now, a reminder ${days(timing.remindDays)} after the expected date (${hourLabel(timing.remindHour)}), and PM / COS are tagged after ${days(timing.escalateDays)}.`}
        </p>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <Label>{label}</Label>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function linkedText(university: string | undefined, event: string): string {
  const parts = [university || "the university", event.trim()].filter(Boolean);
  return `Linked to ${parts.join(", ")} and every product above.`;
}

function StudentsBox({
  upload, existing, existingRows, noStudents, bad, linkedTo, onUpload, onRemove, onNoStudents, onError,
}: {
  upload: { p: ParsedList; file: string } | null;
  existing: { count: number; file: string | null } | null;
  existingRows: StudentIn[] | null;
  noStudents: boolean;
  bad: boolean;
  linkedTo: string;
  onUpload: (p: ParsedList, file: string) => void;
  onRemove: () => void;
  onNoStudents: (v: boolean) => void;
  onError: (m: string) => void;
}) {
  const rows = upload ? upload.p.students.slice(0, 3) : existingRows ?? [];
  const total = upload ? upload.p.students.length : existing?.count ?? 0;
  if (upload || existing) {
    const line = upload ? parsedSummary(upload.p, upload.file)
      : `${existing!.count.toLocaleString("en-IN")} student${existing!.count === 1 ? "" : "s"}${existing!.file ? ` from ${existing!.file}` : ""}`;
    return (
      <div className="mt-1.5 rounded-2xl border border-green-200 bg-green-50 p-4">
        <p className="font-ui text-sm text-green-900"><span className="font-semibold">{line}.</span> {linkedTo}</p>
        {rows.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[420px] font-ui text-sm">
              <thead className="text-left text-[10px] uppercase tracking-wider text-green-900/70">
                <tr><th className="py-1 pr-3">Student ID</th><th className="py-1 pr-3">Name</th><th className="py-1">Batch</th></tr>
              </thead>
              <tbody className="text-green-950">
                {rows.map((x) => <tr key={x.student_id}><td className="py-1 pr-3">{x.student_id}</td><td className="py-1 pr-3">{x.name}</td><td className="py-1">{x.batch || "—"}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
        {total > rows.length && rows.length > 0 && <p className="mt-1 font-ui text-xs text-green-900/80">…and {(total - rows.length).toLocaleString("en-IN")} more</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <CsvButton label="Replace CSV" onParsed={onUpload} onError={onError} />
          <button type="button" onClick={onRemove} className="rounded-full border border-red-200 bg-white px-3.5 py-2 font-ui text-xs font-semibold text-danger hover:bg-red-50">Remove</button>
        </div>
      </div>
    );
  }
  return (
    <div className={`mt-1.5 rounded-2xl border bg-canvas p-4 ${bad ? "border-red-400 ring-2 ring-red-200" : "border-line"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <CsvButton label="Upload student CSV" primary onParsed={onUpload} onError={onError} />
        <button type="button" className={pillBtn} onClick={downloadTemplate}>CSV template</button>
        <span className="font-ui text-xs text-muted">Columns: Name, Student ID, Batch</span>
      </div>
      <label className="mt-3 flex cursor-pointer items-center gap-2 font-ui text-sm text-ink">
        <input type="checkbox" className="accent-[#ff7300]" checked={noStudents} onChange={(e) => onNoStudents(e.target.checked)} />
        No students for this dispatch (e.g. cameras that come back)
      </label>
      {bad && <p className="mt-2 font-ui text-xs text-danger">Upload the student CSV, or tick &ldquo;No students for this dispatch&rdquo;.</p>}
    </div>
  );
}
