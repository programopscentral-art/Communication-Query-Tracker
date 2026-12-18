import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runEventNudges, describeNudges, recordNudgeRun, loadNudgeSettings } from "@/lib/eventNudges";
import { refuseCron } from "@/lib/cronAuth";

// Daily (10:00 IST) reminders for pending event reports. Called by Supabase
// pg_cron (supabase/migrations/0029_schedule_event_nudges.sql) with
// `Authorization: Bearer <CRON_SECRET>`. No user session — uses the service role.
// Since 0074 it also queues the Assets reminders (queue_asset_reminders) as a SEPARATE step
// with its own try/catch: an Assets failure never stops or undoes the event report reminders.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Assets: 1 day after the expected date → reminder to the receivers; 2 days → escalation (+ PM and COS). */
async function runAssets(supabase: ReturnType<typeof createAdminClient>, lookback: number) {
  try {
    const { data, error } = await supabase.rpc("queue_asset_reminders", { p_lookback: lookback });
    if (error) throw new Error(error.message);
    return { ok: true as const, ...(data as { reminders: number; escalations: number; teams_off: number }) };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Assets reminder step failed." };
  }
}

async function handle(req: NextRequest) {
  const refused = refuseCron(req);
  if (refused) return refused;

  const supabase = createAdminClient();
  let events: Record<string, unknown>;
  let status = 200;
  let lookback = 45;
  try {
    const settings = await loadNudgeSettings(supabase);
    lookback = settings.lookback;
    if (!settings.enabled) {
      events = { ok: true, skipped: "Event report reminders are switched off." };
    } else {
      const r = await runEventNudges(supabase);
      const message = describeNudges(r);
      await recordNudgeRun(supabase, "auto", true, message);
      events = { ok: true, ...r, message };
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "Reminder run failed.";
    await recordNudgeRun(supabase, "auto", false, message);
    events = { ok: false, error: message };
    status = 500;
  }

  const assets = await runAssets(supabase, lookback);
  // Event fields stay at the top level, as before; Assets reported alongside.
  return NextResponse.json({ ...events, assets }, { status });
}

export const GET = handle;
export const POST = handle;
