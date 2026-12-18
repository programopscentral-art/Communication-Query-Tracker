"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { submitAck } from "@/app/assets-actions";
import { OUTCOME_LABEL, ackProblems, itemMeta, shownStatus, type AckDraft, type AssetTiming, type Outcome } from "@/lib/assets";
import { DispatchFacts, ItemsList, Label, Photos, PhotoPicker, StatusPill, Toast, fmtStamp, useToast, type PickedPhoto, type RowDTO } from "./AssetBits";

const OUTCOMES: Outcome[] = ["received", "damaged", "missing"];

/** One dispatch, full width: facts, note, SE photos; the confirmation form while it waits for this person. */
export function StaffDispatch({ row, urls, canAck, timing }: { row: RowDTO; urls: Record<string, string>; canAck: boolean; timing: AssetTiming }) {
  const d = row.d;
  const { toast, show, clear } = useToast();
  return (
    <div className="mt-4">
      <div className="card p-5 sm:p-7">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-extrabold text-ink">{d.code}</h1>
          <StatusPill s={shownStatus(d, undefined, timing)} />
        </div>
        <div className="mt-5"><DispatchFacts row={row} /></div>
        {d.note && <div className="mt-4"><Label>Note</Label><p className="mt-0.5 whitespace-pre-line font-ui text-sm text-ink">{d.note}</p></div>}
        <div className="mt-4 flex flex-wrap gap-6">
          <Photos label="Packed box" paths={d.packed_photos} urls={urls} />
          <Photos label="Courier receipt" paths={d.receipt_photos} urls={urls} />
        </div>

        {canAck ? (
          <AckForm row={row} onDone={(m) => show("ok", m)} onError={(m) => show("error", m)} />
        ) : (
          <>
            <div className="mt-6"><Label>Items</Label><ItemsList row={row} urls={urls} /></div>
            {d.ack_at && (
              <div className="mt-2 rounded-xl border border-line bg-canvas px-4 py-3">
                <Label>Remarks</Label>
                <p className="mt-0.5 whitespace-pre-line font-ui text-sm text-ink">{d.ack_note}</p>
                <p className="mt-1 font-ui text-xs text-muted">Submitted by {row.ackByName ?? "—"} · {fmtStamp(d.ack_at)}</p>
              </div>
            )}
            {d.status === "submitted" && <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-ui text-sm text-blue-900">Awaiting approval by the SE team.</p>}
            {d.status === "approved" && <p className="mt-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 font-ui text-sm text-green-900">Approved by the SE team{d.reviewed_at ? ` on ${fmtStamp(d.reviewed_at)}` : ""}.</p>}
          </>
        )}
      </div>
      <Toast t={toast} onClose={clear} />
    </div>
  );
}

function AckForm({ row, onDone, onError }: { row: RowDTO; onDone: (m: string) => void; onError: (m: string) => void }) {
  const router = useRouter();
  const d = row.d;
  const sentBack = d.status === "sentback";
  const [drafts, setDrafts] = useState<Record<string, AckDraft & { picked: PickedPhoto[] }>>(() =>
    Object.fromEntries(row.items.map((i) => [i.id, { outcome: "", qty: String(i.qty), photos: [], picked: [] }])),
  );
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [pending, start] = useTransition();
  const problems = ackProblems(row.items, drafts, note);
  const setD = (id: string, patch: Partial<AckDraft & { picked: PickedPhoto[] }>) => setDrafts((x) => ({ ...x, [id]: { ...x[id], ...patch } }));

  function submit() {
    setTried(true);
    if (problems.list.length) return;
    start(async () => {
      const r = await submitAck({
        id: d.id, note,
        acks: row.items.map((i) => {
          const x = drafts[i.id];
          return { item_id: i.id, outcome: x.outcome, qty_received: x.outcome === "missing" ? 0 : Number(x.qty), photos: x.outcome === "missing" ? [] : x.picked.map((p) => p.path) };
        }),
      });
      if (r.ok) { onDone(r.message); router.refresh(); } else onError(r.error);
    });
  }

  return (
    <div className="mt-6">
      {sentBack && d.review_remark && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-ui text-sm text-red-900">
          <p className="font-semibold">Sent back by the SE team{d.reviewed_at ? ` on ${fmtStamp(d.reviewed_at)}` : ""} — please fix and resubmit:</p>
          <p className="mt-1 whitespace-pre-line">{d.review_remark}</p>
        </div>
      )}
      <Label>Confirm what arrived</Label>
      {tried && problems.list.length > 0 && (
        <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-ui text-sm text-red-900">Fill these to submit: {problems.list.join(", ")}</p>
      )}
      <fieldset disabled={pending} className="mt-3 space-y-3">
        {row.items.map((i) => {
          const x = drafts[i.id];
          const bad = tried && problems.bad.has(i.id);
          const qtyBad = bad && x.outcome !== "missing" && x.outcome !== "" && !(Number.isInteger(Number(x.qty)) && Number(x.qty) >= 1 && Number(x.qty) <= i.qty);
          return (
            <div key={i.id} className={`rounded-2xl border p-4 ${bad ? "border-red-300 bg-red-50/40" : "border-line bg-canvas"}`}>
              <p className="font-ui text-sm font-semibold text-ink">{i.name}</p>
              <p className="font-ui text-xs text-muted">{itemMeta(i)}</p>
              <div role="radiogroup" aria-label={`What happened to ${i.name}`} className={`mt-3 inline-flex rounded-full border bg-white p-0.5 ${bad && !x.outcome ? "border-red-400 ring-2 ring-red-200" : "border-line"}`}>
                {OUTCOMES.map((o) => (
                  <button key={o} type="button" role="radio" aria-checked={x.outcome === o} onClick={() => setD(i.id, { outcome: o })}
                    className={`rounded-full px-3.5 py-1.5 font-ui text-xs font-semibold ${x.outcome === o ? (o === "received" ? "bg-success text-white" : o === "damaged" ? "bg-warn text-white" : "bg-danger text-white") : "text-muted hover:text-ink"}`}>
                    {OUTCOME_LABEL[o]}
                  </button>
                ))}
              </div>
              {x.outcome !== "missing" && (
                <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_1fr]">
                  <label className="block">
                    <Label>Qty received</Label>
                    <input type="number" min={1} max={i.qty} step={1} value={x.qty} onChange={(e) => setD(i.id, { qty: e.target.value })}
                      className={`filter-input mt-1 w-full ${qtyBad ? "border-red-400 ring-2 ring-red-200" : ""}`} />
                  </label>
                  <PhotoPicker scope={d.id} label="Photos (1–3)" value={x.picked} invalid={bad && !x.picked.length}
                    onChange={(v) => setD(i.id, { picked: v, photos: v.map((p) => p.path) })} />
                </div>
              )}
            </div>
          );
        })}
        <label className="block">
          <Label>Remarks</Label>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Anything the SE team should know (condition of the box, who received it…)"
            className={`filter-input mt-1 min-h-24 w-full ${tried && problems.noteBad ? "border-red-400 ring-2 ring-red-200" : ""}`} />
        </label>
      </fieldset>
      <button type="button" onClick={submit} disabled={pending}
        className="mt-4 rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[0_8px_30px_-8px_rgba(255,115,0,0.5)] hover:bg-accent-2 disabled:opacity-60">
        {pending ? "Submitting…" : sentBack ? "Resubmit" : "Submit"}
      </button>
    </div>
  );
}
