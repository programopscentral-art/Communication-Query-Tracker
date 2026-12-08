// Proof upload through PingBoard's own server (POST /api/proofs), so a phone only has to
// reach our site — not supabase.co, which some campus / ISP filters block.
//
// The rules are unchanged and still enforced by the database, because every step runs
// AS THE SIGNED-IN USER (their session, not the service role):
//   - storage rule (0055): own university (or full admin), post pending (or admin), not archived;
//   - post_proofs row rule + post_proofs_check trigger: uploaded_by = the user, same university,
//     pending (or admin), not archived, at most 3 per post (locked per post); History entry;
//   - bucket: private, 2 MB, JPEG/PNG/WebP. Uploading before the publish time stays allowed;
//     the publish time only gates marking the post Published (unchanged).
//
// Image FIRST, record second: a record only exists once its image does, so a half-finished
// upload can never show an "unavailable" thumbnail. If the record is refused (e.g. already
// 3 images), the image is removed again by the server.
import { MAX_PROOF_BYTES } from "@/lib/proof";

export type ProofStore = {
  /** The post as the user may see it (row rules apply); null = not found / not theirs. */
  getTask(taskId: string): Promise<{ id: string; university_id: string } | null>;
  /** Upload as the user (storage rules apply). */
  uploadImage(path: string, bytes: Uint8Array): Promise<{ error: null | { message: string; status?: number } }>;
  /** Insert the record as the user (row rules + trigger apply). */
  insertRecord(row: {
    task_id: string; university_id: string; storage_path: string; size_bytes: number; mime: string; uploaded_by: string;
  }): Promise<{ data: { id: string; uploaded_at: string } | null; error: null | { message: string; code?: string } }>;
  /** After an unclear insert failure: did the record get saved anyway? */
  findRecord(path: string): Promise<{ id: string; uploaded_at: string } | null>;
  /** Server clean-up (users have no storage delete right). */
  removeImage(path: string): Promise<void>;
};

export type SaveResult =
  | { ok: true; id: string; uploadedAt: string }
  | { ok: false; status: number; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The browser always sends a compressed JPEG (compressImage); check the bytes, not the label. */
export function isJpeg(b: Uint8Array): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

export async function saveProof(
  store: ProofStore,
  input: { userId: string; taskId: string; bytes: Uint8Array; newName: () => string },
): Promise<SaveResult> {
  const { userId, taskId, bytes } = input;
  if (!UUID.test(taskId)) return { ok: false, status: 400, error: "Unknown post." };
  if (!bytes.length) return { ok: false, status: 400, error: "The image is empty — choose it again." };
  if (bytes.length > MAX_PROOF_BYTES) return { ok: false, status: 413, error: "This image is over 2 MB — use a smaller screenshot." };
  if (!isJpeg(bytes)) return { ok: false, status: 415, error: "Couldn't read this image. Take a screenshot or save it as JPG / PNG." };

  const task = await store.getTask(taskId);
  if (!task) return { ok: false, status: 404, error: "This post no longer exists, or isn't one of yours." };

  // "<university>/<post>/<random>.jpg" — the storage rules read the first two parts.
  const path = `${task.university_id}/${task.id}/${input.newName()}.jpg`;

  const up = await store.uploadImage(path, bytes);
  if (up.error) {
    const refused = up.error.status === 403 || /row-level security|unauthori[sz]ed|policy/i.test(up.error.message);
    return refused
      ? { ok: false, status: 403, error: "You can't add proof to this post — only for your own university's posts, while they're pending." }
      : { ok: false, status: 502, error: "The image couldn't be saved. Please try again." };
  }

  const ins = await store.insertRecord({
    task_id: task.id, university_id: task.university_id, storage_path: path,
    size_bytes: bytes.length, mime: "image/jpeg", uploaded_by: userId,
  });
  if (ins.data) return { ok: true, id: ins.data.id, uploadedAt: ins.data.uploaded_at };

  // No clear answer from the database (no error code): the record may have been saved anyway.
  // Never remove an image whose record exists.
  if (!ins.error?.code) {
    const found = await store.findRecord(path);
    if (found) return { ok: true, id: found.id, uploadedAt: found.uploaded_at };
  }
  await store.removeImage(path);
  const msg = ins.error?.message ?? "";
  if (/row-level security/i.test(msg)) return { ok: false, status: 403, error: "You can't add proof to this post — only for your own university's posts, while they're pending." };
  // The trigger's messages are written for people (at most 3, pending only, archived, …).
  if (ins.error?.code === "42501" || ins.error?.code === "23514" || ins.error?.code === "P0002") {
    return { ok: false, status: ins.error.code === "P0002" ? 404 : 409, error: msg };
  }
  return { ok: false, status: 502, error: "The image couldn't be saved. Please try again." };
}
