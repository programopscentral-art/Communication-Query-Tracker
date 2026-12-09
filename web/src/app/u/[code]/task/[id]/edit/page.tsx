import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { updateTaskFull } from "@/app/actions";
import { utcToIstLocalInput } from "@/lib/format";
import { Reveal } from "@/components/ui/Reveal";
import { DynamicSelect, type Opt } from "@/components/DynamicSelect";
import { MessageField } from "@/components/MessageField";
import { BatchMultiSelect } from "@/components/BatchMultiSelect";
import { lockReason, PUBLISH_TOO_SOON } from "@/lib/postLock";
import { PublishAtInput } from "@/components/PublishAtInput";
import { ChannelMultiSelect } from "@/components/ChannelMultiSelect";
import { postChannels } from "@/lib/channels";

async function refOpts(supabase: Awaited<ReturnType<typeof createClient>>, table: string, keep: string[] = []): Promise<Opt[]> {
  // Hidden batches (Admin → Lists, 0054) are left out — except ones this post already has.
  const { data } = await supabase.from(table).select("*").order("sort_order").order("value");
  return (data ?? [])
    .filter((r) => !(r as { hidden?: boolean }).hidden || keep.includes(r.value as string))
    .map((r) => ({ value: r.value as string, label: r.value as string }));
}

export default async function EditTask({ params, searchParams }: {
  params: Promise<{ code: string; id: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { code, id } = await params;
  const { error: formError } = await searchParams;
  // full admins only — BOAs are redirected; read-only admins go back to the task
  if (!isFullAdmin(await requireAdmin())) redirect(`/u/${code}/task/${id}`);
  const supabase = await createClient();

  // The post first: its current university / batches stay in the pickers even if hidden.
  const { data: current } = await supabase.from("tasks").select("university_id, batches").eq("id", id).maybeSingle();
  const [{ data: task }, team, updateType, category, priority, channel, contentType, audience, { data: unis }, batches] =
    await Promise.all([
      supabase.from("tasks").select("*").eq("id", id).single(),
      refOpts(supabase, "ref_team"),
      refOpts(supabase, "ref_update_type"),
      refOpts(supabase, "ref_category"),
      refOpts(supabase, "ref_priority"),
      refOpts(supabase, "ref_channel"),
      refOpts(supabase, "ref_content_type"),
      refOpts(supabase, "ref_target_audience"),
      supabase.from("universities").select("id, name, hidden").order("name"), // hidden ones filtered below (0054)
      refOpts(supabase, "ref_batch", (current?.batches as string[] | null) ?? []),
    ]);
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

  const uniOpts: Opt[] = (unis ?? [])
    .filter((u) => !u.hidden || u.id === task.university_id)
    .map((u) => ({ value: u.id as string, label: u.name as string }));

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Reveal>
        <Link href={`/u/${code}/task/${id}`} className="font-ui text-sm text-accent hover:underline">← Back to task</Link>
        <p className="eyebrow mb-2 mt-3">Admin · Edit</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">Edit communication</h1>
      </Reveal>

      <Reveal delay={0.06} className="mt-6">
        <form action={updateTaskFull} className="card space-y-5 p-6 sm:p-8">
          <input type="hidden" name="task_id" value={task.id} />
          <input type="hidden" name="code" value={code} />
          {formError === "publish_soon" && (
            <p role="alert" className="rounded-xl border border-danger/40 bg-red-50 px-4 py-2.5 font-ui text-sm text-danger">
              {PUBLISH_TOO_SOON} Nothing was saved.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Team"><DynamicSelect name="team" kind="team" options={team} defaultValue={task.team ?? ""} /></Field>
            <Field label="University"><DynamicSelect name="university_id" kind="university" options={uniOpts} defaultValue={task.university_id} /></Field>
            <Field label="Update Type"><DynamicSelect name="update_type" kind="update_type" options={updateType} defaultValue={task.update_type ?? ""} /></Field>
            <Field label="Category"><DynamicSelect name="category" kind="category" options={category} defaultValue={task.category ?? ""} /></Field>
            <Field label="Priority"><DynamicSelect name="priority" kind="priority" options={priority} defaultValue={task.priority ?? "Normal"} /></Field>
            <div className="sm:col-span-2">
              <Field label="Channels">
                <ChannelMultiSelect options={channel} defaultValue={postChannels(task.channels as string[] | null, task.channel as string | null)} />
              </Field>
            </div>
            <Field label="Content Type"><DynamicSelect name="content_type" kind="content_type" options={contentType} defaultValue={task.content_type ?? ""} /></Field>
            <Field label="Target Audience"><DynamicSelect name="target_audience" kind="target_audience" options={audience} defaultValue={task.target_audience ?? ""} /></Field>
            <div className="sm:col-span-2">
              <Field label="Batches (optional)">
                <BatchMultiSelect options={batches} defaultValue={task.batches as string[] | null} />
              </Field>
            </div>
          </div>

          <Field label="Message / Content"><MessageField name="message_content" defaultValue={task.message_content ?? ""} /></Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Poster Drive link (or NA)">
              <input name="poster_drive_link" defaultValue={task.poster_drive_link ?? ""} className="filter-input w-full" />
            </Field>
            <Field label="Publish At (IST)">
              <PublishAtInput defaultValue={utcToIstLocalInput(task.publish_at)} />
            </Field>
          </div>

          <Field label="Special Instructions">
            <textarea name="special_instructions" rows={2} defaultValue={task.special_instructions ?? ""} className="filter-input w-full" />
          </Field>

          <div className="flex items-center gap-3 pt-2">
            <button className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5">
              Save changes
            </button>
            <Link href={`/u/${code}/task/${id}`} className="font-ui text-sm text-muted hover:text-ink">Cancel</Link>
          </div>
          <p className="text-xs text-muted">
            Status, actual-publish, and blocker are updated from the task page — not here.
          </p>
        </form>
      </Reveal>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">{label}</span>
      {children}
    </label>
  );
}
