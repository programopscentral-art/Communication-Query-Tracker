"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAppUser, requireAdmin, requireWriteAdmin, isFullAdmin, READ_ONLY_MESSAGE } from "@/lib/auth";
import { adminEmailProblem } from "@/lib/adminEmail";
import { runSheetSync, describeSync, recordSyncStatus } from "@/lib/sheetSync";
import { toE164, utcToIstLocalInput } from "@/lib/format";
import { batchesFromForm, sameBatches } from "@/lib/batches";
import { lockReason, isLockError, isTooSoon } from "@/lib/postLock";
import { isLinkOrNA, LINK_MESSAGE } from "@/lib/links";
import { channelsFromForm, sameChannels, firstMissingChannel, tickToPublishMessage, CHANNEL_JOIN, isCombinedChannelName, ONE_CHANNEL_MESSAGE } from "@/lib/channels";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// ── Sync now: pull the Google Sheet on demand (admin, Sheet mode only) ───────
export type SyncState = { error?: string; message?: string };

export async function syncSheetNow(_prev: SyncState, _fd: FormData): Promise<SyncState> {
  if (!isFullAdmin(await requireAdmin())) return { error: READ_ONLY_MESSAGE };
  // Service connection, exactly like the automatic sync (0066): after creation only a post's message can be
  // changed by a signed-in user, and the sheet sync must never be blocked by that. Full admins only (checked above).
  const supabase = createAdminClient();

  const { data: settings } = await supabase.from("app_settings").select("data_source_mode").eq("id", 1).single();
  if (settings?.data_source_mode !== "sheet") {
    return { error: "Sync is only allowed in Sheet mode. Switch the data source to Google Sheet first." };
  }

  try {
    const r = await runSheetSync(supabase);
    const message = describeSync(r);
    await recordSyncStatus(supabase, "manual", true, message);
    revalidatePath("/admin/data-source");
    revalidatePath("/admin/schedule");
    revalidatePath("/admin");
    return { message };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Sync failed.";
    await recordSyncStatus(supabase, "manual", false, message);
    revalidatePath("/admin/data-source");
    return { error: message };
  }
}

export type StatusState = { error?: string; message?: string; at?: number };

/** Staff (or admin) save a post's status. Staff rules (0055, the database checks too):
 *  Published only from the publish time and only with ≥ 1 proof image; Blocked /
 *  Restricted any time; locked once set. Full admins: any status, any time. */
export async function updateTaskStatus(_prev: StatusState, formData: FormData): Promise<StatusState> {
  const user = await requireAppUser();
  const supabase = await createClient();

  const id = String(formData.get("task_id"));
  const status = String(formData.get("execution_status") ?? "");
  const issue = (formData.get("issue_blocker") as string | null)?.trim() || null;
  const code = String(formData.get("code"));
  if (!status) return { error: "Choose a status.", at: Date.now() };

  if (user.role !== "admin" && status === "published") {
    const { data: t } = await supabase.from("tasks").select("publish_at").eq("id", id).maybeSingle();
    if (t?.publish_at && Date.now() < new Date(t.publish_at as string).getTime()) {
      return { error: "You can mark this Published after its publish time.", at: Date.now() };
    }
    const { count } = await supabase.from("post_proofs").select("id", { count: "exact", head: true }).eq("task_id", id);
    if (!count) return { error: "Upload at least one proof image before marking it Published.", at: Date.now() };
    // PB-05 (0065): a checklist post (+ New after 0065, several channels) needs every channel ticked.
    const { data: ch } = await supabase.from("tasks").select("channels, channel_checklist").eq("id", id).maybeSingle();
    const { data: ticks } = await supabase.from("post_channel_ticks").select("channel").eq("task_id", id);
    const missing = firstMissingChannel(ch?.channels as string[] | null, ch?.channel_checklist as boolean | null, (ticks ?? []).map((k) => k.channel as string));
    if (missing) return { error: tickToPublishMessage(missing), at: Date.now() };
  }

  const patch: Record<string, unknown> = { execution_status: status, issue_blocker: issue, updated_by: user.id };
  if (status === "published") patch.actual_publish_date = new Date().toISOString(); // stamp the actual publish time

  const { error } = await supabase.from("tasks").update(patch).eq("id", id);
  if (error) {
    // The database's own messages are written for people (status locked, not before the
    // publish time, proof missing) — show them on the form.
    return { error: error.code === "42501" ? error.message : `Couldn't save: ${error.message}`, at: Date.now() };
  }
  revalidatePath(`/u/${code}/task/${id}`);
  revalidatePath(`/u/${code}`);
  return { message: "Saved ✓", at: Date.now() };
}

/** Remove a proof image (0055). Staff: only their own, while the post is pending; full
 *  admins: any image, any time. The database decides (row rules) and records it in History;
 *  the file is then removed from storage by the server. */
export async function deleteProof(_prev: StatusState, formData: FormData): Promise<StatusState> {
  await requireAppUser();
  const supabase = await createClient();
  const id = String(formData.get("proof_id") ?? "");
  const code = String(formData.get("code") ?? "");
  const taskId = String(formData.get("task_id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Unknown image.", at: Date.now() };
  const { data, error } = await supabase.from("post_proofs").delete().eq("id", id).select("storage_path");
  if (error) return { error: `Couldn't remove the image: ${error.message}`, at: Date.now() };
  if (!data?.length) return { error: "You can't remove this image (only your own, while the post is pending).", at: Date.now() };
  const { createAdminClient } = await import("@/lib/supabase/admin");
  await createAdminClient().storage.from("post-proofs").remove([data[0].storage_path as string]);
  revalidatePath(`/u/${code}/task/${taskId}`);
  revalidatePath("/admin/tasks");
  return { message: "Image removed.", at: Date.now() };
}

// The post "Send reminder now" (sendReminderNow → enqueue_manual_reminder) was removed
// on 2026-12-01 (migration 0052 revokes the database function too).

/** Fields a full admin can change on a post after creation (0073). University and team are read-only
 *  (the database refuses them, PB031); status / issue / actual publish time are updated on the post page. */
const EDIT_TEXT_FIELDS = [
  "update_type", "category", "priority", "content_type",
  "target_audience", "message_content", "poster_drive_link", "special_instructions",
] as const;
const sameText = (a: unknown, b: unknown) =>
  String(a ?? "").replace(/\r\n/g, "\n").trim() === String(b ?? "").replace(/\r\n/g, "\n").trim();

/** Admin-only edit of a post (0073: every field except university and team). Keeps source_key stable so a later
 *  sheet sync won't re-insert the row. Saves only the fields that changed, so "Edited" (0063) and History reflect
 *  real changes; a changed publish time re-plans the reminders (database trigger). Locked posts (PB-02: not
 *  pending, or less than 30 minutes to publish) are refused here and by the database; the post page says why.
 *  A refused value sends the admin back to the edit page with the reason (?error=…); nothing is saved. */
export async function updateTaskFull(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "task_id");
  const code = s(formData, "code");
  const postPage = `/u/${code}/task/${id}`;
  const back = (why: string) => redirect(`${postPage}/edit?error=${why}`);

  const { data: cur } = await supabase
    .from("tasks")
    .select(`execution_status, publish_at, batches, channels, ${EDIT_TEXT_FIELDS.join(", ")}`)
    .eq("id", id)
    .maybeSingle();
  if (!cur) redirect(`/u/${code}`);
  const current = cur as unknown as Record<string, unknown>;
  if (lockReason(current.execution_status as string, current.publish_at as string | null)) redirect(postPage);

  const form: Record<(typeof EDIT_TEXT_FIELDS)[number], string | null> = {
    update_type: s(formData, "update_type") || null,
    category: s(formData, "category") || null,
    priority: s(formData, "priority") || "Normal",
    content_type: s(formData, "content_type") || null,
    target_audience: s(formData, "target_audience") || null,
    message_content: s(formData, "message_content") || null,
    poster_drive_link: s(formData, "poster_drive_link") || null,
    special_instructions: s(formData, "special_instructions") || null,
  };
  const patch: Record<string, unknown> = {};
  for (const f of EDIT_TEXT_FIELDS) {
    // a post stored without a priority shows "Normal" in the picker; leaving it is not a change
    if (f === "priority" && current.priority == null && form.priority === "Normal") continue;
    if (!sameText(form[f], current[f])) patch[f] = form[f];
  }
  const publishInput = s(formData, "publish_at");
  if (publishInput !== utcToIstLocalInput(current.publish_at as string | null)) patch.publish_at = istLocalToUTC(publishInput || null);
  const batches = batchesFromForm(formData.getAll("batches"));
  if (!sameBatches(batches, current.batches as string[] | null)) patch.batches = batches;
  // PB-05 (0065): channels are a list; the database keeps the channel text and the checklist ticks in step.
  const channels = channelsFromForm(formData.getAll("channels"));
  if (!sameChannels(channels, current.channels as string[] | null)) patch.channels = channels;

  // 0073: the same checks the database makes, so the admin gets the reason on the form.
  if ("publish_at" in patch && (!patch.publish_at || isTooSoon(patch.publish_at as string))) back("publish_soon");
  if ("channels" in patch && !patch.channels) back("no_channel");
  if ("poster_drive_link" in patch && !isLinkOrNA(patch.poster_drive_link as string | null)) back("poster_link");

  if (Object.keys(patch).length) {
    const { error } = await supabase.from("tasks").update(patch).eq("id", id);
    if (error) {
      if (isLockError(error)) redirect(postPage); // locked in the meantime — the post page says why
      if (error.code === "PB032") back("poster_link");
      if (error.code === "22023") back(/channel/i.test(error.message) ? "no_channel" : "publish_soon");
      throw new Error(error.message);
    }
  }

  revalidatePath(postPage);
  revalidatePath(`/u/${code}`);
  redirect(postPage);
}

/** Admin-only delete of a task (cascades its reminders; audited). A post with proof
 *  images can't be deleted (0055) — the message is returned instead of the error page.
 *  Deleting is NOT time-locked (PB-02: only editing locks 30 minutes before publishing). */
export async function deleteTask(formData: FormData): Promise<{ error?: string } | void> {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "task_id");
  const code = s(formData, "code");

  const { error } = await supabase.from("tasks").delete().eq("id", id);
  if (error) {
    if (error.code === "23503") return { error: error.message }; // "…Delete its proof images first."
    throw new Error(error.message);
  }

  revalidatePath(`/u/${code}`);
  revalidatePath("/admin/schedule");
  redirect(`/u/${code}`);
}

/** Admin posts an internal (admin-only) message. */
export async function postInternalMessage(formData: FormData) {
  const user = await requireWriteAdmin();
  const supabase = await createClient();

  const body = String(formData.get("body")).trim();
  if (!body) return;

  const { error } = await supabase
    .from("internal_messages")
    .insert({ body, author_id: user.id });
  if (error) throw new Error(error.message);

  revalidatePath("/admin/comms");
}

// ── Staff (BOA) management — admin only ──────────────────────────────────────
export type StaffFormState = { error?: string };

/** Turn a Postgres/Supabase error into a clear, human message for the admin. */
function friendlyDbError(e: { code?: string; message?: string; details?: string }): string {
  const blob = `${e.message ?? ""} ${e.details ?? ""}`.toLowerCase();
  if (e.code === "23505" || blob.includes("duplicate key")) {
    if (blob.includes("whatsapp")) return "That WhatsApp number is already assigned to another staff member.";
    if (blob.includes("employee_id")) return "That Employee ID already exists.";
    return "A staff member with these details already exists.";
  }
  if (blob.includes("whatsapp_e164_format") || blob.includes("check constraint")) {
    return "WhatsApp number must be valid E.164 (e.g. +919876543210) — no spaces or dashes.";
  }
  return e.message || "Could not save. Please check the details and try again.";
}

// useActionState-compatible: (prevState, formData) → state. Returns an error to
// show inline instead of throwing (which would white-screen the page).
export async function createStaff(
  _prev: StaffFormState,
  formData: FormData,
): Promise<StaffFormState> {
  if (!isFullAdmin(await requireAdmin())) return { error: READ_ONLY_MESSAGE };
  const supabase = await createClient();

  const universityId = s(formData, "university_id");
  const phone = toE164(s(formData, "whatsapp_e164"));
  if (!phone) {
    return { error: "Enter a valid WhatsApp number — a 10-digit Indian mobile or a full +country-code number." };
  }
  const { data: boa, error } = await supabase
    .from("boas")
    .insert({
      employee_id: s(formData, "employee_id") || null, // optional (0056): empty = no ID
      name: s(formData, "name"),
      designation: s(formData, "designation") || null,
      whatsapp_e164: phone,
      email: s(formData, "email") || null,
    })
    .select("id")
    .single();
  if (error) return { error: friendlyDbError(error) };

  if (universityId) {
    const { error: aerr } = await supabase.from("university_boas").insert({
      university_id: universityId,
      boa_id: boa.id,
      role: s(formData, "role") || "primary",
      team_scope: s(formData, "team_scope"),
      receive_reminders: formData.get("receive_reminders") === "on",
    });
    // Roll back the orphan boa if the assignment failed, then report.
    if (aerr) {
      await supabase.from("boas").delete().eq("id", boa.id);
      return { error: friendlyDbError(aerr) };
    }
  }
  revalidatePath("/admin/staff");
  redirect(`/admin/staff/${boa.id}`);
}

export async function updateStaff(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "boa_id");
  const phone = toE164(s(formData, "whatsapp_e164"));
  if (!phone) {
    throw new Error("Enter a valid WhatsApp number — a 10-digit Indian mobile or a full +country-code number.");
  }
  const { error } = await supabase
    .from("boas")
    .update({
      employee_id: s(formData, "employee_id") || null, // optional (0056): empty = no ID
      name: s(formData, "name"),
      designation: s(formData, "designation") || null,
      whatsapp_e164: phone,
      email: s(formData, "email") || null,
      active: formData.get("active") === "on",
    })
    .eq("id", id);
  if (error) throw new Error(friendlyDbError(error));
  revalidatePath(`/admin/staff/${id}`);
  revalidatePath("/admin/staff");
}

/** Quick soft toggle from the directory — deactivate/reactivate a BOA.
 *  Deactivating stops future reminders (eligibility checks `active`) and the
 *  0017 trigger regenerates jobs; it preserves all history. */
export async function setStaffActive(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "boa_id");
  const active = s(formData, "active") === "true";
  const { error } = await supabase.from("boas").update({ active }).eq("id", id);
  if (error) throw new Error(friendlyDbError(error));
  revalidatePath("/admin/staff");
  revalidatePath(`/admin/staff/${id}`);
}

/** Permanent delete of a BOA. FK cascade removes their assignments and
 *  reminder_jobs; any linked login (app_users.boa_id) is set null (that person
 *  keeps their account but loses the staff link until re-added by email). */
export async function deleteStaff(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "boa_id");
  const { error } = await supabase.from("boas").delete().eq("id", id);
  if (error) throw new Error(friendlyDbError(error));
  revalidatePath("/admin/staff");
}

export async function upsertAssignment(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const boaId = s(formData, "boa_id");
  const { error } = await supabase.from("university_boas").upsert(
    {
      university_id: s(formData, "university_id"),
      boa_id: boaId,
      role: s(formData, "role") || "primary",
      team_scope: s(formData, "team_scope"),
      receive_reminders: formData.get("receive_reminders") === "on",
    },
    { onConflict: "university_id,boa_id,team_scope" },
  );
  if (error) throw new Error(error.message);
  revalidatePath(`/admin/staff/${boaId}`);
}

export type LinkState = { error?: string; message?: string; at?: number };

/** Turn "Receive reminders" on / off for ONE university link of a staff member (full
 *  admins). This is the tick the reminder engine and Admin → Teams use for Heads-up /
 *  Last call / Follow-up and for report reminders. Recorded in History. */
export async function setLinkReminders(_prev: LinkState, formData: FormData): Promise<LinkState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return { error: READ_ONLY_MESSAGE, at: Date.now() };
  const supabase = await createClient();
  const boaId = s(formData, "boa_id");
  const uniId = s(formData, "university_id");
  const scope = s(formData, "team_scope");
  const on = s(formData, "on") === "true";

  const { data, error } = await supabase
    .from("university_boas")
    .update({ receive_reminders: on })
    .eq("boa_id", boaId)
    .eq("university_id", uniId)
    .eq("team_scope", scope)
    .select("receive_reminders, universities(name), boas(name)");
  if (error) return { error: `Couldn't save: ${error.message}`, at: Date.now() };
  if (!data?.length) return { error: "That assignment wasn't found — reload the page.", at: Date.now() };
  const row = data[0] as unknown as { universities: { name: string } | null; boas: { name: string } | null };
  const uni = row.universities?.name ?? "the university";
  const who = row.boas?.name ?? "this person";

  // History (who, which university, on / off). audit_log is written only by the database
  // and the service connection — the signed-in admin is recorded as the actor.
  const { createAdminClient } = await import("@/lib/supabase/admin");
  await createAdminClient().from("audit_log").insert({
    actor_id: me.id,
    entity: "staff_link",
    entity_id: boaId,
    action: "update",
    changes: { staff_link: { change: on ? "reminders_on" : "reminders_off", staff: who, university: uni, team_scope: scope || "All teams" } },
  });

  revalidatePath(`/admin/staff/${boaId}`);
  revalidatePath("/admin/staff");
  revalidatePath("/admin/teams");
  return { message: on ? `Reminders ON — ${who} will be tagged for ${uni}.` : `Reminders OFF — ${who} won't be tagged for ${uni} (Escalation still tags PM / COS by role).`, at: Date.now() };
}

export async function removeAssignment(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const boaId = s(formData, "boa_id");
  const { error } = await supabase
    .from("university_boas")
    .delete()
    .eq("university_id", s(formData, "university_id"))
    .eq("boa_id", boaId)
    .eq("team_scope", s(formData, "team_scope"));
  if (error) throw new Error(error.message);
  revalidatePath(`/admin/staff/${boaId}`);
}

// ── Tickets ──────────────────────────────────────────────────────────────────
export async function createTicket(formData: FormData) {
  const user = await requireAppUser();
  const supabase = await createClient();
  const code = s(formData, "code");

  const { data: uni } = await supabase.from("universities").select("id").eq("code", code).single();
  const tags = s(formData, "tags")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const { error } = await supabase.from("tickets").insert({
    university_id: uni?.id ?? null,
    raised_by: user.id,
    raised_by_name: user.full_name ?? user.email,
    raised_by_email: user.email,
    subject: s(formData, "subject"),
    description: s(formData, "description") || null,
    priority: s(formData, "priority") || "normal",
    tags,
    link: s(formData, "link") || null,
  });
  if (error) throw new Error(error.message);
  revalidatePath(`/u/${code}/tickets`);
}

export async function updateTicketStatus(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "ticket_id");
  const { error } = await supabase
    .from("tickets")
    .update({ status: s(formData, "status") })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/admin/tickets");
}

/** Optionally tag a ticket to a person (an app user). Empty clears it. Admin only. */
export async function assignTicket(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const id = s(formData, "ticket_id");
  const assignee = s(formData, "assigned_to");

  let patch: Record<string, unknown> = {
    assigned_to: null,
    assigned_to_name: null,
    assigned_to_email: null,
    assigned_at: null,
  };
  if (assignee) {
    const { data: u } = await supabase
      .from("app_users")
      .select("id, full_name, email")
      .eq("id", assignee)
      .single();
    patch = {
      assigned_to: u?.id ?? null,
      assigned_to_name: u?.full_name ?? u?.email ?? null,
      assigned_to_email: u?.email ?? null,
      assigned_at: new Date().toISOString(),
    };
  }
  const { error } = await supabase.from("tickets").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/admin/tickets");
}

// ── Announcement bar management — admin only ─────────────────────────────────
export async function createAnnouncement(formData: FormData) {
  const user = await requireWriteAdmin();
  const supabase = await createClient();
  const uni = s(formData, "university_id");
  const { error } = await supabase.from("announcements").insert({
    university_id: uni || null,
    message: s(formData, "message"),
    kind: s(formData, "kind") || "info",
    created_by: user.id,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/admin/announcements");
}

export async function setAnnouncementActive(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const { error } = await supabase
    .from("announcements")
    .update({ active: formData.get("active") === "true" })
    .eq("id", s(formData, "id"));
  if (error) throw new Error(error.message);
  revalidatePath("/admin/announcements");
}

// Grant / revoke Admin-console access for a staff member (admin only).
export async function setAdminAccess(formData: FormData) {
  await requireWriteAdmin();
  const supabase = await createClient();
  const boaId = s(formData, "boa_id");
  const on = formData.get("can_view_admin") === "true";
  const { error } = await supabase.from("app_users").update({ can_view_admin: on }).eq("boa_id", boaId);
  if (error) throw new Error(error.message);
  revalidatePath(`/admin/staff/${boaId}`);
}

// ── Admin Access: promote/demote a @nxtwave.co.in email to full admin ────────
// useActionState-compatible: returns a message (title + what to do) instead of
// throwing, so a refusal shows inline rather than crashing to the error page.
// `email` echoes what was typed so the field keeps it after an error; `at`
// changes every submit so the form re-renders with it.
export type AccessState = {
  tone?: "error" | "success" | "info";
  title?: string;
  detail?: string;
  email?: string;
  level?: "admin" | "viewer";
  at?: number;
};

const notFullAdmin = (): AccessState => ({
  tone: "error",
  title: "You can't change admin access",
  detail: "You have read-only admin access. Only full admins can grant or remove admin access — ask a full admin to do this for you.",
  at: Date.now(),
});
const tryAgain = (what: string, e: { message: string }): AccessState => ({
  tone: "error",
  title: `Couldn't ${what} right now`,
  detail: `Please try again in a moment. If it keeps happening, send this to the tech team: ${e.message}`,
  at: Date.now(),
});

export async function grantAdmin(_prev: AccessState, formData: FormData): Promise<AccessState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return notFullAdmin();
  const supabase = await createClient();
  const typed = s(formData, "email");
  const email = typed.toLowerCase();
  const level: "admin" | "viewer" = s(formData, "level") === "viewer" ? "viewer" : "admin";
  const levelName = level === "admin" ? "full admin" : "read-only admin";
  const problem = adminEmailProblem(typed);
  if (problem) return { tone: "error", ...problem, email: typed, level, at: Date.now() };
  if (email === me.email.toLowerCase()) {
    return { tone: "error", title: "You can't change your own access", detail: "Ask another full admin if your access should change.", email: typed, level, at: Date.now() };
  }

  // Already at this level / already invited? Say so instead of silently re-saving.
  const [{ data: account }, { data: invite }] = await Promise.all([
    supabase.from("app_users").select("role, can_view_admin").eq("email", email).maybeSingle(),
    supabase.from("admin_emails").select("email, level").eq("email", email).maybeSingle(),
  ]);
  const current = account ? (account.role === "admin" ? "admin" : account.can_view_admin ? "viewer" : null) : null;
  if (account && current === level) {
    return { tone: "info", title: `Already a ${levelName}`, detail: `${email} already has ${levelName} access — nothing to change.`, at: Date.now() };
  }
  if (!account && invite?.level === level) {
    return { tone: "info", title: "Already invited", detail: `${email} is already invited as a ${levelName}. Access switches on the first time they sign in.`, at: Date.now() };
  }

  // Persist in the allowlist (so it sticks even on re-provision)…
  const { error: e1 } = await supabase.from("admin_emails").upsert({ email, level }, { onConflict: "email" });
  if (e1) return { ...tryAgain("grant access", e1), email: typed, level };
  // …and apply it now if they've already signed in.
  const { data: changed, error: e2 } = await supabase
    .from("app_users")
    .update(level === "admin" ? { role: "admin", can_view_admin: false } : { role: "boa", can_view_admin: true })
    .eq("email", email)
    .select("id");
  if (e2) return { ...tryAgain("finish granting access", e2), email: typed, level };

  revalidatePath("/admin/access");
  if (!changed?.length) {
    return { tone: "success", title: "Invite saved", detail: `${email} hasn't signed in to PingBoard yet. They'll be a ${levelName} as soon as they sign in with Google.`, at: Date.now() };
  }
  const what = current === "admin" && level === "viewer" ? "changed to read-only admin" : `now a ${levelName}`;
  return { tone: "success", title: "Access updated", detail: `${email} is ${what}. It takes effect the next time they open or refresh PingBoard.`, at: Date.now() };
}

export async function revokeAdmin(_prev: AccessState, formData: FormData): Promise<AccessState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return notFullAdmin();
  const supabase = await createClient();
  const email = s(formData, "email").toLowerCase();
  if (email === me.email.toLowerCase()) {
    return { tone: "error", title: "You can't remove yourself", detail: "Ask another full admin if your own access should be removed.", at: Date.now() };
  }

  const { error: e1 } = await supabase.from("admin_emails").delete().eq("email", email);
  if (e1) return tryAgain("remove admin access", e1);
  const { error: e2 } = await supabase.from("app_users").update({ role: "boa", can_view_admin: false }).eq("email", email);
  if (e2) return tryAgain("finish removing admin access", e2);

  revalidatePath("/admin/access");
  return { tone: "success", title: "Admin access removed", detail: `${email} no longer has admin access (full or read-only).`, at: Date.now() };
}

// ── UI authoring: dynamic dropdowns + direct task creation ───────────────────
const REF_TABLES: Record<string, string> = {
  team: "ref_team",
  update_type: "ref_update_type",
  category: "ref_category",
  priority: "ref_priority",
  channel: "ref_channel",
  content_type: "ref_content_type",
  target_audience: "ref_target_audience",
  batch: "ref_batch",
};

// IST wall-clock (from <input type=datetime-local>) → UTC ISO. India = UTC+5:30.
function istLocalToUTC(v: string | null): string | null {
  if (!v) return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi) - 330 * 60000).toISOString();
}

function sourceKey(parts: (string | null)[]): string {
  return createHash("sha1").update(parts.map((p) => p ?? "").join("|")).digest("hex");
}

/** Add a new dropdown value (or a new university) — admin only. Returns it. */
export async function addOption(kind: string, value: string): Promise<{ value: string; label: string }> {
  await requireWriteAdmin();
  const supabase = await createClient();
  const v = value.trim();
  if (!v) throw new Error("Empty value");

  if (kind === "university") {
    const code = v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "uni";
    // Already exists (by name, code or alias)? Return it — never overwrite its name / aliases.
    const k = v.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const { data: all } = await supabase.from("universities").select("id, name, code, aliases, hidden");
    const hit = (all ?? []).find((u) =>
      [u.name as string, u.code as string, ...((u.aliases as string[] | null) ?? [])].some((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "") === k),
    );
    if (hit) {
      if (hit.hidden) throw new Error(`${hit.name} is hidden — show it again on Admin → Lists first.`);
      return { value: hit.id as string, label: hit.name as string };
    }
    const { data, error } = await supabase.from("universities").insert({ name: v, code, aliases: [v] }).select("id, name").single();
    if (error) throw new Error(error.message);
    revalidatePath("/admin/compose");
    return { value: data.id as string, label: data.name as string };
  }

  const table = REF_TABLES[kind];
  if (!table) throw new Error("Unknown dropdown");
  // 0070: one channel per picker entry (the database refuses it too, SQLSTATE 23514)
  if (kind === "channel" && isCombinedChannelName(v)) throw new Error(ONE_CHANNEL_MESSAGE);
  if (kind === "batch") {
    // A renamed batch's old name → the current one; a hidden batch can't be re-added here.
    const { data: rows } = await supabase.from("ref_batch").select("value, aliases, hidden");
    const hit = (rows ?? []).find((r) => (r.value as string).toLowerCase() === v.toLowerCase() || ((r.aliases as string[] | null) ?? []).some((a) => a.toLowerCase() === v.toLowerCase()));
    if (hit?.hidden) throw new Error(`Batch ${hit.value} is hidden — show it again on Admin → Lists first.`);
    if (hit) return { value: hit.value as string, label: hit.value as string };
  }
  const { error } = await supabase.from(table).upsert({ value: v }, { onConflict: "value" });
  if (error) throw new Error(error.message);
  revalidatePath("/admin/compose");
  return { value: v, label: v };
}

/** Create one task directly from the UI. Sheet-identical rows dedupe via
 *  source_key (Sheet wins on later import). Admin / granted only. */
export async function createTaskEntry(formData: FormData) {
  const user = await requireWriteAdmin();
  const supabase = await createClient();

  // One or many universities ("All" checks them all client-side).
  const universityIds = [...new Set(formData.getAll("university_ids").map(String).filter(Boolean))];
  if (universityIds.length === 0) throw new Error("Please select at least one university.");

  // Hidden universities (Admin → Lists) are left out of the picker; refuse them here too, so a stale or
  // edited form can't add them. Concealed ones (0060) aren't readable at all, so they're refused the same way.
  const { data: unis } = await supabase
    .from("universities")
    .select("id, name, code")
    .in("id", universityIds)
    .eq("hidden", false);
  if (!unis || unis.length === 0) throw new Error("Selected universities not found.");
  if (unis.length !== universityIds.length) {
    throw new Error("Some selected universities are hidden or no longer exist. Reload the page and pick again.");
  }

  const publish_at = istLocalToUTC(s(formData, "publish_at") || null);
  // PB-05 (0065): several channels; the database keeps tasks.channel = these joined (used in the dedup key too).
  const channels = channelsFromForm(formData.getAll("channels"));
  const channel = channels ? channels.join(CHANNEL_JOIN) : null;
  const content_type = s(formData, "content_type") || null;
  const message = s(formData, "message_content") || null;
  // PB-10: the poster link stays optional, but a value must be NA / N/A or a http(s) link (the database re-checks, 0067).
  const poster = s(formData, "poster_drive_link");
  if (!isLinkOrNA(poster)) throw new Error(`Poster Drive link: ${LINK_MESSAGE}`);

  const base = {
    origin: "ui",
    created_source_by: user.id,
    // One id for every university's copy of this submission ("My posts" shows them as one row, 0061).
    // Generated here on the server, never taken from the form.
    post_group_id: randomUUID(),
    team: s(formData, "team") || null,
    entry_date: s(formData, "entry_date") || null,
    update_type: s(formData, "update_type") || null,
    category: s(formData, "category") || null,
    priority: s(formData, "priority") || "Normal",
    channel,
    channels,
    // Channel checklist (0065): only + New posts with 2+ channels. The database re-checks this on insert
    // (full admin, app-authored, 2+ channels) and never lets it change afterwards.
    channel_checklist: (channels?.length ?? 0) >= 2,
    content_type,
    target_audience: s(formData, "target_audience") || null,
    message_content: message,
    poster_drive_link: poster || null,
    publish_at,
    special_instructions: s(formData, "special_instructions") || null,
    batches: batchesFromForm(formData.getAll("batches")), // same batches for every university
    // Response fields are owned by the university staff — always start clean,
    // regardless of anything sent from the client.
    execution_status: "pending" as const,
    actual_publish_date: null,
    issue_blocker: null,
  };

  // Fan out: one task per selected university, each with its own dedup key.
  const records = unis.map((u) => ({
    ...base,
    university_id: u.id,
    source_key: sourceKey([u.name, publish_at, channel, content_type, (message ?? "").slice(0, 120)]),
  }));

  const { data, error } = await supabase
    .from("tasks")
    .upsert(records, { onConflict: "source_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    throw new Error("Matching entries already exist for the selected universities — nothing duplicated.");
  }

  revalidatePath("/admin/schedule");
  // Single uni → its board; multiple → the schedule overview.
  if (unis.length === 1) redirect(`/u/${unis[0].code}`);
  redirect("/admin/schedule");
}

// Switching the data source moved to app/data-source-actions.ts (allow-list, 0048).

// ── Channel checklist (PB-05, 0065) ──────────────────────────────────────────
export type TickResult = { error?: string; done?: boolean; at?: string | null; doneCount?: number; total?: number };

/** Tick / untick one of a post's channels. Saved at once; the database decides who may (this university's
 *  staff or a full admin, only while the post is pending / in progress) and records it in History. */
export async function tickChannel(taskId: string, code: string, channel: string, done: boolean): Promise<TickResult> {
  await requireAppUser();
  if (!/^[0-9a-f-]{36}$/i.test(taskId) || !channel) return { error: "Unknown post or channel." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_channel_tick", { p_task: taskId, p_channel: channel, p_done: done });
  if (error) {
    if (error.code === "42501" || error.code === "22023" || error.code === "P0002") return { error: error.message };
    return { error: "Couldn't save the tick. Check your connection and try again." };
  }
  const r = data as { done: boolean; at: string | null; done_count: number; total: number };
  revalidatePath(`/u/${code}/task/${taskId}`);
  revalidatePath(`/u/${code}`);
  return { done: r.done, at: r.at, doneCount: r.done_count, total: r.total };
}
