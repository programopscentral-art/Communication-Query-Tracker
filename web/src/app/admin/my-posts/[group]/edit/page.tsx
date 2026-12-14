import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { utcToIstLocalInput } from "@/lib/format";
import { Reveal } from "@/components/ui/Reveal";
import type { Opt } from "@/components/DynamicSelect";
import { GroupEditForm } from "@/components/GroupEditForm";
import { GROUP_TEXT_FIELDS, commonValue, messageStart, type GroupFormValues, type GroupTextField } from "@/lib/myPosts";
import { lockReason, LOCKED_SOON } from "@/lib/postLock";

async function refOpts(supabase: Awaited<ReturnType<typeof createClient>>, table: string, keep: string[] = []): Promise<Opt[]> {
  // Hidden values (Admin → Lists, 0054) are left out — except ones these posts already have.
  const { data } = await supabase.from(table).select("*").order("sort_order").order("value");
  return (data ?? [])
    .filter((r) => !(r as { hidden?: boolean }).hidden || keep.includes(r.value as string))
    .map((r) => ({ value: r.value as string, label: r.value as string }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** My posts → Edit all (0062). Full admins only; read-only admins go back to My posts. Since 0073 every field can be
 *  changed except universities and team (shown read-only); only the fields changed are saved. */
export default async function EditPostGroup({ params, searchParams }: { params: Promise<{ group: string }>; searchParams: Promise<{ who?: string }> }) {
  const { group } = await params;
  const { who } = await searchParams;
  if (!isFullAdmin(await requireAdmin())) redirect("/admin/my-posts");
  const back = who === "everyone" ? "/admin/my-posts?who=everyone" : "/admin/my-posts";
  const supabase = await createClient();

  const { data: rows } = UUID.test(group)
    ? await supabase
        .from("tasks")
        .select(`id, execution_status, publish_at, batches, channels, team, ${GROUP_TEXT_FIELDS.join(", ")}, universities(name)`)
        .eq("post_group_id", group)
    : { data: [] };
  const posts = (rows ?? []) as unknown as (Record<GroupTextField, string | null> & {
    id: string; execution_status: string; publish_at: string | null; batches: string[] | null; channels: string[] | null;
    team: string | null; universities: { name: string } | null;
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

  // Prefill from the pending posts: the value most of them have; flag fields where they differ. A field left
  // alone is not saved, so each university keeps its own value.
  const varies: string[] = [];
  const orig = {} as GroupFormValues;
  for (const f of GROUP_TEXT_FIELDS) {
    const c = commonValue(pending.map((p) => p[f] ?? ""));
    orig[f] = f === "priority" ? c.value || "Normal" : (c.value ?? "");
    if (c.varies) varies.push(f);
  }
  const pub = commonValue(pending.map((p) => utcToIstLocalInput(p.publish_at)));
  orig.publish_at = pub.value ?? "";
  if (pub.varies) varies.push("publish_at");
  const bat = commonValue(pending.map((p) => p.batches ?? []), (b) => JSON.stringify([...b].sort()));
  orig.batches = bat.value && bat.value.length ? bat.value : null;
  if (bat.varies) varies.push("batches");
  // PB-05: channels are compared as a set (order doesn't matter)
  const chs = commonValue(pending.map((p) => p.channels ?? []), (b) => JSON.stringify([...b].sort()));
  orig.channels = chs.value && chs.value.length ? chs.value : null;
  if (chs.varies) varies.push("channels");
  const publishIso = pending.find((p) => utcToIstLocalInput(p.publish_at) === orig.publish_at)?.publish_at ?? null;

  const team = commonValue(pending.map((p) => p.team ?? ""));
  const readOnly: [string, string | null, string?][] = [
    ["Universities", pending.map((p) => p.universities?.name ?? "—").sort().join(", ")],
    team.varies ? ["Team", team.value || null, "differs between universities"] : ["Team", team.value || null],
  ];

  const allBatches = [...new Set(pending.flatMap((p) => p.batches ?? []))];
  const [updateType, category, priority, channel, contentType, audience, batches] = await Promise.all([
    refOpts(supabase, "ref_update_type"),
    refOpts(supabase, "ref_category"),
    refOpts(supabase, "ref_priority"),
    refOpts(supabase, "ref_channel"),
    refOpts(supabase, "ref_content_type"),
    refOpts(supabase, "ref_target_audience"),
    refOpts(supabase, "ref_batch", allBatches),
  ]);

  return shell(
    <GroupEditForm
      groupId={group}
      who={who === "everyone" ? "everyone" : ""}
      back={back}
      orig={orig}
      publishIso={publishIso}
      varies={varies}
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
      options={{ updateType, category, priority, channel, contentType, audience, batches }}
    />,
  );
}
