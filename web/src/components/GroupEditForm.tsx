"use client";

import Link from "next/link";
import { startTransition, useActionState, type FormEvent } from "react";
import { editPostGroup, type GroupEditState } from "@/app/post-group-actions";
import { MessageField } from "@/components/MessageField";
import { ReadOnlyPostFields } from "@/components/ReadOnlyPostFields";
import type { GroupFormValues } from "@/lib/myPosts";

/** Edit all form (0062). Since 0066 only the message can be changed; the other fields are shown read-only. */
export function GroupEditForm({
  groupId, who, back, orig, publishIso, messageVaries, readOnly, summary,
}: {
  groupId: string;
  who: string;
  back: string;
  orig: GroupFormValues;
  publishIso: string | null;
  messageVaries: boolean;
  readOnly: [label: string, value: string | null, note?: string][];
  summary: { message: string; total: number; pending: number; done: number; doneNames: string[]; locked: number; lockedNames: string[] };
}) {
  const [state, action, pending] = useActionState<GroupEditState, FormData>(editPostGroup, {});
  // React resets an action= form after submit even on error; submit through onSubmit to keep typed values.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => action(fd));
  };

  return (
    <form onSubmit={onSubmit} className="card space-y-5 p-6 sm:p-8">
      <input type="hidden" name="group_id" value={groupId} />
      <input type="hidden" name="who" value={who} />
      <input type="hidden" name="orig" value={JSON.stringify(orig)} />
      <input type="hidden" name="publish_iso" value={publishIso ?? ""} />

      <div className="rounded-xl border border-line bg-canvas p-4 text-sm">
        <p className="font-ui font-semibold text-ink">{summary.message}</p>
        <p className="mt-1 text-muted">
          The new message applies to the <strong className="text-ink">{summary.pending} pending</strong> (more than 30 minutes before publishing) of {summary.total}{" "}
          {summary.total === 1 ? "university" : "universities"}.
          {summary.done > 0 && <> {summary.done} already done won&apos;t change ({summary.doneNames.join(", ")}).</>}
          {summary.locked > 0 && <> {summary.locked} locked (less than 30 minutes to publish) won&apos;t change ({summary.lockedNames.join(", ")}).</>}
        </p>
      </div>

      {state.error && (
        <p role="alert" className="rounded-xl border border-danger/40 bg-red-50 px-4 py-2.5 font-ui text-sm text-danger">{state.error}</p>
      )}

      <label className="block">
        <span className="mb-1 block font-ui text-[10px] uppercase tracking-wider text-muted">
          Message / Content
          {messageVaries && <span className="ml-2 normal-case tracking-normal text-warn">differs between universities — saving replaces it for every pending one</span>}
        </span>
        <MessageField name="message_content" defaultValue={orig.message_content} />
      </label>

      <div className="flex items-center gap-3 pt-2">
        <button
          disabled={pending}
          className="rounded-full bg-accent px-6 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
        >
          {pending ? "Saving…" : `Save message for ${summary.pending} pending`}
        </button>
        <Link href={back} className="font-ui text-sm text-muted hover:text-ink">Cancel</Link>
      </div>

      <ReadOnlyPostFields rows={readOnly} />
    </form>
  );
}
