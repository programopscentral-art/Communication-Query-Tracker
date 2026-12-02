"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { updateTaskStatus, deleteProof, type StatusState } from "@/app/actions";
import { createClient } from "@/lib/supabase/client";
import { compressImage, proofPath, saveEnabled, MAX_PROOFS, PROOF_BUCKET } from "@/lib/proof";

export type ProofItem = { id: string; url: string | null; mine: boolean; uploadedAt: string };

type Props = {
  taskId: string;
  code: string;
  universityId: string;
  userId: string;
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
};

/** Post status update + proof of publishing (0055). The server action and the database
 *  enforce the same rules; this only makes them visible. */
export function StatusUpdateForm(p: Props) {
  const [state, action, saving] = useActionState<StatusState, FormData>(updateTaskStatus, {});
  const [status, setStatus] = useState(p.isStaff && !p.locked ? "" : p.currentStatus);
  const [proofs, setProofs] = useState<ProofItem[]>(p.proofs);
  const [uploading, setUploading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const due = p.publishAt ? new Date(p.publishAt).getTime() : null;
  const [timeReached, setTimeReached] = useState(() => due === null || Date.now() >= due);
  const fileRef = useRef<HTMLInputElement>(null);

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
  const canSave = saveEnabled({ isStaff: p.isStaff, locked: p.locked, status, uploading, timeReached, proofCount: proofs.length });

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    const room = MAX_PROOFS - proofs.length;
    const files = [...list].slice(0, room);
    if (list.length > room) setNote(`Only ${MAX_PROOFS} images per post — the first ${room} were used.`);
    else setNote(null);
    setUploading(true);
    const supabase = createClient();
    for (const file of files) {
      try {
        const blob = await compressImage(file);
        const path = proofPath(p.universityId, p.taskId);
        // Record first, then upload; if the upload fails the record is removed again (no orphans).
        const { data: row, error: re } = await supabase
          .from("post_proofs")
          .insert({ task_id: p.taskId, university_id: p.universityId, storage_path: path, size_bytes: blob.size, mime: "image/jpeg", uploaded_by: p.userId })
          .select("id, uploaded_at")
          .single();
        if (re) throw new Error(re.message);
        const { error: ue } = await supabase.storage.from(PROOF_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (ue) {
          await supabase.from("post_proofs").delete().eq("id", row.id);
          throw new Error(ue.message);
        }
        setProofs((x) => [...x, { id: row.id as string, url: URL.createObjectURL(blob), mine: true, uploadedAt: row.uploaded_at as string }]);
      } catch (e) {
        setNote(`Couldn't upload “${file.name}”: ${e instanceof Error ? e.message : "unknown error"}`);
        break;
      }
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <form action={action} className="mt-6 card p-6 sm:p-8">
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

        {publishing && (
          <div className="mt-4 rounded-xl border border-line bg-canvas p-4">
            <p className="font-ui text-[10px] uppercase tracking-wider text-muted">
              Proof of publishing {needProof ? <span className="text-danger">· required</span> : "· optional"} · {proofs.length}/{MAX_PROOFS} images
            </p>
            {canUpload && (
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={uploading}
                onChange={(e) => onFiles(e.target.files)}
                className="mt-2 block w-full font-ui text-sm"
                aria-label="Upload proof images"
              />
            )}
            {uploading && <p className="mt-2 font-ui text-xs text-muted">Compressing and uploading…</p>}
            {note && <p className="mt-2 font-ui text-xs text-danger">{note}</p>}
            {needProof && proofs.length === 0 && !uploading && (
              <p className="mt-2 font-ui text-xs text-muted">Add a screenshot or photo of the published post (1–{MAX_PROOFS} images).</p>
            )}
          </div>
        )}

        <label className="mt-4 block font-ui text-[10px] uppercase tracking-wider text-muted">Issue / Blocker (optional)</label>
        <textarea name="issue_blocker" rows={2} defaultValue={p.currentIssue} className="filter-input mt-1 w-full" />

        <button
          disabled={!canSave || saving}
          className="mt-5 rounded-full bg-accent px-5 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all enabled:hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save update"}
        </button>
        {p.isStaff && publishing && !p.locked && timeReached && proofs.length === 0 && (
          <p className="mt-2 font-ui text-xs text-muted">Save is enabled once at least one proof image is uploaded.</p>
        )}
      </fieldset>

      {state.error && <p role="alert" className="mt-3 font-ui text-sm text-danger">{state.error}</p>}
      {state.message && <p role="status" className="mt-3 font-ui text-sm text-success">{state.message}</p>}
      {p.locked ? (
        <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 font-ui text-sm text-amber-900">Status is locked. Contact an admin to change it.</p>
      ) : (
        <p className="mt-2 text-xs text-muted">Marking <b className="text-ink">published</b> stamps the actual publish time automatically.</p>
      )}

      <ProofGallery
        proofs={proofs}
        code={p.code}
        taskId={p.taskId}
        canRemove={(x) => p.isFullAdmin || (x.mine && p.postPending)}
        onRemoved={(id) => setProofs((x) => x.filter((y) => y.id !== id))}
      />
    </form>
  );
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
