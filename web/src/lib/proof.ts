// Proof of publishing (0055) — shared constants + browser-side image compression.
export const PROOF_BUCKET = "post-proofs";
export const MAX_PROOFS = 3;
export const MAX_PROOF_BYTES = 2 * 1024 * 1024; // the bucket refuses anything bigger
export const PROOF_TYPES = ["image/jpeg", "image/png", "image/webp"];
const LONG_SIDE = 1600;
const QUALITY = 0.8;

/** Is "Save update" enabled? (Same rules as the server action and the database.)
 *  Staff: nothing chosen → no; Blocked / Restricted → yes, any time; Published → only from
 *  the publish time and with ≥ 1 proof image. Admins: always (proof optional). */
export function saveEnabled(s: {
  isStaff: boolean; locked: boolean; status: string; uploading: boolean; timeReached: boolean; proofCount: number;
}): boolean {
  if (s.locked || !s.status || s.uploading) return false;
  if (!s.isStaff || s.status !== "published") return true;
  return s.timeReached && s.proofCount >= 1;
}

/** "<university>/<post>/<random>.jpg" — the storage rules read the first two parts. */
export function proofPath(universityId: string, taskId: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${universityId}/${taskId}/${rand}.jpg`;
}

/** Shrink a photo / screenshot in the browser: longest side ≤ 1600 px, JPEG 0.8 (~200–500 KB). */
export async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Please choose an image (JPEG, PNG or WebP).");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare the image.");
  ctx.fillStyle = "#fff"; // transparent PNGs → white, not black
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", QUALITY));
  if (!blob) throw new Error("Couldn't prepare the image.");
  if (blob.size > MAX_PROOF_BYTES) throw new Error("This image is still over 2 MB after compression — try a smaller screenshot.");
  return blob;
}
