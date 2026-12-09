import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtIST } from "@/lib/format";
import { Reveal } from "@/components/ui/Reveal";
import { GroupEditForm } from "@/components/GroupEditForm";
import { GROUP_READONLY_FIELDS, commonValue, messageStart, type GroupReadonlyField } from "@/lib/myPosts";
import { lockReason, LOCKED_SOON } from "@/lib/postLock";
import { formatChannels } from "@/lib/channels";
import { formatBatches } from "@/lib/batches";
import { getActiveBatches } from "@/lib/activeBatches";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** My posts → Edit all (0062). Full admins only; read-only admins go back to My posts. Since 0066 only the
 *  message can be changed; the other fields are shown read-only. */
export default async function EditPostGroup({ params, searchParams }: { params: Promise<{ group: string }>; searchParams: Promise<{ who?: string }> }) {
  const { group } = await params;
  const { who } = await searchParams;
  if (!isFullAdmin(await requireAdmin())) redirect("/admin/my-posts");
  const back = who === "everyone" ? "/admin/my-posts?who=everyone" : "/admin/my-posts";
  const supabase = await createClient();

  const { data: rows } = UUID.test(group)
    ? await supabase
        .from("tasks")
        .select(`id, execution_status, publish_at, batches, channel, channels, message_content, ${GROUP_READONLY_FIELDS.join(", ")}, universities(name)`)
        .eq("post_group_id", group)
    : { data: [] };
  const posts = (rows ?? []) as unknown as (Record<GroupReadonlyField, string | null> & {
    id: string; execution_status: string; publish_at: string | null; batches: string[] | null; channel: string | null; channels: string[] | null;
    message_content: string | null; universities: { name: string } | null;
  })[];
  // PB-02 (0063): only pending posts more than 30 minutes before publishing can be edited.
  const now = Date.now();
  const editable = posts.filter((p) => !lockReason(p.execution_status, p.publish_at, now));
  const lockedSoon = posts.filter((p) => p.execution_status === "pending" && lockReason(p.execution_status, p.publish_at, now));
  const pending = editable;
  const done = posts.filter((p) => p.execution_status !== "pending").length;

  const shell = (body: React.ReactNode) => (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Reveal>
        <Link href={back} className="font-ui text-sm text-accent hover:underline">← My posts</Link>
        <p className="eyebrow mb-2 mt-3">My posts · Edit all</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">Edit all universities</h1>
      </Reveal>
      <Reveal delay={0.06} className="mt-6">{body}</Reveal>
    </div>
  );

  if (posts.length === 0) {
    return shell(<p className="card p-6 text-sm text-muted">This post no longer exists (it was deleted or archived).</p>);
  }
  if (pending.length === 0) {
    return shell(
      <p className="card p-6 text-sm text-muted">
        {lockedSoon.length > 0
          ? <>🔒 {LOCKED_SOON}. Nothing can be edited: {lockedSoon.length} pending {lockedSoon.length === 1 ? "post is" : "posts are"} within 30 minutes of publishing{done > 0 ? `, ${done} already done` : ""}.</>
          : <>All {posts.length} {posts.length === 1 ? "post is" : "posts are"} already done (published, blocked, restricted or in progress), so there is nothing left to edit.</>}
      </p>,
    );
  }

  // Prefill the message from the pending posts (the one most of them have); the rest is shown read-only.
  const msg = commonValue(pending.map((p) => p.message_content ?? ""));
  const activeBatches = await getActiveBatches();
  const orig = { message_content: msg.value ?? "" };
  const show = (vals: string[]): [string | null, string | undefined] => {
    const c = commonValue(vals);
    return [c.value || null, c.varies ? "differs between universities" : undefined];
  };
  const row = (label: string, vals: string[]): [string, string | null, string?] => {
    const [v, note] = show(vals);
    return note ? [label, v, note] : [label, v];
  };
  const readOnly: [string, string | null, string?][] = [
    ["Universities", pending.map((p) => p.universities?.name ?? "—").sort().join(", ")],
    row("Team", pending.map((p) => p.team ?? "")),
    row("Update Type", pending.map((p) => p.update_type ?? "")),
    row("Category", pending.map((p) => p.category ?? "")),
    row("Priority", pending.map((p) => p.priority ?? "")),
    row("Channels", pending.map((p) => formatChannels(p.channels, p.channel))),
    row("Content Type", pending.map((p) => p.content_type ?? "")),
    row("Target Audience", pending.map((p) => p.target_audience ?? "")),
    row("Batches", pending.map((p) => formatBatches(p.batches, activeBatches))),
    row("Publish At (IST)", pending.map((p) => (p.publish_at ? fmtIST(p.publish_at) : ""))),
    row("Poster Drive link", pending.map((p) => p.poster_drive_link ?? "")),
    row("Special Instructions", pending.map((p) => p.special_instructions ?? "")),
  ];
  const publishIso = pending[0]?.publish_at ?? null;

  return shell(
    <GroupEditForm
      groupId={group}
      who={who === "everyone" ? "everyone" : ""}
      back={back}
      orig={orig}
      publishIso={publishIso}
      messageVaries={msg.varies}
      readOnly={readOnly}
      summary={{
        message: messageStart(orig.message_content, 120),
        total: posts.length,
        pending: pending.length,
        done,
        doneNames: posts.filter((p) => p.execution_status !== "pending").map((p) => p.universities?.name ?? "—").sort(),
        locked: lockedSoon.length,
        lockedNames: lockedSoon.map((p) => p.universities?.name ?? "—").sort(),
      }}
    />,
  );
}
