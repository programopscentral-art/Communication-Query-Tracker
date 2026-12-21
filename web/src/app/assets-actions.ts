"use server";

import { revalidatePath } from "next/cache";
import { requireAppUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTeamsSettings } from "@/lib/teamsSender";
import { inQuietWindow } from "@/lib/teamsCard";
import { postToTeams } from "@/lib/teams";
import { sendAssetCards } from "@/lib/assetSender";
import { loadStudents, userNames } from "@/lib/assetQueries";
import type { StudentIn, StudentRow } from "@/lib/studentCsv";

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
  items: { name: string; category: string; asset_tag: string; serial: string; qty: string; condition: string; remarks: string }[];
  /** 0076. Always sent by this form. */
  no_students: boolean;
  /** Only when the list changed: the new list ([] = remove it on edit), and its file name. Absent = keep. */
  students?: StudentIn[];
  student_file?: string | null;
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
  const list = r.students ? ` ${r.students.toLocaleString("en-IN")} student${r.students === 1 ? "" : "s"} linked.` : "";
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

export async function cancelDispatch(input: { id: string; reason: string }): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown dispatch." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_cancel", { p_id: input.id, p_reason: input.reason });
  if (error) return refusal(error);
  const r = data as CardInfo;
  await logTeamsOff(r, input.id);
  const note = await postNow(r);
  revalidate();
  return { ok: true, id: input.id, message: `Dispatch cancelled.${r.card === "queued" ? ` The receivers get a Teams card${note}.` : r.card === "teams_off" ? " No Teams card: Teams is off for this university." : ""}` };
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

// ── Student lists (0076) ─────────────────────────────────────────────────────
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

/** Upload / replace the list from the dispatch detail (full admins; the database checks). */
export async function replaceStudents(input: { id: string; file: string | null; students: StudentIn[] }): Promise<AssetResult> {
  await requireAppUser();
  if (!UUID.test(input.id)) return { ok: false, error: "Unknown dispatch." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_replace_student_list", { p_id: input.id, p_file: input.file, p_students: input.students });
  if (error) return refusal(error);
  const r = data as { count: number; kept_marked: number; removed: number; replaced: boolean };
  revalidate();
  const n = (x: number, w: string) => `${x.toLocaleString("en-IN")} ${w}${x === 1 ? "" : "s"}`;
  return {
    ok: true, id: input.id,
    message: r.replaced
      ? `Student list replaced: ${n(r.count, "student")}. ${r.kept_marked.toLocaleString("en-IN")} kept their status, ${r.removed.toLocaleString("en-IN")} removed.`
      : `Student list attached: ${n(r.count, "student")}.`,
  };
}

/** Given / Not given / Undo for one or more students (a ticked receiver, once the SE team approved — 0077).
 *  Returns the changed rows so the screen updates without reloading the whole list. */
export async function markStudents(input: {
  id: string; ids: string[]; status: "given" | "not_given" | null; remarks?: string; bulk?: boolean;
}): Promise<{ ok: true; message: string; rows: StudentRow[]; names: Record<string, string> } | { ok: false; error: string }> {
  await requireAppUser();
  if (!UUID.test(input.id) || !input.ids.every((x) => UUID.test(x))) return { ok: false, error: "Unknown student." };
  if (input.status !== null && input.status !== "given" && input.status !== "not_given") return { ok: false, error: "Unknown status." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("asset_mark_students", {
    p_id: input.id, p_ids: input.ids, p_status: input.status, p_remarks: input.remarks ?? null, p_bulk: !!input.bulk,
  });
  if (error) { const r = refusal(error); return r.ok ? { ok: false, error: "Couldn't save. Please try again." } : r; }
  const n = (data as { count: number }).count;
  const rows: StudentRow[] = [];
  for (let i = 0; i < input.ids.length; i += 200) {
    const { data: part } = await supabase.from("asset_students")
      .select("id, student_id, name, batch, status, remarks, marked_by, marked_at").in("id", input.ids.slice(i, i + 200));
    rows.push(...((part ?? []) as StudentRow[]));
  }
  revalidate();
  const what = input.status === "given" ? "Given" : input.status === "not_given" ? "Not given" : "not marked";
  return { ok: true, rows, names: await withNames(rows), message: `${n.toLocaleString("en-IN")} student${n === 1 ? "" : "s"} marked ${what}.` };
}
