"use server";

import { revalidatePath } from "next/cache";
import { requireAppUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTeamsSettings } from "@/lib/teamsSender";
import { inQuietWindow } from "@/lib/teamsCard";
import { postToTeams } from "@/lib/teams";
import { sendAssetCards } from "@/lib/assetSender";
import { STUDENT_COLS, loadStudents, userNames } from "@/lib/assetQueries";
import { PROOF_BUCKET } from "@/lib/proof";
import { UNI_LOAD_ERROR, type ListRowIn, type StudentRow, type UniRef } from "@/lib/studentCsv";

// Assets (0074). Every write is ONE database function (all tables save together or not at all); the status rules
// and who-may-do-what are checked inside it. These actions only pass the values on, turn refusals into plain
// messages, and post the action's Teams card straight away (outside quiet hours — otherwise it waits until 08:00).

export type AssetResult = { ok: true; message: string; id?: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAIN = new Set(["PB040", "PB041", "42501", "P0002", "22023"]);

function refusal(e: { code?: string; message: string }): AssetResult {
  if (e.code && PLAIN.has(e.code)) return { ok: false, error: e.message };
  if (/row-level security|permission denied/i.test(e.message)) return { ok: false, error: "You can't do this. Reload the page." };
  if (/invalid input syntax for type date|date\/time field value out of range/i.test(e.message)) return { ok: false, error: "One of the dates isn't valid." };
  return { ok: false, error: "Couldn't save. Please try again." };
}

type CardInfo = { card?: "queued" | "teams_off" | "no_recipients"; card_id?: number };

/** Post this action's card now. Returns a short note for the message ("" when nothing to add). */
async function postNow(c: CardInfo): Promise<string> {
  if (c.card !== "queued" || !c.card_id) return "";
  try {
    const admin = createAdminClient();
    const s = await loadTeamsSettings(admin);
    if (inQuietWindow(s.quietStart, s.quietEnd)) return ` (it posts at ${s.quietEnd} — quiet hours)`;
    await sendAssetCards(admin, s, postToTeams, { ids: [c.card_id] });
  } catch {
    // The every-minute Teams job picks it up.
  }
  return "";
}

/** "Teams is off" known when the action runs: say so in the dispatch's history (create / edit / cancel —
 *  send back, Send reminder now and the daily job already write their own line in the database). */
async function logTeamsOff(c: CardInfo, dispatchId: string) {
  if (c.card !== "teams_off") return;
  try {
    await createAdminClient().from("asset_dispatch_log").insert({
      dispatch_id: dispatchId, actor: "System", text: "No Teams card: Teams is off for this university.",
    });
  } catch {
    // The message to the admin already says it; the history line is a bonus.
  }
}

function revalidate() {
  revalidatePath("/admin/assets");
  revalidatePath("/u/[code]/assets", "page");
}

export type DispatchInput = {
  id?: string;
  university_id: string;
  event_name: string;
  origin: string;
  dispatch_date: string;
  courier: string;
  tracking_id: string;
  tracking_url: string;
  expected_delivery: string;
  note: string;
  packed_photos: string[];
  receipt_photos: string[];
  receivers: string[];
  /** student_product (0078): a list product, null = "No students for this product"; left out = not chosen (the
   *  database refuses). only_new = only students not already on an earlier dispatch. */
  items: { name: string; category: string; asset_tag: string; serial: string; qty: string; condition: string; remarks: string; student_product?: string | null; only_new?: boolean }[];
  /** "No students for this dispatch", or the saved list (0078). Students are copied in the database. */
  no_students: boolean;
  student_list_id: string | null;
};

export async function saveDispatch(input: DispatchInput): Promise<AssetResult> {
  await requireAppUser();
  const supabase = await createClient();
  const { id, ...p } = input;
  const payload = { ...p, items: p.items.map((i) => ({ ...i, qty: i.qty.trim() === "" ? null : Number(i.qty) })) };
  if (id) {
    if (!UUID.test(id)) return { ok: false, error: "Unknown dispatch." };
    const { data, error } = await supabase.rpc("asset_update", { p_id: id, p: payload });
    if (error) return refusal(error);
    const r = data as { code: string; changed: boolean; added_names?: string } & CardInfo;
    revalidate();
    if (!r.changed) return { ok: true, id, message: `${r.code}: nothing changed.` };
    await logTeamsOff(r, id);
    let extra = "";
    if (r.added_names) {
      extra = r.card === "teams_off" ? ` No Teams card for ${r.added_names}: Teams is off for this university.` : ` ${r.added_names} get${r.added_names.includes(",") ? "" : "s"} a Teams card.`;
    }
    return { ok: true, id, message: `${r.code} updated.${extra}${await postNow(r)}` };
  }
  const { data, error } = await supabase.rpc("asset_create", { p: payload });
  if (error) return refusal(error);
  const r = data as { id: string; code: string; names: string; students?: number } & CardInfo;
  await logTeamsOff(r, r.id);
  const note = await postNow(r);
  revalidate();
  const card = r.card === "queued"
    ? ` ${r.names} get${r.names.includes(",") ? "" : "s"} a Teams card${note}.`
    : r.card === "teams_off" ? " No Teams card: Teams is off for this university." : "";
  const list = r.students ? ` ${r.students.toLocaleString("en-IN")} student${r.students === 1 ? "" : "s"} added from the list.` : "";
  return { ok: true, id: r.id, message: `${r.code} sent.${list}${card}` };
}

export async function submitAck(input: {
  id: string; note: string; acks: { item_id: string; outcome: string; qty_received: number | null; photos: string[] }[];
}): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown dispatch." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("asset_submit", { p_id: input.id, p_acks: input.acks, p_note: input.note });
  if (error) return refusal(error);
  revalidate();
  return { ok: true, id: input.id, message: "✓ Submitted. The SE team will review it." };
}

export async function reviewDispatch(input: { id: string; decision: "approve" | "send_back"; remarks: string }): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown dispatch." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_review", { p_id: input.id, p_decision: input.decision, p_remarks: input.remarks });
  if (error) return refusal(error);
  const r = data as CardInfo;
  const note = await postNow(r);
  revalidate();
  if (input.decision === "approve") return { ok: true, id: input.id, message: "Approved ✓" };
  return {
    ok: true, id: input.id,
    message: r.card === "queued" ? `Sent back. The receivers get a Teams card with your remarks${note}.`
      : r.card === "teams_off" ? "Sent back. No Teams card: Teams is off for this university — the remarks are on the dispatch." : "Sent back.",
  };
}

/** Delete dispatch (0078; replaces Cancel): full admins, only while open — the database checks. A "withdrawn" Teams
 *  card goes to the receivers first (Teams on); then the photo files are removed. */
export async function deleteDispatch(input: { id: string }): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown dispatch." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_delete", { p_id: input.id });
  if (error) return refusal(error);
  const r = data as CardInfo & { code: string; names: string; photos: string[] | null };
  if (r.photos?.length) {
    try {
      await createAdminClient().storage.from(PROOF_BUCKET).remove(r.photos);
    } catch {
      // Orphan files only cost storage; the dispatch is gone either way.
    }
  }
  const note = await postNow(r);
  revalidate();
  const card = r.card === "queued"
    ? ` ${r.names} get${r.names.includes(",") ? "" : "s"} a Teams card saying it was withdrawn${note}.`
    : r.card === "teams_off" ? " No Teams card: Teams is off for this university." : "";
  return { ok: true, message: `${r.code} deleted.${card}` };
}

export async function remindDispatch(input: { id: string }): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown dispatch." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_remind_now", { p_id: input.id });
  if (error) return refusal(error);
  const r = data as CardInfo & { names: string };
  revalidate();
  if (r.card === "teams_off") return { ok: false, error: "No reminder sent: Teams is off for this university (Admin → Teams)." };
  if (r.card !== "queued") return { ok: false, error: "Nobody to remind on this dispatch." };
  const note = await postNow(r);
  return { ok: true, id: input.id, message: note ? `Reminder queued for ${r.names}${note}.` : `Reminder sent to ${r.names}.` };
}

/** Settings → Assets reminders (0075): reminder hour (IST) and days. Full admins only — save_asset_settings()
 *  checks that, the ranges, "after the reminder" and quiet hours, and writes the History entry. */
export async function saveAssetTiming(input: { remindHour: number; remindDays: number; escalateDays: number }): Promise<AssetResult> {
  await requireAppUser();
  const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_asset_settings", {
    p_remind_hour: n(input.remindHour), p_remind_after_days: n(input.remindDays), p_escalate_after_days: n(input.escalateDays),
  });
  if (error) return refusal(error);
  revalidatePath("/admin/asset-reminders");
  revalidate();
  return { ok: true, message: "Assets reminder settings saved. Applies to all open dispatches." };
}

// ── Students on a dispatch (0078: per product line) ─────────────────────────
// Reads go through the signed-in user's session (row rules: admins, or a ticked receiver of a dispatch that isn't
// cancelled). Writes are single database functions that check who / when. Student details never go to Teams.

export type StudentsResult =
  | { ok: true; students: StudentRow[]; names: Record<string, string> }
  | { ok: false; error: string };

async function withNames(students: StudentRow[]): Promise<Record<string, string>> {
  const names = await userNames(students.map((s) => s.marked_by));
  return Object.fromEntries(names);
}

export async function getStudents(dispatchId: string): Promise<StudentsResult> {
  await requireAppUser();
  if (!UUID.test(dispatchId)) return { ok: false, error: "Unknown dispatch." };
  try {
    const students = await loadStudents(await createClient(), dispatchId);
    return { ok: true, students, names: await withNames(students) };
  } catch {
    return { ok: false, error: "Couldn't load the students. Please try again." };
  }
}

/** Given / Not given / Undo for one or more students of ONE product line (a ticked receiver, once the SE team
 *  approved — 0077). Returns the changed rows so the screen updates without reloading the whole list. */
export async function markStudents(input: {
  id: string; itemId: string; ids: string[]; status: "given" | "not_given" | null; remarks?: string; bulk?: boolean;
}): Promise<{ ok: true; message: string; rows: StudentRow[]; names: Record<string, string> } | { ok: false; error: string }> {
  await requireAppUser();
  if (!UUID.test(input.id) || !UUID.test(input.itemId) || !input.ids.every((x) => UUID.test(x))) return { ok: false, error: "Unknown student." };
  if (input.status !== null && input.status !== "given" && input.status !== "not_given") return { ok: false, error: "Unknown status." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_mark_students", {
    p_id: input.id, p_item: input.itemId, p_ids: input.ids, p_status: input.status, p_remarks: input.remarks ?? null, p_bulk: !!input.bulk,
  });
  if (error) { const r = refusal(error); return r.ok ? { ok: false, error: "Couldn't save. Please try again." } : r; }
  const n = (data as { count: number }).count;
  const rows: StudentRow[] = [];
  for (let i = 0; i < input.ids.length; i += 200) {
    const { data: part } = await supabase.from("asset_students").select(STUDENT_COLS).in("id", input.ids.slice(i, i + 200));
    rows.push(...((part ?? []) as StudentRow[]));
  }
  revalidate();
  const what = input.status === "given" ? "Given" : input.status === "not_given" ? "Not given" : "not marked";
  return { ok: true, rows, names: await withNames(rows), message: `${n.toLocaleString("en-IN")} student${n === 1 ? "" : "s"} marked ${what}.` };
}

// ── Saved student lists (0078) ───────────────────────────────────────────────
// Full admins upload / delete (the database checks); full + read-only admins read (row rules).

/** The universities a student-list CSV may name, read now — so a page opened before a university was added,
 *  renamed or revealed doesn't refuse it. Concealed ones never come back (row rules); hidden ones do (they match). */
export async function getListUniversities(): Promise<{ ok: true; universities: UniRef[] } | { ok: false; error: string }> {
  await requireAppUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("universities").select("id, name, code, hidden").order("name");
  if (error || !data) return { ok: false, error: UNI_LOAD_ERROR };
  return { ok: true, universities: data.map((u) => ({ id: u.id as string, name: u.name as string, code: u.code as string, hidden: !!u.hidden })) };
}

/** Save a list. rows = [NIAT ID, name, batch, university as written, product] — ~60 bytes each, so 20,000 rows fit
 *  in one request (the server-action limit is 3 MB); one call, so the list is saved whole or not at all. The
 *  database re-cleans the rows and re-checks every university. */
export async function createStudentList(input: { name: string; file: string | null; rows: ListRowIn[] }): Promise<AssetResult> {
  await requireAppUser();
  if (!Array.isArray(input.rows)) return { ok: false, error: "The list isn't valid. Choose the CSV again." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("student_list_create", { p_name: input.name, p_file: input.file, p_rows: input.rows });
  if (error) return refusal(error);
  const r = data as { id: string; name: string; rows: number };
  revalidatePath("/admin/assets");
  return { ok: true, id: r.id, message: `"${r.name}" saved: ${r.rows.toLocaleString("en-IN")} row${r.rows === 1 ? "" : "s"}.` };
}

export async function deleteStudentList(input: { id: string }): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown list." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("student_list_delete", { p_id: input.id });
  if (error) return refusal(error);
  const r = data as { name: string; used_by: number };
  revalidate();
  return { ok: true, message: `"${r.name}" deleted.${r.used_by ? ` The ${r.used_by} dispatch${r.used_by === 1 ? "" : "es"} using it keep their students and marks.` : ""}` };
}

export type ListRow = { niat_id: string; name: string; batch: string | null; university: string; product: string };
/** A saved list's rows, for View (admins). */
export async function getListRows(id: string): Promise<{ ok: true; rows: ListRow[] } | { ok: false; error: string }> {
  await requireAppUser();
  if (!UUID.test(id)) return { ok: false, error: "Unknown list." };
  try {
    const supabase = await createClient();
    const rows: { niat_id: string; name: string; batch: string | null; university_id: string; product: string }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("student_list_rows").select("niat_id, name, batch, university_id, product")
        .eq("list_id", id).order("position").range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...((data ?? []) as typeof rows));
      if (!data || data.length < 1000) break;
    }
    const { data: unis } = await supabase.from("universities").select("id, name").in("id", [...new Set(rows.map((r) => r.university_id))]);
    const uniName = new Map((unis ?? []).map((u) => [u.id as string, u.name as string]));
    return { ok: true, rows: rows.map((r) => ({ niat_id: r.niat_id, name: r.name, batch: r.batch, university: uniName.get(r.university_id) ?? "—", product: r.product })) };
  } catch {
    return { ok: false, error: "Couldn't load the list. Please try again." };
  }
}

export type ListMatch = { product: string; students: number; earlier: number; codes: string[] };
/** The dispatch form's product choices for a list + university: students per product, and how many are already on
 *  an earlier dispatch (not this one) with those dispatches' codes. */
export async function getListMatches(input: { listId: string; universityId: string; dispatchId?: string | null }): Promise<{ ok: true; matches: ListMatch[] } | { ok: false; error: string }> {
  await requireAppUser();
  if (!UUID.test(input.listId) || !UUID.test(input.universityId) || (input.dispatchId && !UUID.test(input.dispatchId))) return { ok: false, error: "Unknown list." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("student_list_matches", { p_list: input.listId, p_university: input.universityId, p_dispatch: input.dispatchId ?? null });
  if (error) return { ok: false, error: "Couldn't load the list's products. Please try again." };
  return { ok: true, matches: (data ?? []) as ListMatch[] };
}
