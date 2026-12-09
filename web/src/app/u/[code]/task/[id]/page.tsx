import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUniversityAccess, isFullAdmin, hasAdminAccess } from "@/lib/auth";
import { ReadOnlyNotice } from "@/components/ReadOnlyNotice";
import { createClient } from "@/lib/supabase/server";
import { fmtIST } from "@/lib/format";
import { StatusBadge, PriorityBadge } from "@/components/Badges";
import { Reveal } from "@/components/ui/Reveal";
import { ViewInSheet } from "@/components/ViewInSheet";
import { DeleteTaskButton } from "@/components/DeleteTaskButton";
import { StatusUpdateForm, ProofGallery, type ProofItem } from "@/components/StatusUpdateForm";
import { PROOF_BUCKET } from "@/lib/proof";
import { formatBatches } from "@/lib/batches";
import { getActiveBatches } from "@/lib/activeBatches";
import { MessageActions } from "@/components/MessageActions";
import { posterFileName } from "@/lib/poster";
import { lockReason } from "@/lib/postLock";
import { postChannels, formatChannels, hasChecklist, firstMissingChannel } from "@/lib/channels";
import { ChannelChecklist, type ChannelTick } from "@/components/ChannelChecklist";

const STATUS_OPTIONS = ["pending", "in_progress", "published", "blocked", "restricted"];
/** University staff pick one final status; once it's no longer pending it's locked (DB-enforced, migration 0034). */
const BOA_STATUS_OPTIONS = ["published", "blocked", "restricted"];

export default async function TaskDetail({ params }: { params: Promise<{ code: string; id: string }> }) {
  const { code, id } = await params;
  const access = await requireUniversityAccess(code);
  const canAdminEdit = isFullAdmin(access); // content Edit / Delete
  const canRespond = access.canEdit; // status update + send-now (admin or this uni's staff)
  const supabase = await createClient();

  const { data: task } = await supabase
    .from("tasks")
    .select("*, universities(name, code)")
    .eq("id", id)
    .single();
  if (!task) notFound();

  const uni = task.universities as { name: string; code: string } | null;
  // The task must be viewed under its own university (edit rights are per-university).
  if (uni && uni.code !== code) redirect(`/u/${uni.code}/task/${id}`);

  // "Created …" (0061): only posts with a known creator (+ New). Admins (full + read-only) also see who;
  // university staff see only when.
  const creatorId = (task.created_source_by as string | null) ?? null;
  // "Edited …" (0063): when the content was last edited — shown to everyone; admins also see who.
  const editedAt = (task.content_edited_at as string | null) ?? null;
  const editorId = (task.content_edited_by as string | null) ?? null;
  const nameOf = new Map<string, string>();
  // PB-05 (0065): multi-channel posts get a checklist; who ticked is shown to admins only.
  const channels = postChannels(task.channels as string[] | null, task.channel as string | null);
  const checklist = hasChecklist(task.channels as string[] | null, task.channel_checklist as boolean | null);
  const { data: tickRows } = checklist
    ? await supabase.from("post_channel_ticks").select("channel, ticked_by, ticked_at").eq("task_id", id)
    : { data: [] };
  const ids = [creatorId, editorId, ...(tickRows ?? []).map((t) => t.ticked_by as string | null)].filter((x): x is string => !!x);
  if (ids.length && hasAdminAccess(access)) {
    const { data: us } = await supabase.from("app_users").select("id, full_name, email").in("id", ids);
    for (const u of us ?? []) nameOf.set(u.id as string, (u.full_name as string | null) || (u.email as string | null) || "Unknown");
  }
  const creatorName = creatorId && hasAdminAccess(access) ? nameOf.get(creatorId) ?? "Unknown" : null;
  const editorName = editedAt && hasAdminAccess(access) ? (editorId && nameOf.get(editorId)) || "Unknown" : null;

  // PB-02 (0063): content Edit only while pending and more than 30 minutes before publishing (Delete any time).
  const contentLock = lockReason(task.execution_status as string, (task.publish_at as string | null) ?? null);

  // Full admins may set any status at any time. University staff choose Published / Blocked /
  // Restricted once; after the status leaves "pending" it's locked for them.
  const isStaff = canRespond && !canAdminEdit;
  const locked = isStaff && task.execution_status !== "pending";
  const statusOptions = !isStaff ? STATUS_OPTIONS : locked ? [task.execution_status as string] : BOA_STATUS_OPTIONS;

  // Proof of publishing (0055): images through short-lived signed links (row + storage rules decide who sees them).
  const { data: proofRows } = await supabase
    .from("post_proofs")
    .select("id, storage_path, uploaded_by, uploaded_at")
    .eq("task_id", id)
    .order("uploaded_at");
  const paths = (proofRows ?? []).map((r) => r.storage_path as string);
  const { data: signed } = paths.length ? await supabase.storage.from(PROOF_BUCKET).createSignedUrls(paths, 600) : { data: [] };
  const urlByPath = new Map((signed ?? []).map((x) => [x.path, x.signedUrl]));
  const ticks: ChannelTick[] = (tickRows ?? []).map((t) => ({
    channel: t.channel as string,
    at: (t.ticked_at as string | null) ?? null,
    by: hasAdminAccess(access) && t.ticked_by ? nameOf.get(t.ticked_by as string) ?? null : null,
  }));
  const missingChannel = firstMissingChannel(task.channels as string[] | null, task.channel_checklist as boolean | null, ticks.map((t) => t.channel));
  const postOpen = task.execution_status === "pending" || task.execution_status === "in_progress";
  const canTick = canRespond && postOpen;
  const tickNote = !canRespond ? null : !postOpen ? "Status is saved, so the channels are locked." : null;

  const proofs: ProofItem[] = (proofRows ?? []).map((r) => ({
    id: r.id as string,
    url: urlByPath.get(r.storage_path as string) ?? null,
    mine: r.uploaded_by === access.id,
    uploadedAt: r.uploaded_at as string,
  }));

  const posterFile = posterFileName(task.poster_drive_link as string | null);
  const activeBatches = await getActiveBatches();

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Reveal>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={`/u/${code}`} className="font-ui text-sm text-accent hover:underline">
            ← {uni?.name ?? "Board"}
          </Link>
          {canAdminEdit && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {contentLock ? (
                <span className="font-ui text-sm text-muted">🔒 {contentLock}</span>
              ) : (
              <Link
                href={`/u/${code}/task/${id}/edit`}
                className="rounded-full border border-line px-4 py-2 font-ui text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
              >
                Edit
              </Link>
              )}
              <DeleteTaskButton taskId={task.id} code={code} />
            </div>
          )}
        </div>

        <div className="mt-4 card p-6 sm:p-8">
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <PriorityBadge priority={task.priority} />
            <StatusBadge status={task.execution_status} />
            {/* Top right on wider screens; its own line under the badges on phones (hidden when empty). */}
            <span className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 empty:hidden sm:ml-auto sm:basis-auto sm:justify-end">
              {(creatorId || editedAt) && (
                <span className="font-ui text-xs text-muted">
                  {creatorId && (
                    <>
                      Created {fmtIST(task.created_at as string)}
                      {creatorName && <> by <span className="text-ink">{creatorName}</span></>}
                    </>
                  )}
                  {creatorId && editedAt && " · "}
                  {editedAt && (
                    <>
                      Edited {fmtIST(editedAt)}
                      {editorName && <> by <span className="text-ink">{editorName}</span></>}
                    </>
                  )}
                </span>
              )}
              <ViewInSheet gid={task.source_gid} row={task.source_row} />
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-y-4 sm:grid-cols-3">
            <Field label="Target Uni" value={uni?.name} />
            <Field label="Team" value={task.team} />
            <Field label="Update Type" value={task.update_type} />
            <Field label="Category" value={task.category} />
            <Field label={channels.length > 1 ? "Channels" : "Channel"} value={formatChannels(task.channels as string[] | null, task.channel as string | null)} />
            <Field label="Content Type" value={task.content_type} />
            <Field label="Target Audience" value={task.target_audience} />
            <Field label="Batches" value={formatBatches(task.batches as string[] | null, activeBatches)} />
            <Field label="Publish At (IST)" value={fmtIST(task.publish_at)} />
            <Field label="Actual Publish" value={fmtIST(task.actual_publish_date)} />
          </dl>

          <div className="mt-6">
            <p className="eyebrow mb-2">Message / Content</p>
            <MessageActions
              message={(task.message_content as string | null) ?? ""}
              poster={(task.poster_drive_link as string | null) ?? null}
            />
            {posterFile && (
              <p className="mb-3 font-ui text-xs text-muted">
                Poster file (not a link): <span className="text-ink">{posterFile}</span>
              </p>
            )}
            <pre className="whitespace-pre-wrap rounded-xl border border-line bg-canvas p-4 font-display text-sm leading-relaxed text-ink">
              {task.message_content || "—"}
            </pre>
          </div>

          {task.special_instructions && (
            <div className="mt-5">
              <p className="eyebrow mb-2">Special Instructions</p>
              <p className="whitespace-pre-wrap text-sm text-ink">{task.special_instructions}</p>
            </div>
          )}
        </div>
      </Reveal>

      {checklist && (
        <Reveal delay={0.04}>
          <ChannelChecklist taskId={task.id} code={code} channels={channels} ticks={ticks} canTick={canTick} lockedNote={tickNote} />
        </Reveal>
      )}

      {!canRespond ? (
        <>
          <ReadOnlyNotice what="update this task" className="mt-6" />
          {proofs.length > 0 && (
            <div className="mt-6 card p-6">
              <ProofGallery proofs={proofs} code={code} taskId={task.id} />
            </div>
          )}
        </>
      ) : (
        <Reveal delay={0.08}>
          <StatusUpdateForm
            taskId={task.id}
            code={code}
            isStaff={isStaff}
            isFullAdmin={canAdminEdit}
            locked={locked}
            postPending={task.execution_status === "pending"}
            statusOptions={statusOptions}
            currentStatus={task.execution_status as string}
            currentIssue={(task.issue_blocker as string | null) ?? ""}
            publishAt={(task.publish_at as string | null) ?? null}
            publishLabel={`${fmtIST(task.publish_at)} IST`}
            proofs={proofs}
            missingChannel={missingChannel}
          />
        </Reveal>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="font-ui text-[10px] uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">{value || "—"}</dd>
    </div>
  );
}
