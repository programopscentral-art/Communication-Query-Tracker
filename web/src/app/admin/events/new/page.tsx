import Link from "next/link";
import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Reveal } from "@/components/ui/Reveal";
import { ReadOnlyNotice } from "@/components/ReadOnlyNotice";
import { EventDetailsForm } from "@/components/events/EventForms";
import { loadEventOptions } from "@/lib/eventOptions";
import { loadPickerGroups } from "@/lib/universityGroups";
import { loadGoLiveDate } from "@/lib/goLive";

export default async function NewEvent() {
  const canEdit = isFullAdmin(await requireAdmin());
  const supabase = await createClient();
  const [{ data: unis }, options, { data: batches }, goLive] = await Promise.all([
    supabase.from("universities").select("id, name").eq("hidden", false).order("name"), // Hidden universities (Admin → Lists, 0054) are left out of pickers.
    loadEventOptions(supabase),
    supabase.from("ref_batch").select("value").eq("hidden", false).order("sort_order").order("value"), // shared list (0035); hidden left out (0054)
    loadGoLiveDate(supabase), // start dates before it are refused (0051 would archive the event on arrival)
  ]);
  const batchOptions = (batches ?? []).map((b) => ({ value: b.value as string, label: b.value as string }));
  const uniOpts = (unis ?? []).map((u) => ({ value: u.id as string, label: u.name as string }));
  const groups = canEdit ? await loadPickerGroups(supabase, uniOpts.map((o) => o.value)) : []; // university groups (0069)

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Reveal>
        <Link href="/admin/events" className="font-ui text-sm text-accent hover:underline">← Event reports</Link>
        <p className="eyebrow mb-2 mt-3">Student Engagement</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">New event</h1>
        <p className="mt-2 font-ui text-sm text-muted">
          Add the event details here — no sheet needed. The university&apos;s staff then fill the report from their board.
          If the same event is later added to the sheet, it&apos;s linked to this one (not duplicated).
        </p>
      </Reveal>
      <Reveal delay={0.06} className="mt-6">
        {canEdit ? (
          <EventDetailsForm mode="create" universities={uniOpts} groups={groups} options={options} batchOptions={batchOptions} goLive={goLive} />
        ) : (
          <ReadOnlyNotice what="create events" />
        )}
      </Reveal>
    </div>
  );
}
