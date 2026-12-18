import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROOF_BUCKET, MAX_PROOF_BYTES } from "@/lib/proof";
import { saveProof, isJpeg, type ProofStore } from "@/lib/proofUpload";

// POST /api/proofs — multipart: task_id, code, file (one compressed JPEG ≤ 2 MB).
// Assets (0074): asset = "se" (full admins: packed box / courier receipt photos → assets/se/<random>.jpg) or
// asset = <dispatch id> (its ticked receivers while open / sent back → assets/<dispatch>/<random>.jpg). Only the
// file is saved here; the dispatch functions check the paths when the form is sent. Storage rules (0074) decide.
// The phone talks only to PingBoard; this server saves the image and its record AS THE
// SIGNED-IN USER, so every storage / row rule in the database still applies (see
// lib/proofUpload.ts). Signed-out requests never get here (proxy sends them to /login).
// Size: Vercel accepts request bodies up to 4.5 MB; our images are ≤ 2 MB (avg ~110 KB).
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const json = (status: number, body: object) => NextResponse.json(body, { status });

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return json(401, { error: "Your session has ended — reload the page and sign in again." });

  // Refuse an oversized body before reading it (multipart adds a little on top of the image).
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_PROOF_BYTES + 64 * 1024) return json(413, { error: "This image is over 2 MB — use a smaller screenshot." });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json(400, { error: "The upload didn't arrive complete. Please try again." });
  }
  const file = form.get("file");
  if (!(file instanceof Blob)) return json(400, { error: "No image was sent — choose it again." });
  const asset = form.get("asset");
  if (asset !== null) return saveAssetPhoto(supabase, String(asset), file);
  const taskId = String(form.get("task_id") ?? "");
  const code = String(form.get("code") ?? "");

  const store: ProofStore = {
    async getTask(id) {
      const { data } = await supabase.from("tasks").select("id, university_id").eq("id", id).maybeSingle();
      return data ? { id: data.id as string, university_id: data.university_id as string } : null;
    },
    async uploadImage(path, bytes) {
      const { error } = await supabase.storage
        .from(PROOF_BUCKET)
        .upload(path, bytes, { contentType: "image/jpeg", upsert: false });
      if (!error) return { error: null };
      const status = Number((error as { statusCode?: string | number }).statusCode ?? (error as { status?: number }).status);
      return { error: { message: error.message, status: Number.isFinite(status) ? status : undefined } };
    },
    async insertRecord(row) {
      const { data, error } = await supabase.from("post_proofs").insert(row).select("id, uploaded_at").single();
      return {
        data: data ? { id: data.id as string, uploaded_at: data.uploaded_at as string } : null,
        error: error ? { message: error.message, code: error.code || undefined } : null,
      };
    },
    async findRecord(path) {
      const { data } = await createAdminClient().from("post_proofs").select("id, uploaded_at").eq("storage_path", path).maybeSingle();
      return data ? { id: data.id as string, uploaded_at: data.uploaded_at as string } : null;
    },
    async removeImage(path) {
      await createAdminClient().storage.from(PROOF_BUCKET).remove([path]);
    },
  };

  const r = await saveProof(store, {
    userId: user.id,
    taskId,
    bytes: new Uint8Array(await file.arrayBuffer()),
    newName: () => randomUUID(),
  });
  if (!r.ok) return json(r.status, { error: r.error });

  if (/^[a-z0-9-]{1,40}$/i.test(code)) revalidatePath(`/u/${code}/task/${taskId}`);
  revalidatePath("/admin/tasks");
  return json(200, { id: r.id, uploadedAt: r.uploadedAt });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function saveAssetPhoto(supabase: Awaited<ReturnType<typeof createClient>>, scope: string, file: Blob) {
  if (scope !== "se" && !UUID.test(scope)) return json(400, { error: "Unknown dispatch." });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) return json(400, { error: "The image is empty — choose it again." });
  if (bytes.length > MAX_PROOF_BYTES) return json(413, { error: "This image is over 2 MB — use a smaller photo." });
  if (!isJpeg(bytes)) return json(415, { error: "Couldn't read this image. Take a photo or save it as JPG / PNG." });
  const path = `assets/${scope.toLowerCase()}/${randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(PROOF_BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) {
    const status = Number((error as { statusCode?: string | number }).statusCode ?? (error as { status?: number }).status);
    const refused = status === 403 || /row-level security|unauthori[sz]ed|policy/i.test(error.message);
    return refused
      ? json(403, { error: scope === "se" ? "Only full admins can add dispatch photos." : "You can add photos only to a dispatch you're ticked on, while it's waiting for you." })
      : json(502, { error: "The image couldn't be saved. Please try again." });
  }
  return json(200, { path });
}
