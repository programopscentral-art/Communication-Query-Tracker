"use client";

import Link from "next/link";
import { startTransition, useActionState, type FormEvent } from "react";
import { editPostGroup, type GroupEditState } from "@/app/post-group-actions";
import { DynamicSelect, type Opt } from "@/components/DynamicSelect";
import { MessageField } from "@/components/MessageField";
import { BatchMultiSelect } from "@/components/BatchMultiSelect";
import { ChannelMultiSelect } from "@/components/ChannelMultiSelect";
import { PublishAtInput } from "@/components/PublishAtInput";
import { LinkInput } from "@/components/LinkInput";
import { ReadOnlyPostFields } from "@/components/ReadOnlyPostFields";
import type { GroupFormValues } from "@/lib/myPosts";

type Options = Record<"updateType" | "category" | "priority" | "channel" | "contentType" | "audience" | "batches", Opt[]>;

/** Edit all form (0062; 0073: every field except universities and team). Prefilled from the group's pending posts;
 *  only changed fields are saved, so a field that differs between universities and is left alone stays as it is. */
export function GroupEditForm({
  groupId, who, back, orig, publishIso, varies, readOnly, summary, options,
}: {
  groupId: string;
  who: string;
  back: string;
  orig: GroupFormValues;
  publishIso: string | null;
  varies: string[];
  readOnly: [label: string, value: string | null, note?: string][];
  summary: { message: string; total: number; pending: number; done: number; doneNames: string[]; locked: number; lockedNames: string[] };
  options: Options;
}) {
  const [state, action, pending] = useActionState<GroupEditState, FormData>(editPostGroup, {});
  // React resets an action= form after submit even on error; submit through onSubmit to keep typed values.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => action(fd));
  };
  const v = new Set(varies);

  return (
    <form onSubmit={onSubmit} className="card space-y-5 p-6 sm:p-8">
      <input type="hidden" name="group_id" value={groupId} />
      <input type="hidden" name="who" value={who} />
      <input type="hidden" name="orig" value={JSON.stringify(orig)} />
      <input type="hidden" name="publish_iso" value={publishIso ?? ""} />

      <div className="rounded-xl border border-line bg-canvas p-4 text-sm">
        <p className="font-ui font-semibold text-ink">{summary.message}</p>
        <p className="mt-1 text-muted">
          Changes apply to the <strong className="text-ink">{summary.pending} pending</strong> (more than 30 minutes before publishing) of {summary.total}{" "}
          {summary.total === 1 ? "university" : "universities"}.
          {summary.done > 0 && <> {summary.done} already done won&apos;t change ({summary.doneNames.join(", ")}).</>}
          {summary.locked > 0 && <> {summary.locked} locked (less than 30 minutes to publish) won&apos;t change ({summary.lockedNames.join(", ")}).</>}
        </p>
        <p className="mt-1 text-muted">Only the fields you change are saved; everything else stays as each university has it.</p>
      </div>

      {state.error && (
        <p role="alert" className="rounded-xl border border-danger/40 bg-red-50 px-4 py-2.5 font-ui text-sm text-danger">{state.error}</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Update Type" varies={v.has("update_type")}><DynamicSelect name="update_type" kind="update_type" options={options.updateType} defaultValue={orig.update_type} /></Field>
        <Field label="Category" varies={v.has("category")}><DynamicSelect name="category" kind="category" options={options.category} defaultValue={orig.category} /></Field>
        <Field label="Priority" varies={v.has("priority")}><DynamicSelect name="priority" kind="priority" options={options.priority} defaultValue={orig.priority} /></Field>
        <Field label="Content Type" varies={v.has("content_type")}><DynamicSelect name="content_type" kind="content_type" options={options.contentType} defaultValue={orig.content_type} /></Field>
        <Field label="Target Audience" varies={v.has("target_audience")}><DynamicSelect name="target_audience" kind="target_audience" options={options.audience} defaultValue={orig.target_audience} /></Field>
        <Field label="Publish At (IST)" varies={v.has("publish_at")}>
          <PublishAtInput defaultValue={orig.publish_at} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Channels" varies={v.has("channels")}>
            <ChannelMultiSelect options={options.channel} defaultValue={orig.channels} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Batches (optional)" varies={v.has("batches")}>
            <BatchMultiSelect options={options.batches} defaultValue={orig.batches} />
          </Field>
        </div>
      </div>

      <Field label="Message / Content" varies={v.has("message_content")}>
        <MessageField name="message_content" defaultValue={orig.message_content} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Poster Drive link (or NA)" varies={v.has("poster_drive_link")}>
          <LinkInput name="poster_drive_link" defaultValue={orig.poster_drive_link} placeholder="https://… or NA" />
        </Field>
        <Field label="Special Instructions" varies={v.has("special_instructions")}>
          <textarea name="special_instructions" rows={2} defaultValue={orig.special_instructions} className="filter-input w-full" />
        </Field>
      </div>

      <div className="flex items-center gap-3 pt-2">
        <button
          disabled={pending}
          className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
        >
          {pending ? "Saving…" : `Save for ${summary.pending} pending`}
        </button>
        <Link href={back} className="font-ui text-sm text-muted hover:text-ink">Cancel</Link>
      </div>

      <ReadOnlyPostFields rows={readOnly} />
    </form>
  );
}

function Field({ label, varies, children }: { label: string; varies?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">
        {label}
        {varies && <span className="ml-2 normal-case tracking-normal text-warn">differs between universities — leave it to keep each one&apos;s value</span>}
      </span>
      {children}
    </label>
  );
}
