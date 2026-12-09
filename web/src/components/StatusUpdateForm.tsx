"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { updateTaskStatus, deleteProof, type StatusState } from "@/app/actions";
import { compressImage, saveEnabled, MAX_PROOFS } from "@/lib/proof";
import { tickToPublishMessage } from "@/lib/channels";

export type ProofItem = { id: string; url: string | null; mine: boolean; uploadedAt: string };

type Props = {
  taskId: string;
  code: string;
  isStaff: boolean;        // university staff (BOA / PMA) — the publish-time + proof rules apply
  isFullAdmin: boolean;    // any status any time; may remove any proof image
  locked: boolean;         // staff: status already set → locked
  postPending: boolean;
  statusOptions: string[];
  currentStatus: string;
  currentIssue: string;
  publishAt: string | null;
  publishLabel: string;    // "1 Dec, 4:00 pm IST"
  proofs: ProofItem[];
  missingChannel?: string | null; // PB-05: first channel not ticked yet (multi-channel posts only)
};

const MAX_RAW_BYTES = 25 * 1024 * 1024; // before compression — anything bigger isn't a screenshot

/** Post status update + proof of publishing (0055). The server action and the database
 *  enforce the same rules; this only makes them visible. */
export function StatusUpdateForm(p: Props) {
  const [state, action, saving] = useActionState<StatusState, FormData>(updateTaskStatus, {});
  const [status, setStatus] = useState(p.isStaff && !p.locked ? "" : p.currentStatus);
  const [proofs, setProofs] = useState<ProofItem[]>(p.proofs);
  const [uploading, setUploading] = useState(false);
  const due = p.publishAt ? new Date(p.publishAt).getTime() : null;
  const [timeReached, setTimeReached] = useState(() => due === null || Date.now() >= due);

  // A fresh list from the server (after a save / refresh) replaces the local one.
  const [seenProofs, setSeenProofs] = useState(p.proofs);
  if (seenProofs !== p.proofs) {
    setSeenProofs(p.proofs);
    setProofs(p.proofs);
  }
  useEffect(() => {
    if (timeReached || due === null) return;
    const t = setTimeout(() => setTimeReached(Date.now() >= due), Math.min(Math.max(0, due - Date.now()) + 500, 86_400_000));
    return () => clearTimeout(t);
  }, [timeReached, due]);

  const publishing = status === "published";
  const needProof = p.isStaff && publishing;
  const canUpload = publishing && (p.postPending || p.isFullAdmin) && proofs.length < MAX_PROOFS;
  // PB-05 (0065): staff mark Published only once every channel is ticked (admins are exempt, as with proof).
  const channelBlock = p.isStaff && publishing && !p.locked && p.missingChannel ? p.missingChannel : null;
  const canSave = !channelBlock && saveEnabled({ isStaff: p.isStaff, locked: p.locked, status, uploading, timeReached, proofCount: proofs.length });
  const missingProof = needProof && !p.locked && timeReached && proofs.length === 0;

  return (
    <form action={action} className="mt-6 card p-5 sm:p-8">
      <input type="hidden" name="task_id" value={p.taskId} />
      <input type="hidden" name="code" value={p.code} />
      <h2 className="font-ui text-sm font-semibold text-ink">Update status</h2>

      <fieldset disabled={p.locked} className="disabled:opacity-60">
        <label className="mt-4 block font-ui text-[10px] uppercase tracking-wider text-muted">Execution status</label>
        <select name="execution_status" value={status} onChange={(e) => setStatus(e.target.value)} required className="filter-input mt-1 w-full">
          {p.isStaff && !p.locked && <option value="" disabled>Choose a status…</option>}
          {p.statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {p.isStaff && !p.locked && (
          <p className="mt-1 font-ui text-xs text-warn">Once saved, the status can only be changed by an admin.</p>
        )}
        {p.isStaff && !p.locked && !timeReached && (
          <p className="mt-1 font-ui text-xs text-muted">
            You can mark this <b className="text-ink">Published</b> after <b className="text-ink">{p.publishLabel}</b>. Blocked or Restricted can be saved now.
          </p>
        )}
      </fieldset>

      {/* Outside the locked fieldset: a full admin may still remove images from a published post. */}
      {(publishing || proofs.length > 0) && (
        <ProofSection
          proofs={proofs}
          required={needProof}
          canUpload={canUpload}
          canRemove={(x) => p.isFullAdmin || (x.mine && p.postPending)}
          taskId={p.taskId}
          code={p.code}
          onAdded={(x) => setProofs((list) => [...list, x])}
          onRemoved={(id) => setProofs((list) => list.filter((y) => y.id !== id))}
          onBusy={setUploading}
        />
      )}

      <fieldset disabled={p.locked} className="disabled:opacity-60">
        <label className="mt-4 block font-ui text-[10px] uppercase tracking-wider text-muted">Issue / Blocker (optional)</label>
        <textarea name="issue_blocker" rows={2} defaultValue={p.currentIssue} className="filter-input mt-1 w-full" />

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            disabled={!canSave || saving}
            className="min-h-11 rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all enabled:hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save update"}
          </button>
          {channelBlock && <span className="font-ui text-xs text-muted">{tickToPublishMessage(channelBlock)}</span>}
          {missingProof && <span className="font-ui text-xs text-muted">Add at least one screenshot to save</span>}
        </div>
      </fieldset>

      {state.error && <p role="alert" className="mt-3 font-ui text-sm text-danger">{state.error}</p>}
      {state.message && <p role="status" className="mt-3 font-ui text-sm text-success">{state.message}</p>}
      {p.locked ? (
        <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 font-ui text-sm text-amber-900">Status is locked. Contact an admin to change it.</p>
      ) : (
        <p className="mt-2 text-xs text-muted">Marking <b className="text-ink">published</b> stamps the actual publish time automatically.</p>
      )}
    </form>
  );
}

function CameraIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.8l1.4-2h6.6l1.4 2h1.8A2.5 2.5 0 0 1 21 8.5v9A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z" />
      <circle cx="12" cy="13" r="3.6" />
    </svg>
  );
}

/** Proof of publishing: upload box (files / gallery), thumbnails with ×, "Add another". */
function ProofSection({
  proofs, required, canUpload, canRemove, taskId, code, onAdded, onRemoved, onBusy,
}: {
  proofs: ProofItem[];
  required: boolean;
  canUpload: boolean;
  canRemove: (x: ProofItem) => boolean;
  taskId: string;
  code: string;
  onAdded: (x: ProofItem) => void;
  onRemoved: (id: string) => void;
  onBusy: (b: boolean) => void;
}) {
  const filesRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Images not yet uploaded when the connection failed; "Retry" sends these again without re-picking.
  const [retryFiles, setRetryFiles] = useState<File[]>([]);
  const [removing, startRemove] = useTransition();
  const n = proofs.length;

  function onFiles(list: FileList | null) {
    if (list?.length) void upload([...list]);
  }

  async function upload(picked: File[]) {
    setError(null);
    setRetryFiles([]);
    const room = MAX_PROOFS - n;
    const files = picked.slice(0, room);
    const notes: string[] = [];
    if (picked.length > room) notes.push(`Only ${MAX_PROOFS} images per post — the first ${room} ${room === 1 ? "was" : "were"} used.`);
    onBusy(true);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress({ done: i, total: files.length, label: `Preparing ${i + 1} of ${files.length}…` });
      try {
        if (!file.type.startsWith("image/")) throw new Error(`“${file.name}” isn't an image — use a JPG or PNG screenshot.`);
        if (file.size > MAX_RAW_BYTES) throw new Error(`“${file.name}” is too big (${(file.size / 1048576).toFixed(0)} MB). Use a screenshot instead of the original photo.`);
        let blob: Blob;
        try {
          blob = await compressImage(file);
        } catch (e) {
          const m = e instanceof Error ? e.message : "";
          throw new Error(/2 MB/.test(m) ? `“${file.name}” is still too big after compressing — crop it to the post.` : `Couldn't read “${file.name}”. Take a screenshot or save it as JPG / PNG.`);
        }
        setProgress({ done: i, total: files.length, label: `Uploading ${i + 1} of ${files.length}…` });
        // Through PingBoard's own server (api/proofs): image + record saved together, same rules.
        const row = await sendProof(blob, taskId, code);
        onAdded({ id: row.id, url: URL.createObjectURL(blob), mine: true, uploadedAt: row.uploadedAt });
      } catch (e) {
        if (e instanceof NetworkError || (e instanceof Error && isNetworkError(e.message))) {
          notes.push(NETWORK_MESSAGE);
          setRetryFiles(files.slice(i));
        } else if (e instanceof RetryableError) {
          notes.push(e.message);
          setRetryFiles(files.slice(i));
        } else {
          notes.push(e instanceof Error ? e.message : `Couldn't upload “${file.name}”.`);
        }
        break;
      }
    }
    setProgress(null);
    onBusy(false);
    if (notes.length) setError(notes.join(" "));
    if (filesRef.current) filesRef.current.value = "";
  }

  function remove(id: string) {
    if (!confirm("Remove this proof image? This is recorded in History.")) return;
    setError(null);
    startRemove(async () => {
      const fd = new FormData();
      fd.set("proof_id", id);
      fd.set("code", code);
      fd.set("task_id", taskId);
      const r = await deleteProof({}, fd);
      if (r.error) setError(r.error);
      else onRemoved(id);
    });
  }

  const pill =
    n > 0 ? (
      <span className="rounded-full bg-green-100 px-2.5 py-0.5 font-ui text-xs font-semibold text-success">✓ {n} of {MAX_PROOFS} added</span>
    ) : required ? (
      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-ui text-xs font-semibold text-amber-800">Required · 0 of {MAX_PROOFS}</span>
    ) : (
      <span className="rounded-full bg-line-soft px-2.5 py-0.5 font-ui text-xs font-semibold text-muted">Optional · 0 of {MAX_PROOFS}</span>
    );
  const busy = !!progress;
  const pickFiles = () => filesRef.current?.click();

  return (
    <section className="mt-4 rounded-2xl border border-line bg-canvas p-4 sm:p-5" aria-label="Proof of publishing">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-ui text-sm font-semibold text-ink">Proof of publishing</p>
        {pill}
      </div>

      {/* hidden file picker (files / gallery) */}
      <input ref={filesRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => onFiles(e.target.files)} />

      {n === 0 && canUpload && (
        <div className="mt-3 flex flex-col items-center rounded-xl border-2 border-dashed border-line bg-surface px-4 py-6 text-center">
          <CameraIcon className="h-9 w-9 text-muted" />
          <p className="mt-2 font-ui text-sm font-semibold text-ink">Add a screenshot of your published post</p>
          <p className="mt-1 font-ui text-xs text-muted">Up to {MAX_PROOFS} images · JPG or PNG</p>
          <button type="button" onClick={pickFiles} disabled={busy} className="mt-4 min-h-11 w-full rounded-full bg-ink px-5 py-2.5 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-50 sm:w-auto">
            Upload screenshot
          </button>
        </div>
      )}

      {n > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2 sm:gap-3">
          {proofs.map((x, i) => (
            <div key={x.id} className="relative aspect-square overflow-hidden rounded-xl border border-line bg-surface">
              {x.url ? (
                <a href={x.url} target="_blank" rel="noopener noreferrer" className="block h-full w-full" aria-label={`Open proof image ${i + 1}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link / local preview */}
                  <img src={x.url} alt={`Proof of publishing ${i + 1}`} className="h-full w-full object-cover" />
                </a>
              ) : (
                <div className="flex h-full items-center justify-center font-ui text-[11px] text-muted">unavailable</div>
              )}
              {canRemove(x) && (
                <button
                  type="button"
                  onClick={() => remove(x.id)}
                  disabled={removing || busy}
                  aria-label={`Remove proof image ${i + 1}`}
                  className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-lg leading-none text-white hover:bg-danger disabled:opacity-50"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {canUpload && (
            <button
              type="button"
              onClick={pickFiles}
              disabled={busy}
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line bg-surface font-ui text-xs font-semibold text-muted hover:border-accent hover:text-accent disabled:opacity-50"
            >
              <span className="text-2xl leading-none">+</span>
              Add another
            </button>
          )}
        </div>
      )}

      {progress && (
        <div className="mt-3" role="status" aria-live="polite">
          <p className="font-ui text-xs text-muted">{progress.label}</p>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line-soft">
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(8, ((progress.done + 0.5) / progress.total) * 100)}%` }} />
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="mt-3 rounded-lg border border-danger/40 bg-red-50 px-3 py-2 font-ui text-xs text-danger">
          <p>{error}</p>
          {retryFiles.length > 0 && canUpload && (
            <button
              type="button"
              onClick={() => void upload(retryFiles)}
              disabled={busy}
              className="mt-2 min-h-9 rounded-full bg-ink px-4 py-1.5 font-ui text-xs font-semibold text-white hover:bg-accent disabled:opacity-50"
            >
              Retry{retryFiles.length > 1 ? ` (${retryFiles.length} images)` : ""}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** The browser couldn't reach the upload server at all (offline, blocked by a network filter / ad-blocker / VPN). */
class NetworkError extends Error {}
/** A server-side hiccup: show its message and offer Retry. */
class RetryableError extends Error {}
const NETWORK_MESSAGE =
  "Couldn't reach the upload server — your connection dropped or this network is blocking it. Check your internet, or switch to mobile data / turn off any ad-blocker or VPN, then tap Retry.";
/** POST one compressed image to /api/proofs. Throws NetworkError if the server can't be reached. */
async function sendProof(blob: Blob, taskId: string, code: string): Promise<{ id: string; uploadedAt: string }> {
  const fd = new FormData();
  fd.set("task_id", taskId);
  fd.set("code", code);
  fd.set("file", blob, "proof.jpg");
  let res: Response;
  try {
    res = await fetch("/api/proofs", { method: "POST", body: fd, credentials: "same-origin" });
  } catch {
    throw new NetworkError();
  }
  const isJson = (res.headers.get("content-type") ?? "").includes("application/json");
  const body = (isJson ? await res.json().catch(() => ({})) : {}) as { id?: string; uploadedAt?: string; error?: string };
  // Server hiccup (ours or the storage behind it) → worth retrying.
  if (res.status >= 500) throw new RetryableError(body.error || "The image couldn't be saved just now. Please try again.");
  // Signed out → the proxy redirects to the login page (HTML, not our JSON).
  if (res.redirected || !isJson) throw new Error("Your session has ended — reload the page and sign in again.");
  if (!res.ok || !body.id) throw new Error(body.error || "The image couldn't be saved. Please try again.");
  return { id: body.id, uploadedAt: body.uploadedAt ?? new Date().toISOString() };
}

/** Raw browser messages for a request that never got an answer (Chrome, Firefox, Safari, Node), as passed through by supabase-js. */
function isNetworkError(msg: string): boolean {
  return /failed to fetch|networkerror|load failed|fetch failed|network request failed|err_internet_disconnected/i.test(msg);
}

/** Thumbnails (click = full image). Remove buttons only where the rules allow. */
export function ProofGallery({
  proofs, code, taskId, canRemove, onRemoved,
}: {
  proofs: ProofItem[];
  code: string;
  taskId: string;
  canRemove?: (p: ProofItem) => boolean;
  onRemoved?: (id: string) => void;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  if (!proofs.length) return null;
  const remove = (id: string) => {
    if (!confirm("Remove this proof image? This is recorded in History.")) return;
    setErr(null);
    start(async () => {
      const fd = new FormData();
      fd.set("proof_id", id);
      fd.set("code", code);
      fd.set("task_id", taskId);
      const r = await deleteProof({}, fd);
      if (r.error) setErr(r.error);
      else onRemoved?.(id);
    });
  };
  return (
    <div className="mt-5">
      <p className="mb-2 font-ui text-[10px] uppercase tracking-wider text-muted">Proof images</p>
      <div className="flex flex-wrap gap-3">
        {proofs.map((x) => (
          <div key={x.id} className="w-32">
            {x.url ? (
              <a href={x.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-line">
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
                <img src={x.url} alt="Proof of publishing" className="h-24 w-32 object-cover" />
              </a>
            ) : (
              <div className="flex h-24 w-32 items-center justify-center rounded-lg border border-line font-ui text-[11px] text-muted">unavailable</div>
            )}
            {canRemove?.(x) && (
              <button type="button" disabled={pending} onClick={() => remove(x.id)} className="mt-1 font-ui text-[11px] text-danger hover:underline disabled:opacity-50">
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      {err && <p role="alert" className="mt-2 font-ui text-xs text-danger">{err}</p>}
    </div>
  );
}
