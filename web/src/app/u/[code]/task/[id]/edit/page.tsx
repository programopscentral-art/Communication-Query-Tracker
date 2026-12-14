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
import { ChannelMultiSelect } from "@/components/ChannelMultiSelect";
import { PublishAtInput } from "@/components/PublishAtInput";
import { LinkInput } from "@/components/LinkInput";
import { lockReason, PUBLISH_TOO_SOON, NO_CHANNEL } from "@/lib/postLock";
import { postChannels } from "@/lib/channels";
import { LINK_MESSAGE } from "@/lib/links";
import { ReadOnlyPostFields } from "@/components/ReadOnlyPostFields";

async function refOpts(supabase: Awaited<ReturnType<typeof createClient>>, table: string, keep: string[] = []): Promise<Opt[]> {
  // Hidden values (Admin → Lists, 0054) are left out — except ones this post already has.
  const { data } = await supabase.from(table).select("*").order("sort_order").order("value");
  return (data ?? [])
    .filter((r) => !(r as { hidden?: boolean }).hidden || keep.includes(r.value as string))
    .map((r) => ({ value: r.value as string, label: r.value as string }));
}

const FORM_ERRORS: Record<string, string> = {
  publish_soon: PUBLISH_TOO_SOON,
  no_channel: NO_CHANNEL,
  poster_link: `Poster Drive link: ${LINK_MESSAGE}`,
};

/** 0073: every field can be edited except university and team (shown read-only). Only changed fields are saved. */
export default async function EditTask({ params, searchParams }: {
  params: Promise<{ code: string; id: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { code, id } = await params;
  const { error: formError } = await searchParams;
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
  const [updateType, category, priority, channel, contentType, audience, batches] = await Promise.all([
    refOpts(supabase, "ref_update_type"),
    refOpts(supabase, "ref_category"),
    refOpts(supabase, "ref_priority"),
    refOpts(supabase, "ref_channel"),
    refOpts(supabase, "ref_content_type"),
    refOpts(supabase, "ref_target_audience"),
    refOpts(supabase, "ref_batch", (task.batches as string[] | null) ?? []),
  ]);
  const rows: [string, string | null][] = [
    ["University", uni?.name ?? null],
    ["Team", task.team],
  ];
  const errorText = formError ? FORM_ERRORS[formError] : undefined;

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
          {errorText && (
            <p role="alert" className="rounded-xl border border-danger/40 bg-red-50 px-4 py-2.5 font-ui text-sm text-danger">
              {errorText} Nothing was saved.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Update Type"><DynamicSelect name="update_type" kind="update_type" options={updateType} defaultValue={task.update_type ?? ""} /></Field>
            <Field label="Category"><DynamicSelect name="category" kind="category" options={category} defaultValue={task.category ?? ""} /></Field>
            <Field label="Priority"><DynamicSelect name="priority" kind="priority" options={priority} defaultValue={task.priority ?? "Normal"} /></Field>
            <Field label="Content Type"><DynamicSelect name="content_type" kind="content_type" options={contentType} defaultValue={task.content_type ?? ""} /></Field>
            <Field label="Target Audience"><DynamicSelect name="target_audience" kind="target_audience" options={audience} defaultValue={task.target_audience ?? ""} /></Field>
            <Field label="Publish At (IST)"><PublishAtInput defaultValue={utcToIstLocalInput(task.publish_at)} /></Field>
            <div className="sm:col-span-2">
              <Field label="Channels">
                <ChannelMultiSelect options={channel} defaultValue={postChannels(task.channels as string[] | null, task.channel as string | null)} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Batches (optional)">
                <BatchMultiSelect options={batches} defaultValue={task.batches as string[] | null} />
              </Field>
            </div>
          </div>

          <Field label="Message / Content"><MessageField name="message_content" defaultValue={task.message_content ?? ""} /></Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Poster Drive link (or NA)">
              <LinkInput name="poster_drive_link" defaultValue={task.poster_drive_link} placeholder="https://… or NA" />
            </Field>
            <Field label="Special Instructions">
              <textarea name="special_instructions" rows={2} defaultValue={task.special_instructions ?? ""} className="filter-input w-full" />
            </Field>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5">
              Save changes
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">{label}</span>
      {children}
    </label>
  );
}
