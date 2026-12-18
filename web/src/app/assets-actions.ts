"use server";

import { revalidatePath } from "next/cache";
import { requireAppUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTeamsSettings } from "@/lib/teamsSender";
import { inQuietWindow } from "@/lib/teamsCard";
import { postToTeams } from "@/lib/teams";
import { sendAssetCards } from "@/lib/assetSender";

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
  const r = data as { id: string; code: string; names: string } & CardInfo;
  await logTeamsOff(r, r.id);
  const note = await postNow(r);
  revalidate();
  const card = r.card === "queued"
    ? ` ${r.names} get${r.names.includes(",") ? "" : "s"} a Teams card${note}.`
    : r.card === "teams_off" ? " No Teams card: Teams is off for this university." : "";
  return { ok: true, id: r.id, message: `${r.code} sent.${card}` };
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
