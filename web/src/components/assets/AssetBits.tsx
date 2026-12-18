"use client";

import { useEffect, useRef, useState } from "react";
import { compressImage } from "@/lib/proof";
import {
  STATUS_LABEL, STATUS_STYLE, OUTCOME_LABEL, fmtDay, itemMeta, shortBy, slotOf,
  type AssetAck, type AssetItem, type Receiver, type ShownStatus,
} from "@/lib/assets";

// ── Serializable row passed from the server pages ─────────────────────────────
export type RowDTO = {
  d: import("@/lib/assets").Dispatch;
  universityName: string;
  universityCode: string;
  raiser: string;
  items: AssetItem[];
  acks: AssetAck[];
  receivers: Receiver[];
  log: import("@/lib/assets").LogRow[];
  ackByName: string | null;
  reviewedByName: string | null;
  cancelledByName: string | null;
  /** The university's active PM and COS (named in the "Waiting for…" box; tagged on the escalation). */
  escalationNames: string;
};

export function StatusPill({ s }: { s: ShownStatus }) {
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 font-ui text-xs font-semibold ${STATUS_STYLE[s]}`}>{STATUS_LABEL[s]}</span>;
}

export function Label({ children }: { children: React.ReactNode }) {
  return <p className="font-ui text-[10px] font-semibold uppercase tracking-wider text-muted">{children}</p>;
}

export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <Label>{label}</Label>
      <div className="mt-0.5 break-words font-ui text-sm text-ink">{children || "—"}</div>
    </div>
  );
}

export function receiverLine(r: Receiver): string {
  return [r.name, slotOf(r), r.employee_id].filter(Boolean).join(" · ");
}

/** The facts block (admin + staff detail). */
export function DispatchFacts({ row }: { row: RowDTO }) {
  const d = row.d;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      <Fact label="University">{row.universityName}</Fact>
      <Fact label="Receivers">
        {row.receivers.length ? (
          <ul className="space-y-0.5">{row.receivers.map((r) => <li key={r.boa_id}>{receiverLine(r)}{!r.active && <span className="text-muted"> (inactive)</span>}</li>)}</ul>
        ) : "—"}
      </Fact>
      <Fact label="For event">{d.event_name}</Fact>
      <Fact label="Dispatched">{fmtDay(d.dispatch_date)} <span className="text-muted">from {d.origin} · by {row.raiser}</span></Fact>
      <Fact label="Courier">
        {d.courier}
        {d.tracking_id && <span className="text-muted"> · {d.tracking_id}</span>}
        {d.tracking_url && (
          <> · <a href={d.tracking_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent hover:underline">Track ↗</a></>
        )}
      </Fact>
      <Fact label="Expected">{fmtDay(d.expected_delivery)}</Fact>
    </dl>
  );
}

// ── Photos (click to enlarge) ─────────────────────────────────────────────────
export function Photos({ paths, urls, label }: { paths: string[]; urls: Record<string, string>; label?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!paths.length) return null;
  return (
    <div>
      {label && <Label>{label}</Label>}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {paths.map((p) =>
          urls[p] ? (
            <button key={p} type="button" onClick={() => setOpen(urls[p])} className="overflow-hidden rounded-xl border border-line hover:border-accent">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={urls[p]} alt="" className="h-20 w-20 object-cover" />
            </button>
          ) : (
            <span key={p} className="flex h-20 w-20 items-center justify-center rounded-xl border border-line font-ui text-[10px] text-muted">unavailable</span>
          ),
        )}
      </div>
      {open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setOpen(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={open} alt="" className="max-h-[90vh] max-w-[95vw] rounded-xl bg-white" />
          <button type="button" className="absolute right-4 top-4 rounded-full bg-white px-3 py-1.5 font-ui text-sm font-semibold text-ink" onClick={() => setOpen(null)}>Close ✕</button>
        </div>
      )}
    </div>
  );
}

/** Items list; once submitted each item shows its outcome, qty received, "Short by N" and photos. */
export function ItemsList({ row, urls }: { row: RowDTO; urls: Record<string, string> }) {
  const acks = new Map(row.acks.map((a) => [a.item_id, a]));
  const showAcks = row.d.status === "submitted" || row.d.status === "approved" || row.d.status === "sentback";
  return (
    <ul className="divide-y divide-line-soft">
      {row.items.map((i) => {
        const a = showAcks ? acks.get(i.id) : undefined;
        const short = shortBy(i, a);
        return (
          <li key={i.id} className="py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-ui text-sm font-semibold text-ink">{i.name}</p>
                <p className="font-ui text-xs text-muted">{itemMeta(i)}</p>
                {i.remarks && <p className="mt-0.5 font-ui text-xs text-ink">{i.remarks}</p>}
              </div>
              {a && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 font-ui text-xs font-semibold ${a.outcome === "received" ? "bg-green-100 text-green-800" : a.outcome === "damaged" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"}`}>
                    {OUTCOME_LABEL[a.outcome]}
                  </span>
                  {a.outcome !== "missing" && <span className="font-ui text-xs text-muted">Qty received {a.qty_received}</span>}
                  {short > 0 && <span className="rounded-full bg-red-50 px-2 py-0.5 font-ui text-xs font-semibold text-red-700">Short by {short}</span>}
                </div>
              )}
            </div>
            {a && a.photos.length > 0 && <div className="mt-2"><Photos paths={a.photos} urls={urls} /></div>}
          </li>
        );
      })}
    </ul>
  );
}

export function LogList({ log }: { log: RowDTO["log"] }) {
  if (!log.length) return null;
  return (
    <ol className="space-y-1.5">
      {log.map((l) => (
        <li key={l.id} className="font-ui text-xs text-ink">
          <span className="text-muted">{fmtStamp(l.at)} · {l.actor} — </span>{l.text}
        </li>
      ))}
    </ol>
  );
}

export function fmtStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso));
}

// ── Toast ─────────────────────────────────────────────────────────────────────
export type ToastMsg = { tone: "ok" | "error"; text: string; n: number };
export function useToast() {
  const [t, setT] = useState<ToastMsg | null>(null);
  const n = useRef(0);
  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => setT(null), t.tone === "ok" ? 5000 : 7000);
    return () => clearTimeout(id);
  }, [t]);
  return { toast: t, show: (tone: ToastMsg["tone"], text: string) => setT({ tone, text, n: ++n.current }), clear: () => setT(null) };
}
export function Toast({ t, onClose }: { t: ToastMsg | null; onClose: () => void }) {
  if (!t) return null;
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
      <div className={`flex max-w-xl items-start gap-3 rounded-2xl px-5 py-3 font-ui text-sm shadow-lg ${t.tone === "ok" ? "bg-ink text-white" : "bg-red-600 text-white"}`}>
        <span className="min-w-0 break-words">{t.text}</span>
        <button type="button" onClick={onClose} aria-label="Close" className="opacity-80 hover:opacity-100">✕</button>
      </div>
    </div>
  );
}

// ── Photo picker (each photo compressed to 900 px and uploaded on its own request) ──
export type PickedPhoto = { path: string; url: string };
export function PhotoPicker({
  scope, value, onChange, max = 3, label, invalid, disabled,
}: {
  scope: string; // "se" or a dispatch id
  value: PickedPhoto[];
  onChange: (v: PickedPhoto[]) => void;
  max?: number;
  label: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  useEffect(() => { latest.current = value; }, [value]);

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const room = max - latest.current.length - busy;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > list.length) setError(`At most ${max} photos.`);
    for (const f of list) {
      setBusy((b) => b + 1);
      try {
        const blob = await compressImage(f, 900);
        const fd = new FormData();
        fd.append("asset", scope);
        fd.append("file", blob, "photo.jpg");
        const res = await fetch("/api/proofs", { method: "POST", body: fd });
        const body = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
        if (!res.ok || !body.path) throw new Error(body.error || "The photo couldn't be uploaded. Please try again.");
        const next = [...latest.current, { path: body.path, url: URL.createObjectURL(blob) }];
        latest.current = next;
        onChange(next);
      } catch (e) {
        setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "No connection — check your network and try again.");
      } finally {
        setBusy((b) => b - 1);
      }
    }
    if (input.current) input.current.value = "";
  }

  return (
    <div>
      <Label>{label}</Label>
      <div className={`mt-1.5 flex flex-wrap items-center gap-2 rounded-xl ${invalid ? "p-1.5 ring-2 ring-red-400" : ""}`}>
        {value.map((p) => (
          <div key={p.path} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt="" className="h-16 w-16 rounded-lg border border-line object-cover" />
          </div>
        ))}
        {Array.from({ length: busy }, (_, i) => <span key={i} className="skeleton h-16 w-16 rounded-lg" />)}
        {!disabled && value.length + busy < max && (
          <label className="flex h-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-line px-3 font-ui text-xs font-semibold text-muted hover:border-accent hover:text-accent">
            + Photo
            <input ref={input} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => pick(e.target.files)} />
          </label>
        )}
        {!disabled && value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="font-ui text-xs font-semibold text-muted hover:text-danger">Clear</button>
        )}
      </div>
      {error && <p className="mt-1 font-ui text-xs text-danger">{error}</p>}
    </div>
  );
}

export { fmtDay };
