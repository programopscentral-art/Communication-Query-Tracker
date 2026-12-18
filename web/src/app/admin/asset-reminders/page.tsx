import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadAssetTiming, userNames } from "@/lib/assetQueries";
import { loadTeamsSettings } from "@/lib/teamsSender";
import { ReadOnlyNotice } from "@/components/ReadOnlyNotice";
import { TimingForm } from "@/components/assets/TimingForm";

// Settings → Assets reminders (0075): when the Assets Teams reminder and the PM / COS escalation go out.
// Full admins change it (save_asset_settings); read-only admins see it disabled.
export const dynamic = "force-dynamic";

export default async function AssetRemindersPage() {
  const me = await requireAdmin();
  const [timing, teams] = await Promise.all([loadAssetTiming(), loadTeamsSettings(createAdminClient())]);
  const names = await userNames([timing.updatedBy]);
  const canEdit = isFullAdmin(me);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="eyebrow mb-2">Settings</p>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">Assets reminders</h1>
      <p className="mt-2 font-ui text-sm text-muted">
        When a dispatch isn&apos;t confirmed, PingBoard posts a Teams reminder to its receivers, then escalates to the
        university&apos;s PM and COS. Days count from the expected date (after a send back, from the send-back date).
        A change applies to every open dispatch from the next hourly run; a step already sent is never sent again.
      </p>
      {!canEdit && <ReadOnlyNotice what="change these settings" className="mt-6" />}
      <TimingForm
        initial={{ remindHour: timing.remindHour, remindDays: timing.remindDays, escalateDays: timing.escalateDays }}
        quietStart={teams.quietStart}
        quietEnd={teams.quietEnd}
        canEdit={canEdit}
        updatedByName={timing.updatedBy ? names.get(timing.updatedBy) ?? null : null}
        updatedAt={timing.updatedAt}
      />
    </div>
  );
}
