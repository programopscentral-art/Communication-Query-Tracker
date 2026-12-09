import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { updateTaskFull } from "@/app/actions";
import { fmtIST } from "@/lib/format";
import { Reveal } from "@/components/ui/Reveal";
import { MessageField } from "@/components/MessageField";
import { lockReason } from "@/lib/postLock";
import { formatChannels } from "@/lib/channels";
import { formatBatches } from "@/lib/batches";
import { getActiveBatches } from "@/lib/activeBatches";
import { ReadOnlyPostFields } from "@/components/ReadOnlyPostFields";

/** 0066: after creation only the message can be edited (the server action and the database refuse anything else). */
export default async function EditTask({ params }: { params: Promise<{ code: string; id: string }> }) {
  const { code, id } = await params;
  // full admins only — BOAs are redirected; read-only admins go back to the task
  if (!isFullAdmin(await requireAdmin())) redirect(`/u/${code}/task/${id}`);
  const supabase = await createClient();

  const { data: task } = await supabase.from("tasks").select("*, universities(name)").eq("id", id).single();
  if (!task) notFound();

  // PB-02 (0063): locked posts can't be edited (the server action and the database refuse too).
  const locked = lockReason(task.execution_status as string, task.publish_at as string | null);
  if (locked) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <Link href={`/u/${code}/task/${id}`} className="font-ui text-sm text-accent hover:underline">← Back to task</Link>
        <p className="mt-6 card p-6 text-sm text-muted">🔒 {locked}. This post can&apos;t be edited.</p>
      </div>
    );
  }

  const uni = task.universities as { name: string } | null;
  const activeBatches = await getActiveBatches();
  const rows: [string, string | null][] = [
    ["University", uni?.name ?? null],
    ["Team", task.team],
    ["Update Type", task.update_type],
    ["Category", task.category],
    ["Priority", task.priority],
    ["Channels", formatChannels(task.channels as string[] | null, task.channel as string | null)],
    ["Content Type", task.content_type],
    ["Target Audience", task.target_audience],
    ["Batches", formatBatches(task.batches as string[] | null, activeBatches)],
    ["Publish At (IST)", task.publish_at ? fmtIST(task.publish_at as string) : null],
    ["Poster Drive link", task.poster_drive_link],
    ["Special Instructions", task.special_instructions],
  ];

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Reveal>
        <Link href={`/u/${code}/task/${id}`} className="font-ui text-sm text-accent hover:underline">← Back to task</Link>
        <p className="eyebrow mb-2 mt-3">Admin · Edit</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">Edit message</h1>
      </Reveal>

      <Reveal delay={0.06} className="mt-6">
        <form action={updateTaskFull} className="card space-y-5 p-6 sm:p-8">
          <input type="hidden" name="task_id" value={task.id} />
          <input type="hidden" name="code" value={code} />

          <label className="block">
            <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">Message / Content</span>
            <MessageField name="message_content" defaultValue={task.message_content ?? ""} />
          </label>

          <div className="flex items-center gap-3 pt-2">
            <button className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5">
              Save message
            </button>
            <Link href={`/u/${code}/task/${id}`} className="font-ui text-sm text-muted hover:text-ink">Cancel</Link>
          </div>

          <ReadOnlyPostFields rows={rows} />
          <p className="text-xs text-muted">Status, actual-publish, and blocker are updated from the task page — not here.</p>
        </form>
      </Reveal>
    </div>
  );
}
