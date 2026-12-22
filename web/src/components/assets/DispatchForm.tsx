"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { getListMatches, saveDispatch, type ListMatch } from "@/app/assets-actions";
import { autoMatch } from "@/lib/studentCsv";
import {
  CONDITIONS, NO_STUDENTS, days, formProblem, hourLabel, isBlankLine, isPoc, istToday, slotOf, sortReceivers, splitLine, studentProblem,
  type AssetTiming, type Condition, type ItemLine, type Receiver,
} from "@/lib/assets";
import { Label, PhotoPicker, type PickedPhoto } from "./AssetBits";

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
  /** Students (0078): "No students for this dispatch", or the saved list (id; "" = none picked). On edit, the name
   *  of a list that has since been deleted (it has to be picked again). */
  noStudents: boolean;
  listId: string;
  deletedListName?: string | null;
};
/** A saved list as the form's dropdown needs it: rows / products per university. */
export type PickerList = { id: string; name: string; counts: { university_id: string; product: string; students: number }[] };

export const emptyLine = (): Omit<ItemLine, "key"> => ({
  name: "", category: "", asset_tag: "", serial: "", qty: "1", condition: "New", remarks: "", match: "", onlyNew: false, auto: false,
});
export const blankForm = (): FormInit => ({
  university_id: "", event_name: "", origin: "Hyderabad", dispatch_date: istToday(), courier: "", tracking_id: "", tracking_url: "",
  expected_delivery: "", note: "", packed_photos: [], receipt_photos: [], receivers: [], items: [emptyLine()],
  noStudents: false, listId: "",
});

let keySeq = 0;
const newKey = () => `l${++keySeq}`;
const nf = (x: number) => x.toLocaleString("en-IN");
const SEP = "\u0001";
/** Students a line gets: only-new → those not on an earlier dispatch. */
const chosenCount = (m: ListMatch | undefined, onlyNew: boolean) => (m ? (onlyNew && m.earlier > 0 ? m.students - m.earlier : m.students) : 0);
/** Default for a product: only new students when some were sent before and some are left. */
const defaultOnlyNew = (m: ListMatch) => m.earlier > 0 && m.students - m.earlier > 0;

export function DispatchForm({
  init, universities, staffByUni, lists, timing, suggestions, nextCode, onClose, onSaved, onError,
}: {
  init: FormInit;
  universities: { id: string; name: string }[];
  staffByUni: Record<string, Receiver[]>;
  lists: PickerList[];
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
  const [tried, setTried] = useState(false);
  // The picked list's products for this university, keyed by list + university (null = not loaded / no list).
  const [loaded, setLoaded] = useState<{ key: string; matches: ListMatch[] | null } | null>(null);
  const matchKey = f.listId && f.university_id && !f.noStudents ? `${f.listId}|${f.university_id}` : "";
  const matches = matchKey && loaded?.key === matchKey ? loaded.matches : null;
  const loadingMatches = !!matchKey && loaded?.key !== matchKey;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const staff = useMemo(() => sortReceivers(staffByUni[f.university_id] ?? []), [staffByUni, f.university_id]);
  // On edit, someone ticked earlier who is no longer active staff there is still shown (so they can be unticked).
  const tickedOutside = f.receivers.filter((id) => !staff.some((s) => s.boa_id === id));
  const uniName = universities.find((u) => u.id === f.university_id)?.name ?? "";

  // Load the list's products whenever the list / university changes; auto-match lines nobody chose yet.
  useEffect(() => {
    if (!matchKey) return;
    const [listId, universityId] = matchKey.split("|");
    let alive = true;
    getListMatches({ listId, universityId, dispatchId: init.id ?? null }).then((r) => {
      if (!alive) return;
      if (!r.ok) { setLoaded({ key: matchKey, matches: null }); onError(r.error); return; }
      setLoaded({ key: matchKey, matches: r.matches });
      setF((x) => ({ ...x, items: x.items.map((l) => rematch(l, r.matches)) }));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey, init.id]);

  function chooseUniversity(id: string) {
    const list = staffByUni[id] ?? [];
    setF((x) => ({ ...x, university_id: id, receivers: list.filter(isPoc).map((s) => s.boa_id), listId: "", items: x.items.map(clearMatch) }));
  }
  function pickList(id: string) {
    setF((x) => ({ ...x, listId: id, items: x.items.map(clearMatch) }));
  }
  const setLine = (key: string, patch: Partial<ItemLine>) =>
    setF((x) => ({ ...x, items: x.items.map((l) => (l.key === key ? (patch.name !== undefined && matches ? rematch({ ...l, ...patch }, matches) : { ...l, ...patch }) : l)) }));

  const problem = tried ? studentProblem({ listId: f.listId, noStudents: f.noStudents, items: f.items }) : null;
  const unmatched = (matches ?? []).filter((m) => !f.items.some((l) => l.match === m.product));

  function addFromList() {
    setF((x) => ({
      ...x,
      items: [
        ...x.items.filter((l) => !isBlankLine(l)),
        ...unmatched.map((m) => {
          const onlyNew = defaultOnlyNew(m);
          return { ...emptyLine(), key: newKey(), name: m.product, qty: String(Math.max(1, chosenCount(m, onlyNew))), match: m.product, onlyNew };
        }),
      ],
    }));
  }

  function submit() {
    setTried(true);
    const p = formProblem({ ...f, listId: f.listId });
    if (p) return onError(p);
    start(async () => {
      const r = await saveDispatch({
        id: f.id,
        university_id: f.university_id, event_name: f.event_name, origin: f.origin, dispatch_date: f.dispatch_date, courier: f.courier,
        tracking_id: f.tracking_id, tracking_url: f.tracking_url, expected_delivery: f.expected_delivery, note: f.note,
        packed_photos: f.packed_photos.map((x) => x.path), receipt_photos: f.receipt_photos.map((x) => x.path), receivers: f.receivers,
        no_students: f.noStudents,
        student_list_id: f.noStudents ? null : f.listId || null,
        items: f.items.filter((l) => !isBlankLine(l)).map((l) => ({
          name: l.name, category: l.category, asset_tag: l.asset_tag, serial: l.serial, qty: l.qty, condition: l.condition, remarks: l.remarks,
          ...(f.noStudents || !l.match ? {} : { student_product: l.match === NO_STUDENTS ? null : l.match, only_new: l.onlyNew }),
        })),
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
          <div className={`mt-1.5 rounded-2xl border bg-canvas p-4 ${problem?.box ? "border-red-400 ring-2 ring-red-200" : "border-line"}`}>
            {!f.university_id ? (
              <p className="font-ui text-sm text-muted">Pick the university first.</p>
            ) : (
              <>
                <ListPicker lists={lists} universityId={f.university_id} universityName={uniName} value={f.listId}
                  disabled={f.noStudents} deletedName={f.listId ? null : init.deletedListName ?? null} onChange={pickList} />

                {f.listId && !f.noStudents && (
                  loadingMatches && !matches ? (
                    <p className="mt-3 font-ui text-sm text-muted">Loading the list&rsquo;s products…</p>
                  ) : matches && (
                    <div className="mt-3 space-y-2">
                      {f.items.filter((l) => l.name.trim()).map((l) => (
                        <MatchRow key={l.key} line={l} matches={matches} bad={!!problem?.lines.includes(l.key)}
                          onChange={(patch) => setLine(l.key, { ...patch, auto: false })} />
                      ))}
                      {!f.items.some((l) => l.name.trim()) && <p className="font-ui text-sm text-muted">Name a product above, or add the list&rsquo;s products.</p>}
                      {unmatched.length > 0 && (
                        <button type="button" onClick={addFromList}
                          className="rounded-full border border-accent/50 bg-white px-3.5 py-2 text-left font-ui text-xs font-semibold text-accent hover:bg-accent-soft">
                          + Add {unmatched.length} product{unmatched.length === 1 ? "" : "s"} from the list ({unmatched.map((m) => m.product).join(", ")})
                        </button>
                      )}
                    </div>
                  )
                )}

                <label className="mt-3 flex cursor-pointer items-center gap-2 font-ui text-sm text-ink">
                  <input type="checkbox" className="accent-[#ff7300]" checked={f.noStudents}
                    onChange={(e) => setF((x) => ({ ...x, noStudents: e.target.checked, listId: e.target.checked ? "" : x.listId, items: e.target.checked ? x.items.map(clearMatch) : x.items }))} />
                  No students for this dispatch (e.g. cameras that come back)
                </label>
              </>
            )}
            {problem && <p className="mt-2 font-ui text-xs text-danger">{problem.message}</p>}
          </div>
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

const clearMatch = <T extends Omit<ItemLine, "key">>(l: T): T => ({ ...l, match: "", onlyNew: false, auto: false });
/** Auto-match a line nobody chose (or that was auto-matched before its name changed). */
function rematch<T extends Omit<ItemLine, "key">>(l: T, matches: ListMatch[]): T {
  if (l.match && !l.auto) return l;
  const p = autoMatch(l.name, matches.map((m) => m.product));
  const m = matches.find((x) => x.product === p);
  return m ? { ...l, match: m.product, onlyNew: defaultOnlyNew(m), auto: true } : { ...l, match: "", onlyNew: false, auto: false };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <Label>{label}</Label>
      <div className="mt-1">{children}</div>
    </label>
  );
}

/** "Saved student list" dropdown: only lists with rows for the university. */
function ListPicker({
  lists, universityId, universityName, value, disabled, deletedName, onChange,
}: {
  lists: PickerList[]; universityId: string; universityName: string; value: string; disabled: boolean; deletedName: string | null;
  onChange: (id: string) => void;
}) {
  const options = lists.flatMap((l) => {
    const mine = l.counts.filter((c) => c.university_id === universityId);
    const rows = mine.reduce((t, c) => t + c.students, 0);
    return rows ? [{ id: l.id, label: `${l.name} · ${nf(rows)} ${universityName} row${rows === 1 ? "" : "s"} · ${mine.length} product${mine.length === 1 ? "" : "s"}` }] : [];
  });
  return (
    <div>
      <Label>Saved student list</Label>
      {deletedName && !disabled && (
        <p className="mt-1 font-ui text-xs text-amber-800">The list &ldquo;{deletedName}&rdquo; was deleted. Pick another list to save changes, or tick &ldquo;No students for this dispatch&rdquo;.</p>
      )}
      {options.length ? (
        <select className="filter-input mt-1 w-full" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label="Saved student list">
          <option value="">Choose a list…</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      ) : (
        <div className="mt-1 font-ui text-sm">
          <p className="text-ink">No saved list has {universityName} students</p>
          <p className="text-xs text-muted">Upload one under Student lists (top of the Assets page).</p>
        </div>
      )}
    </div>
  );
}

/** One product line → a list product (or none), with the split-shipment choice. */
function MatchRow({ line, matches, bad, onChange }: {
  line: ItemLine; matches: ListMatch[]; bad: boolean; onChange: (patch: Partial<ItemLine>) => void;
}) {
  const m = matches.find((x) => x.product === line.match);
  const value = !line.match ? "" : line.match === NO_STUDENTS ? NO_STUDENTS : `${line.match}${SEP}${line.onlyNew && m && m.earlier > 0 ? "new" : "all"}`;
  const n = chosenCount(m, line.onlyNew);
  const qty = Number(line.qty);
  return (
    <div className={`grid items-start gap-2 rounded-xl border bg-white p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] ${bad ? "border-red-400 ring-2 ring-red-200" : "border-line"}`}>
      <p className="pt-2 font-ui text-sm font-semibold text-ink">{line.name.trim()}</p>
      <div>
        <select className="filter-input w-full" value={value} aria-label={`Students for ${line.name.trim()}`}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) onChange({ match: "", onlyNew: false });
            else if (v === NO_STUDENTS) onChange({ match: NO_STUDENTS, onlyNew: false });
            else { const [p, mode] = v.split(SEP); onChange({ match: p, onlyNew: mode === "new" }); }
          }}>
          <option value="">Choose…</option>
          {matches.flatMap((x) => (x.earlier > 0
            ? [
              ...(x.students - x.earlier > 0 ? [<option key={`${x.product}n`} value={`${x.product}${SEP}new`}>{x.product} · only students not on an earlier dispatch ({nf(x.students - x.earlier)})</option>] : []),
              <option key={`${x.product}a`} value={`${x.product}${SEP}all`}>{x.product} · all {nf(x.students)} students</option>,
            ]
            : [<option key={x.product} value={`${x.product}${SEP}all`}>{x.product} · {nf(x.students)} student{x.students === 1 ? "" : "s"}</option>]))}
          <option value={NO_STUDENTS}>No students for this product</option>
        </select>
        {m && (
          <p className="mt-1 font-ui text-xs text-muted">
            {nf(n)} student{n === 1 ? "" : "s"}
            {Number.isInteger(qty) && qty !== n && <span className="text-amber-700"> · quantity is {nf(qty)}</span>}
          </p>
        )}
        {m && !line.onlyNew && m.earlier > 0 && (
          <p className="mt-0.5 font-ui text-xs font-semibold text-danger">Already on {m.codes.join(", ")} for {m.product}.</p>
        )}
      </div>
    </div>
  );
}
