import Link from "next/link";
import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtIST } from "@/lib/format";
import { Reveal } from "@/components/ui/Reveal";
import { MyPostsList, type MyPostsGroupView } from "@/components/MyPostsList";
import {
  MY_POSTS_TABS, isMyPostsTab, tabWindow, groupPosts, sortGroups, matchesSearch, describeBatches, messageStart,
  type MyPostsTab, type PostRow,
} from "@/lib/myPosts";

const PAGE = 1000; // PostgREST returns at most 1000 rows per request
const SHOW = 100; // groups shown at once; search narrows the rest

type SP = { tab?: string; who?: string; q?: string; edited?: string };

/** "?edited=N-M-K-U[-L]" (set by Edit all, 0062 / 0063) → "Updated N of M; K already done; L locked (…); U already had these values." */
function editedNotice(v: string | undefined): string | null {
  const m = (v ?? "").match(/^(\d+)-(\d+)-(\d+)-(\d+)(?:-(\d+))?$/);
  if (!m) return null;
  const [n, total, done, same, locked] = m.slice(1).map((x) => Number(x ?? 0));
  const parts = [`Updated ${n} of ${total}`];
  if (done) parts.push(`${done} already done`);
  if (locked) parts.push(`${locked} locked (less than 30 minutes to publish)`);
  if (same) parts.push(`${same} already had these values`);
  return `${parts.join("; ")}.`;
}

/** Admin → Posts → My posts (0061). View only: every admin sees the + New posts they created;
 *  full admins can switch to Everyone (all posts with a known creator). Sheet posts have no creator. */
export default async function MyPosts({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requireAdmin();
  const full = isFullAdmin(me);
  const sp = await searchParams;
  const tab: MyPostsTab = isMyPostsTab(sp.tab) ? sp.tab : "upcoming";
  const everyone = full && sp.who === "everyone"; // read-only admins only ever see their own
  const q = (sp.q ?? "").trim().slice(0, 100);
  const supabase = await createClient();

  // All this tab's posts with a creator (mine or everyone's), paged past the 1000-row cap.
  const w = tabWindow(tab);
  const rows: PostRow[] = [];
  let loadError = false;
  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from("tasks")
      .select("id, post_group_id, created_source_by, created_at, publish_at, channel, content_type, batches, execution_status, proof_count, content_edited_at, channels, channels_done, channel_checklist, universities(name, code)")
      .not("created_source_by", "is", null)
      .order("id")
      .range(from, from + PAGE - 1);
    if (!everyone) query = query.eq("created_source_by", me.id);
    if (w.includeNoTime && w.gte) query = query.or(`publish_at.gte.${w.gte},publish_at.is.null`);
    else if (w.gte) query = query.gte("publish_at", w.gte);
    if (w.lt) query = query.lt("publish_at", w.lt);
    const { data, error } = await query;
    if (error) { loadError = true; break; }
    for (const r of data ?? []) {
      rows.push({
        id: r.id as string,
        post_group_id: (r.post_group_id as string | null) ?? null,
        created_source_by: r.created_source_by as string,
        created_at: r.created_at as string,
        publish_at: (r.publish_at as string | null) ?? null,
        channel: (r.channel as string | null) ?? null,
        content_type: (r.content_type as string | null) ?? null,
        batches: (r.batches as string[] | null) ?? null,
        execution_status: r.execution_status as string,
        proof_count: (r.proof_count as number | null) ?? 0,
        content_edited_at: (r.content_edited_at as string | null) ?? null,
        channels: (r.channels as string[] | null) ?? null,
        channels_done: (r.channels_done as number | null) ?? 0,
        channel_checklist: !!r.channel_checklist,
        university: (r.universities as unknown as { name: string; code: string } | null) ?? null,
      });
    }
    if (!data || data.length < PAGE) break;
  }

  // Has this admin ever created a post (any tab)? Decides between the empty state and "nothing in this tab".
  const { count: mineEver } = everyone
    ? { count: null }
    : await supabase.from("tasks").select("id", { count: "exact", head: true }).eq("created_source_by", me.id);

  let groups = sortGroups(groupPosts(rows), tab);

  // One message per group (all copies share it), creator names, and the batch list for "All batches (…)".
  const firstIds = groups.map((g) => g.firstId);
  const messages = new Map<string, string>();
  for (let i = 0; i < firstIds.length; i += 200) {
    const { data } = await supabase.from("tasks").select("id, message_content").in("id", firstIds.slice(i, i + 200));
    for (const r of data ?? []) messages.set(r.id as string, (r.message_content as string | null) ?? "");
  }
  const creatorIds = [...new Set(groups.map((g) => g.creatorId))];
  const names = new Map<string, string>();
  if (creatorIds.length) {
    const { data } = await supabase.from("app_users").select("id, full_name, email").in("id", creatorIds);
    for (const u of data ?? []) names.set(u.id as string, (u.full_name as string | null) || (u.email as string | null) || "Unknown");
  }
  const { data: batchRows } = await supabase.from("ref_batch").select("value, hidden");
  const allBatches = (batchRows ?? []).filter((b) => !b.hidden).map((b) => b.value as string);

  if (q) groups = groups.filter((g) => matchesSearch(g, q, messages.get(g.firstId) ?? "", names.get(g.creatorId) ?? ""));
  const total = groups.length;
  const uniPosts = groups.reduce((n, g) => n + g.posts.length, 0);
  const shown: MyPostsGroupView[] = groups.slice(0, SHOW).map((g) => ({
    key: g.key,
    groupId: g.groupId,
    message: messageStart(messages.get(g.firstId)),
    channel: g.channel,
    contentType: g.contentType,
    batches: describeBatches(g.batches, allBatches),
    publishLabel: g.publishAt ? fmtIST(g.publishAt) : "not set",
    createdLabel: fmtIST(g.createdAt),
    editedLabel: g.editedAt ? fmtIST(g.editedAt) : null,
    creatorName: everyone ? names.get(g.creatorId) ?? "Unknown" : null,
    published: g.published,
    blocked: g.blocked,
    pending: g.pending,
    posts: g.posts.map((p) => ({ id: p.id, status: p.status, proofCount: p.proofCount, publishAt: p.publishAt, channelsTotal: p.channelsTotal, channelsDone: p.channelsDone, uniName: p.university?.name ?? "—", uniCode: p.university?.code ?? null })),
  }));

  const href = (patch: Partial<SP>) => {
    const p = new URLSearchParams();
    const m: SP = { tab, who: everyone ? "everyone" : undefined, q: q || undefined, ...patch };
    if (m.tab && m.tab !== "upcoming") p.set("tab", m.tab);
    if (m.who === "everyone") p.set("who", "everyone");
    if (m.q) p.set("q", m.q);
    const s = p.toString();
    return `/admin/my-posts${s ? `?${s}` : ""}`;
  };

  const neverCreated = !everyone && (mineEver ?? 0) === 0 && !loadError;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <Reveal>
        <p className="eyebrow mb-2">Posts</p>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">
            {everyone ? "Everyone's posts" : "My posts"}
          </h1>
          {!neverCreated && (
            <span className="font-ui text-sm text-muted">
              {total.toLocaleString("en-IN")} {total === 1 ? "post" : "posts"}
              {" · "}{uniPosts.toLocaleString("en-IN")} {uniPosts === 1 ? "university post" : "university posts"}
            </span>
          )}
        </div>
      </Reveal>

      {neverCreated ? (
        <Reveal delay={0.06} className="mt-8">
          <div className="rounded-xl border border-dashed border-line px-4 py-12 text-center">
            <p className="text-sm text-muted">You haven&apos;t scheduled any posts yet</p>
            {full && (
              <Link href="/admin/compose" className="mt-4 inline-block rounded-full bg-accent px-5 py-2 font-ui text-sm font-semibold text-white hover:opacity-90">
                ＋ New post
              </Link>
            )}
          </div>
        </Reveal>
      ) : (
        <>
          <Reveal delay={0.06} className="mt-6 flex flex-wrap items-center gap-3">
            <nav aria-label="Publish time" className="inline-flex rounded-full border border-line bg-surface p-1">
              {MY_POSTS_TABS.map((t) => (
                <Link
                  key={t.key}
                  href={href({ tab: t.key })}
                  aria-current={tab === t.key ? "page" : undefined}
                  className={`rounded-full px-4 py-1.5 font-ui text-sm font-medium transition-colors ${tab === t.key ? "bg-accent text-white" : "text-muted hover:text-ink"}`}
                >
                  {t.label}
                </Link>
              ))}
            </nav>
            {full && (
              <nav aria-label="Whose posts" className="inline-flex rounded-full border border-line bg-surface p-1">
                {([["mine", "Mine"], ["everyone", "Everyone"]] as const).map(([k, label]) => {
                  const active = (k === "everyone") === everyone;
                  return (
                    <Link
                      key={k}
                      href={href({ who: k === "everyone" ? "everyone" : undefined })}
                      aria-current={active ? "page" : undefined}
                      className={`rounded-full px-4 py-1.5 font-ui text-sm font-medium transition-colors ${active ? "bg-ink text-white" : "text-muted hover:text-ink"}`}
                    >
                      {label}
                    </Link>
                  );
                })}
              </nav>
            )}
            <form action="/admin/my-posts" method="get" className="flex min-w-[220px] flex-1 items-center gap-2" role="search">
              {tab !== "upcoming" && <input type="hidden" name="tab" value={tab} />}
              {everyone && <input type="hidden" name="who" value="everyone" />}
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder={everyone ? "Search message, channel, university, creator…" : "Search message, channel, university…"}
                aria-label="Search posts"
                className="filter-input w-full"
              />
              {q && <Link href={href({ q: undefined })} className="shrink-0 font-ui text-sm text-accent hover:underline">Clear</Link>}
            </form>
          </Reveal>

          <Reveal delay={0.1} className="mt-6">
            {full && editedNotice(sp.edited) && (
              <p role="status" className="mb-3 rounded-xl border border-green-200 bg-green-50 px-4 py-2.5 font-ui text-sm text-success">
                <strong>{editedNotice(sp.edited)}</strong>
              </p>
            )}
            {loadError ? (
              <p className="rounded-xl border border-danger/40 bg-danger/5 px-4 py-6 text-center text-sm text-danger">
                Couldn&apos;t load the posts. Reload the page to try again.
              </p>
            ) : shown.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-12 text-center text-sm text-muted">
                {q ? `No posts match “${q}” in ${MY_POSTS_TABS.find((t) => t.key === tab)!.label}.` : `No posts in ${MY_POSTS_TABS.find((t) => t.key === tab)!.label}.`}
              </p>
            ) : (
              <>
                <MyPostsList groups={shown} canManage={full} everyone={everyone} tabLabel={MY_POSTS_TABS.find((t) => t.key === tab)!.label} nowMs={Date.now()} />
                {total > SHOW && (
                  <p className="mt-4 text-center font-ui text-xs text-muted">
                    Showing the first {SHOW} of {total.toLocaleString("en-IN")} posts. Search to find the others.
                  </p>
                )}
              </>
            )}
          </Reveal>
        </>
      )}
    </div>
  );
}
