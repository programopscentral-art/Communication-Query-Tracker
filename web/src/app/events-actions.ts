"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin, requireAppUser, requireUniversityAccess, isFullAdmin, READ_ONLY_MESSAGE } from "@/lib/auth";
import { runEventSync, describeEventSync, recordEventSyncStatus } from "@/lib/eventSync";
import { DETAIL_FIELDS, TRACKING_FIELDS, STAFF_REPORT_FIELDS, REPORT_TOTAL, SUBMIT_REPORT_TOTAL, REPORT_FIELD_COLS, isFilled, missingReportFields } from "@/lib/events";
import { runEventNudges, describeNudges, recordNudgeRun, loadNudgeSettings, eventRecipients } from "@/lib/eventNudges";
import { batchesFromForm, sameBatches } from "@/lib/batches";
import { createAdminClient } from "@/lib/supabase/admin";
import { postToTeams } from "@/lib/teams";
import { loadTeamsSettings } from "@/lib/teamsSender";
import { buildEventReportCard, eventWhen, inQuietWindow, isTaggableEmail, scrub, reportCardFields } from "@/lib/teamsCard";
import { reportNowRefusal } from "@/lib/permissions";
import { isLinkOrNA, sameLink, LINK_MESSAGE } from "@/lib/links";
import { REVIEW_REMARKS_MAX } from "@/lib/events";

// Event Reports actions. All return a message state (useActionState) instead of
// throwing, so problems show inline — never the error page.
export type EventFormState = { tone?: "error" | "success"; message?: string; at?: number };

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const orNull = (v: string) => (v ? v : null);
import { beforeGoLive, goLiveEventMessage, loadGoLiveDate } from "@/lib/goLive";

const err = (message: string): EventFormState => ({ tone: "error", message, at: Date.now() });
const ok = (message: string): EventFormState => ({ tone: "success", message, at: Date.now() });

/** "2026-09-05" → "05/09/2026" (how the team writes dates in the sheet). */
const toSheetDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

function revalidateEvents(code?: string | null) {
  revalidatePath("/admin/events", "layout");
  if (code) revalidatePath(`/u/${code}/events`, "layout");
}

// ── Sync now (full admin) ────────────────────────────────────────────────────
export type EventSyncState = { error?: string; message?: string };
export async function syncEventsNow(_prev: EventSyncState, _fd: FormData): Promise<EventSyncState> {
  if (!isFullAdmin(await requireAdmin())) return { error: READ_ONLY_MESSAGE };
  // Service connection (like the automatic sync): the sync must see archived events
  // (0051 hides them from signed-in reads), or it would think they left the sheet.
  const supabase = createAdminClient();
  try {
    const r = await runEventSync(supabase);
    const message = describeEventSync(r);
    await recordEventSyncStatus(supabase, "manual", true, message);
    revalidateEvents();
    return { message };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Sync failed.";
    await recordEventSyncStatus(supabase, "manual", false, message);
    revalidatePath("/admin/events");
    return { error: message };
  }
}

// ── Create (full admin): one event per selected university ───────────────────
export async function createEvents(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return err(READ_ONLY_MESSAGE);
  const supabase = await createClient();

  const uniIds = [...new Set(fd.getAll("university_ids").map(String).filter(Boolean))];
  const title = s(fd, "title");
  const date = s(fd, "event_date");
  const end = s(fd, "event_end_date");
  const description = s(fd, "description");
  if (!uniIds.length) return err("Pick at least one university.");
  if (!title) return err("Give the event a title.");
  if (!isDate(date)) return err("Pick the event date.");
  if (end && (!isDate(end) || end < date)) return err("The end date must be on or after the start date.");
  // A start date before go-live (0051) would be archived on arrival — hidden from every login, so the redirect
  // below would 404. Same value the archive trigger reads (app_settings.go_live_date).
  const goLive = await loadGoLiveDate(supabase);
  if (beforeGoLive(date, goLive)) return err(goLiveEventMessage(goLive!));
  if (!description) return err("Write the event description.");
  // Hidden universities are left out of the picker; refuse them here too (concealed ones, 0060, aren't readable).
  const { data: pickable } = await supabase.from("universities").select("id").in("id", uniIds).eq("hidden", false);
  if ((pickable ?? []).length !== uniIds.length) return err("Some selected universities are hidden or no longer exist. Reload the page and pick again.");

  const base: Record<string, unknown> = {
    origin: "ui",
    title,
    event_date: date,
    event_end_date: end || null,
    event_date_text: end ? `${toSheetDate(date)} - ${toSheetDate(end)}` : toSheetDate(date),
    period: `${date.slice(0, 7)}-01`,
    description, // same text for every selected university
    batches: batchesFromForm(fd.getAll("batches")), // optional; same batches for every selected university
    created_by: me.id,
    updated_by: me.id,
  };
  for (const f of [...DETAIL_FIELDS, ...TRACKING_FIELDS]) base[f.key] = orNull(s(fd, f.key));

  const { data: unis } = await supabase.from("universities").select("id, name").in("id", uniIds);
  const rows = (unis ?? []).map((u) => ({ ...base, university_id: u.id, university_raw: u.name }));
  const { data, error } = await supabase.from("events").insert(rows).select("id");
  if (error) return err(`Couldn't create the event: ${error.message}`);

  revalidateEvents();
  if (data?.length === 1) redirect(`/admin/events/${data[0].id}?created=1`);
  redirect(`/admin/events?month=${date.slice(0, 7)}&created=${data?.length ?? 0}`);
}

// ── Edit event details (full admin) ──────────────────────────────────────────
export async function updateEventDetails(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return err(READ_ONLY_MESSAGE);
  const supabase = await createClient();
  const id = s(fd, "id");
  const title = s(fd, "title");
  const date = s(fd, "event_date");
  const end = s(fd, "event_end_date");
  const uniId = s(fd, "university_id");
  if (!title) return err("The event needs a title.");
  if (date && !isDate(date)) return err("That event date isn't valid.");
  if (end && (!date || !isDate(end) || end < date)) return err("The end date must be on or after the start date.");

  const { data: cur } = await supabase.from("events").select("event_date, event_end_date, university_id, batches").eq("id", id).single();
  if (!cur) return err("This event no longer exists.");

  const patch: Record<string, unknown> = { title, description: orNull(s(fd, "description")) };
  // The picker is always on this form (none chosen = not set). Only write when the set changed.
  const batches = batchesFromForm(fd.getAll("batches"));
  if (!sameBatches(batches, cur.batches as string[] | null)) patch.batches = batches;
  for (const f of [...DETAIL_FIELDS, ...TRACKING_FIELDS]) patch[f.key] = orNull(s(fd, f.key));
  // Only touch the date / campus if they actually changed (keeps the sheet's wording otherwise).
  if ((date || null) !== cur.event_date || (end || null) !== cur.event_end_date) {
    patch.event_date = date || null;
    patch.event_end_date = end || null;
    patch.event_date_text = date ? (end ? `${toSheetDate(date)} - ${toSheetDate(end)}` : toSheetDate(date)) : null;
    if (date) patch.period = `${date.slice(0, 7)}-01`;
  }
  if (uniId && uniId !== cur.university_id) {
    const { data: u } = await supabase.from("universities").select("name").eq("id", uniId).single();
    patch.university_id = uniId;
    patch.university_raw = u?.name ?? null;
  }
  const { error } = await supabase.from("events").update(patch).eq("id", id);
  if (error) return err(`Couldn't save: ${error.message}`);
  revalidateEvents();
  return ok("Event details saved.");
}

// ── Save the report (the university's staff, or a full admin) ────────────────
export async function saveEventReport(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  await requireAppUser();
  const supabase = await createClient();
  const id = s(fd, "id");
  // Authorize against the event's OWN university (not a URL param).
  const { data: ev } = await supabase.from("events").select("id, report_submit_required, universities(code)").eq("id", id).maybeSingle();
  if (!ev) return err("This event isn't available to you.");
  const code = (ev.universities as unknown as { code: string } | null)?.code;
  if (!code) return err("This event isn't linked to a university yet — ask the Student Engagement team.");
  const access = await requireUniversityAccess(code);
  if (!access.canEdit) return err(READ_ONLY_MESSAGE);

  // PB-09 (0068), NEW events only (report_submit_required, set by the database): university staff must fill every
  // field and submit in one go (no drafts); once submitted it's locked for them. Full admins save freely (no
  // mandatory rule), also after submit. Older events: everyone saves as before. The database enforces all of it.
  const submitFlow = ev.report_submit_required === true;
  if (submitFlow && !isFullAdmin(access)) return submitStaffReport(supabase, id, code, fd);

  // Save (as before). PB-10: link fields are checked only when they change; an unchanged link (even an old sheet value
  // like "Diwali event photos") is left out of the save, so it never blocks the report. The database re-checks (0067).
  const { data: cur } = await supabase
    .from("events")
    .select(`${REPORT_FIELD_COLS}, report_status, title, university_id, universities(name)`)
    .eq("id", id)
    .maybeSingle();
  const curVals = (cur ?? {}) as unknown as Record<string, string | null>;

  const patch: Record<string, unknown> = {};
  const changed: string[] = [];
  // The description is the admin's (read-only here), so it's never part of the staff save.
  for (const f of STAFF_REPORT_FIELDS) {
    const v = s(fd, f.key);
    if (f.kind === "link") {
      if (sameLink(v, curVals[f.key])) continue;
      if (!isLinkOrNA(v)) return err(`${f.label}: ${LINK_MESSAGE}`);
    }
    patch[f.key] = orNull(v);
    if ((orNull(v) ?? "") !== String(curVals[f.key] ?? "").trim()) changed.push(f.label);
  }
  const { data, error } = await supabase.from("events").update(patch).eq("id", id).select("report_filled, report_fields_filled");
  if (error) return err(["PB032", "PB033", "PB034", "PB035"].includes(error.code) ? error.message : `Couldn't save the report: ${error.message}`);
  if (!data?.length) return err("You can't update this event's report.");
  // 0072 (user's decision): a full admin may still edit an APPROVED report — recorded in History (which fields).
  // audit_log is written only by the database and the service connection; the signed-in admin is the actor.
  if (submitFlow && curVals.report_status === "approved" && changed.length) {
    const me = await requireAppUser();
    await createAdminClient().from("audit_log").insert({
      actor_id: me.id,
      entity: "event",
      entity_id: id,
      action: "report_admin_edit",
      changes: {
        event_report: {
          change: "admin_edited_approved",
          title: curVals.title ?? undefined,
          university: (cur as unknown as { universities: { name: string } | null } | null)?.universities?.name,
          university_id: curVals.university_id ?? undefined,
          fields: changed,
        },
      },
    });
  }
  revalidateEvents(code);
  if (submitFlow) return ok(`Report saved (${data[0].report_fields_filled as number} of ${SUBMIT_REPORT_TOTAL} fields filled).`);
  const filled = data[0].report_filled as number;
  return ok(filled >= REPORT_TOTAL ? "Report saved — complete ✓" : `Report saved (${filled}/${REPORT_TOTAL} key fields filled).`);
}

/** Staff Submit (PB-09): every field filled ("NA" / "N/A" counts), every link valid, then submitted + locked until
 *  an approver decides (0072). A sent-back report is open again; submitting it = Resubmit. */
async function submitStaffReport(supabase: Awaited<ReturnType<typeof createClient>>, id: string, code: string, fd: FormData): Promise<EventFormState> {
  const { data: cur } = await supabase.from("events").select("report_status").eq("id", id).maybeSingle();
  if (!cur) return err("This event isn't available to you.");
  if (cur.report_status === "submitted") {
    return err("This report has been submitted and is locked while it awaits approval. Contact the Student Engagement team to change it.");
  }
  if (cur.report_status === "approved") {
    return err("This report has been approved and is locked. Contact the Student Engagement team to change it.");
  }
  const resubmit = cur.report_status === "sent_back";
  const patch: Record<string, unknown> = { report_status: "submitted" };
  const missing: string[] = [];
  for (const f of STAFF_REPORT_FIELDS) {
    const v = s(fd, f.key);
    if (!isFilled(v)) { missing.push(f.label); continue; }
    if (f.kind === "link" && !isLinkOrNA(v)) return err(`${f.label}: ${LINK_MESSAGE}`);
    patch[f.key] = v;
  }
  if (missing.length) return err(`Fill every field to submit the report. Missing: ${missing.join(", ")}`);

  const { data, error } = await supabase.from("events").update(patch).eq("id", id).select("id");
  if (error) {
    if (["PB032", "PB033", "PB034", "PB035"].includes(error.code)) return err(error.message);
    return err(`Couldn't submit the report: ${error.message}`);
  }
  if (!data?.length) return err("You can't update this event's report.");
  revalidateEvents(code);
  revalidatePath(`/u/${code}`); // the board's "sent back" banner
  return ok(
    resubmit
      ? "✓ Report resubmitted. The SE team will review it."
      : "Report submitted ✓ It's now awaiting approval and locked — contact the Student Engagement team if something needs changing.",
  );
}

// ── Approve / Send back a submitted report (full admins; 0072) ───────────────
/** Calls review_event_report(): the database checks the approver (is_admin), the status (awaiting approval), the
 *  remarks, writes History and queues the send-back Teams card (one per person, sent by the Teams sender; during
 *  quiet hours it waits until they end). */
export async function reviewEventReport(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  const me = await requireAppUser();
  if (!isFullAdmin(me)) return err("Only full admins can approve or send back reports.");
  const id = s(fd, "event_id");
  const decision = s(fd, "decision");
  const remarks = s(fd, "remarks");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return err("Unknown event.");
  if (decision !== "approve" && decision !== "send_back") return err("Choose Approve or Send back.");
  if (decision === "send_back" && !remarks) return err("Write remarks so the staff know what to fix.");
  if (remarks.length > REVIEW_REMARKS_MAX) return err(`Keep the remarks under ${REVIEW_REMARKS_MAX} characters (now ${remarks.length}).`);

  const supabase = await createClient();
  const { data: ev } = await supabase.from("events").select("id, universities(name, code)").eq("id", id).maybeSingle();
  if (!ev) return err("Event not found.");
  const uni = ev.universities as unknown as { name: string; code: string } | null;

  const { data, error } = await supabase.rpc("review_event_report", { p_event: id, p_decision: decision, p_remarks: remarks || null });
  if (error) {
    if (["42501", "PB033", "PB035", "P0002", "22023"].includes(error.code)) return err(error.message);
    return err(`Couldn't save the decision: ${error.message}`);
  }
  revalidateEvents(uni?.code);
  revalidatePath(`/admin/events/${id}`);
  if (uni?.code) {
    revalidatePath(`/u/${uni.code}`);
    revalidatePath(`/u/${uni.code}/events/${id}`);
  }
  if (decision === "approve") return ok("Report approved ✓ It's locked for the university's staff.");

  const r = (data ?? {}) as { card?: string; recipients?: number };
  const where = uni?.name ?? "this university";
  if (r.card === "teams_off") {
    return ok(`Sent back ✓ The staff can edit and resubmit. No Teams card: Teams is off for ${where} — the remarks are on the event page.`);
  }
  if (r.card === "no_recipients") {
    return ok(`Sent back ✓ The staff can edit and resubmit. No Teams card: nobody at ${where} has “receive reminders” on — the remarks are on the event page.`);
  }
  const n = r.recipients ?? 0;
  const t = await loadTeamsSettings(createAdminClient());
  const quiet = inQuietWindow(t.quietStart, t.quietEnd);
  return ok(
    `Sent back ✓ The staff can edit and resubmit. Teams card to ${n} ${n === 1 ? "person" : "people"} at ${where}` +
      (quiet ? ` — it's quiet hours, so it goes out at ${t.quietEnd} IST.` : " — it goes out within a minute."),
  );
}

// ── Delete (full admin) ──────────────────────────────────────────────────────
export async function deleteEvent(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  if (!isFullAdmin(await requireAdmin())) return err(READ_ONLY_MESSAGE);
  const supabase = await createClient();
  const { error } = await supabase.from("events").delete().eq("id", s(fd, "id"));
  if (error) return err(`Couldn't delete: ${error.message}`);
  revalidateEvents();
  redirect("/admin/events?deleted=1");
}

// ── Report reminders: settings + run now (full admin) ────────────────────────
export async function saveNudgeSettings(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  if (!isFullAdmin(await requireAdmin())) return err(READ_ONLY_MESSAGE);
  const num = (k: string) => Number.parseInt(s(fd, k), 10);
  const after = num("after"), escalate = num("escalate"), lookback = num("lookback");
  if (![after, escalate, lookback].every(Number.isFinite)) return err("Enter whole numbers of days.");
  if (after < 0 || after > 60) return err("“Remind after” must be between 0 and 60 days.");
  if (escalate <= after || escalate > 120) return err("“Escalate after” must be more than “remind after” (and at most 120 days).");
  if (lookback < 7 || lookback > 365) return err("“Only chase events from the last” must be between 7 and 365 days.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("app_settings")
    .update({
      event_nudge_enabled: fd.get("enabled") === "on",
      event_nudge_after_days: after,
      event_escalate_after_days: escalate,
      event_nudge_lookback_days: lookback,
    })
    .eq("id", 1);
  if (error) return err(`Couldn't save: ${error.message}`);
  revalidateEvents();
  return ok("Reminder settings saved.");
}

export async function runNudgesNow(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  if (!isFullAdmin(await requireAdmin())) return err(READ_ONLY_MESSAGE);
  const dryRun = s(fd, "mode") !== "run";
  const supabase = await createClient();
  try {
    const settings = await loadNudgeSettings(supabase);
    if (!dryRun && !settings.enabled) return err("Reminders are switched off — turn them on in the settings first.");
    const r = await runEventNudges(supabase, { dryRun });
    const message = describeNudges(r);
    if (!dryRun) await recordNudgeRun(supabase, "manual", true, message);
    revalidateEvents();
    return ok(message);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Reminder run failed.";
    if (!dryRun) await recordNudgeRun(supabase, "manual", false, message);
    return err(message);
  }
}

// ── Send now: one event's report reminder as a Teams card (full admin) ───────
// Same recipients and card as the daily reminders; posted immediately (not via the
// queue, so it never uses up the event's due / overdue reminder) and logged on
// Admin → Teams. Respects the master switch, the university's toggle and quiet hours.
export async function sendEventReportNow(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  // Full admins only. requireAppUser (not requireAdmin) so staff get a clear refusal,
  // not a redirect; the database's is_admin() must agree too.
  const me = await requireAppUser();
  const supabase = await createClient();
  const { data: dbIsAdmin } = await supabase.rpc("is_admin");
  const refused = reportNowRefusal(me, dbIsAdmin === true);
  if (refused) return err(refused);
  const id = s(fd, "event_id");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return err("Unknown event.");
  const { data: ev } = await supabase
    .from("events")
    .select(`id, title, event_date, event_end_date, event_date_text, report_filled, report_submit_required, report_fields_filled, report_done, ${REPORT_FIELD_COLS}, university_id, universities(id, name, code)`)
    .eq("id", id)
    .maybeSingle();
  const e = ev as unknown as {
    id: string; title: string | null; event_date: string | null; event_end_date: string | null; event_date_text: string | null;
    report_filled: number; report_submit_required: boolean; report_fields_filled: number; report_done: boolean; university_id: string | null; universities: { id: string; name: string; code: string } | null;
  } & Record<string, unknown> | null;
  if (!e) return err("Event not found.");
  const uni = e.universities;
  if (!uni) return err("This event isn't linked to a university, so there's no channel to post to.");
  if (e.report_done) {
    return err(e.report_submit_required ? "This event's report is already submitted — no reminder needed." : "This event's report is already complete — no reminder needed.");
  }

  const admin = createAdminClient();
  const t = await loadTeamsSettings(admin);
  if (!t.enabled) return err("Teams reminders are switched off (Admin → Teams → Settings).");
  if (inQuietWindow(t.quietStart, t.quietEnd)) return err(`It's quiet hours (${t.quietStart}–${t.quietEnd} IST) — nothing is posted to Teams until ${t.quietEnd}.`);
  const { data: channel } = await admin.from("university_teams").select("enabled").eq("university_id", uni.id).maybeSingle();
  if (!channel?.enabled) return err(`Teams reminders are switched off for ${uni.name} (Admin → Teams → Universities).`);
  const { data: url, error: ue } = await admin.rpc("get_teams_webhook", { p_university_id: uni.id });
  if (ue) return err("Couldn't read the webhook from the vault.");
  if (!url) return err(`No Teams webhook saved for ${uni.name}.`);

  const people = (await eventRecipients(supabase, [uni.id])).get(uni.id) ?? [];
  if (!people.length) return err(`Nobody to remind at ${uni.name} — no active staff with “receive reminders” on (Student Engagement or all teams).`);
  const tagged = people.filter((p) => isTaggableEmail(p.email));
  const notTagged = people.filter((p) => !isTaggableEmail(p.email)).map((p) => p.name);

  const res = await postToTeams(
    url as string,
    buildEventReportCard({
      stage: "manual", university: uni.name, universityCode: uni.code, eventId: e.id, title: e.title, when: eventWhen(e),
      ...reportCardFields(e),
      tagged: tagged.map((p) => ({ name: p.name, email: p.email! })), notTagged,
    }),
  );
  const message = scrub(res.message, 300);
  await admin.from("teams_cards").insert({
    kind: "event", university_id: uni.id, event_id: e.id, event_stage: "manual", ok: res.ok, http_status: res.status,
    mentioned: tagged.length, not_tagged: notTagged.length, error: res.ok ? null : message, sent_by: me.email,
  });
  if (res.ok) await admin.from("university_teams").update({ last_error: null, last_error_at: null }).eq("university_id", uni.id);
  else if (res.kind === "broken") await admin.from("university_teams").update({ last_error: message, last_error_at: new Date().toISOString() }).eq("university_id", uni.id);
  revalidatePath("/admin/teams");
  revalidatePath(`/admin/events/${e.id}`);

  if (!res.ok) return err(`Teams didn't accept the card: ${message}`);
  const names = tagged.map((p) => p.name).join(", ");
  return ok(
    `Report reminder posted to ${uni.name} ✓ — ${tagged.length ? `tagged ${names}` : "nobody could be tagged"}` +
      `${notTagged.length ? ` · not tagged (no work email): ${notTagged.join(", ")}` : ""}.`,
  );
}

// ── Bulk "Loaded to Zoho" (full admin) ───────────────────────────────────────
const ZOHO_VALUES = new Set(["Yes", "No", "NA"]);
export async function bulkSetZoho(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  if (!isFullAdmin(await requireAdmin())) return err(READ_ONLY_MESSAGE);
  const ids = [...new Set(fd.getAll("ids").map(String).filter(Boolean))];
  const value = s(fd, "zoho_value");
  if (!ids.length) return err("Tick at least one event first.");
  if (!ZOHO_VALUES.has(value) && value !== "clear") return err("Choose Yes, No, NA or Clear.");
  const supabase = await createClient();
  let n = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("events")
      .update({ zoho_status: value === "clear" ? null : value })
      .in("id", ids.slice(i, i + 200))
      .select("id");
    if (error) return err(`Couldn't update: ${error.message}`);
    n += data?.length ?? 0;
  }
  revalidateEvents();
  return ok(value === "clear" ? `Cleared Zoho status on ${n} event${n === 1 ? "" : "s"}.` : `Marked ${n} event${n === 1 ? "" : "s"} “Loaded to Zoho: ${value}”.`);
}

// ── Map a campus name from the sheet to a university (full admin) ────────────
export async function mapCampusName(_prev: EventFormState, fd: FormData): Promise<EventFormState> {
  if (!isFullAdmin(await requireAdmin())) return err(READ_ONLY_MESSAGE);
  const supabase = await createClient();
  const raw = s(fd, "raw");
  const uniId = s(fd, "university_id");
  if (!raw || !uniId) return err("Pick a university.");
  const k = raw.toLowerCase().replace(/[^a-z0-9]+/g, "");

  // Move the alias: remove it from any other university, add it to the chosen one.
  const { data: unis, error: ue } = await supabase.from("universities").select("id, aliases");
  if (ue) return err(ue.message);
  for (const u of unis ?? []) {
    const aliases = (u.aliases ?? []) as string[];
    const has = aliases.some((a) => a.toLowerCase().replace(/[^a-z0-9]+/g, "") === k);
    if (u.id === uniId && !has) {
      const { error } = await supabase.from("universities").update({ aliases: [...aliases, raw] }).eq("id", u.id);
      if (error) return err(error.message);
    } else if (u.id !== uniId && has) {
      const kept = aliases.filter((a) => a.toLowerCase().replace(/[^a-z0-9]+/g, "") !== k);
      const { error } = await supabase.from("universities").update({ aliases: kept }).eq("id", u.id);
      if (error) return err(error.message);
    }
  }
  // Re-link existing events written with this campus name (any spelling that
  // normalizes to the same key). The view keeps this small — no 1000-row cap.
  const { data: names, error: ne } = await supabase.from("v_event_campus_names").select("university_raw");
  if (ne) return err(ne.message);
  const raws = [...new Set((names ?? []).map((n) => n.university_raw as string))]
    .filter((r) => r.toLowerCase().replace(/[^a-z0-9]+/g, "") === k);
  const { data: moved, error } = raws.length
    ? await supabase.from("events").update({ university_id: uniId }).in("university_raw", raws).select("id")
    : { data: [], error: null };
  if (error) return err(error.message);
  revalidateEvents();
  const n = moved?.length ?? 0;
  return ok(`"${raw}" now maps to the chosen university (${n} event${n === 1 ? "" : "s"} updated).`);
}
