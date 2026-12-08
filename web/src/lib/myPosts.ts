// "My posts" (Admin → Posts → My posts, 0061): posts created by + New, one row per group
// (all universities' copies of one submission). Pure helpers — no database access here.

const IST_OFFSET_MIN = 330;
const DAY = 86_400_000;

export type MyPostsTab = "upcoming" | "today" | "past";
export const MY_POSTS_TABS: { key: MyPostsTab; label: string }[] = [
  { key: "upcoming", label: "Upcoming" },
  { key: "today", label: "Today" },
  { key: "past", label: "Past" },
];
export function isMyPostsTab(v: string | undefined): v is MyPostsTab {
  return v === "upcoming" || v === "today" || v === "past";
}

/** Same day boundaries as the Schedule page (IST): Today = today's date, Upcoming = tomorrow onwards
 *  (+ posts without a publish time), Past = before today. */
export function tabWindow(tab: MyPostsTab, nowMs = Date.now()): { gte: string | null; lt: string | null; includeNoTime: boolean } {
  const ist = new Date(nowMs + IST_OFFSET_MIN * 60000);
  const start = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MIN * 60000;
  const iso = (ms: number) => new Date(ms).toISOString();
  if (tab === "today") return { gte: iso(start), lt: iso(start + DAY), includeNoTime: false };
  if (tab === "upcoming") return { gte: iso(start + DAY), lt: null, includeNoTime: true };
  return { gte: null, lt: iso(start), includeNoTime: false };
}

export type PostRow = {
  id: string;
  post_group_id: string | null;
  created_source_by: string;
  created_at: string;
  publish_at: string | null;
  channel: string | null;
  content_type: string | null;
  batches: string[] | null;
  execution_status: string;
  university: { name: string; code: string } | null;
};

export type PostGroup = {
  key: string;
  firstId: string; // a post of the group (its message is fetched separately)
  creatorId: string;
  createdAt: string;
  publishAt: string | null;
  channel: string | null;
  contentType: string | null;
  batches: string[] | null;
  posts: { id: string; status: string; university: { name: string; code: string } | null }[];
  published: number;
  blocked: number; // blocked + restricted
  pending: number; // pending + in progress
};

/** Group key: the stored group id; for a + New post without one (saved before 0061's code was live)
 *  the creator + exact created time — one + New saves all its universities in one statement, so they
 *  share created_at (the same rule 0061 used for the backfill). */
export function groupKey(r: Pick<PostRow, "post_group_id" | "created_source_by" | "created_at">): string {
  return r.post_group_id ?? `${r.created_source_by}|${r.created_at}`;
}

export function statusBucket(status: string): "published" | "blocked" | "pending" {
  if (status === "published") return "published";
  if (status === "blocked" || status === "restricted") return "blocked";
  return "pending"; // pending, in_progress
}

export function groupPosts(rows: PostRow[]): PostGroup[] {
  const m = new Map<string, PostGroup>();
  for (const r of rows) {
    const key = groupKey(r);
    let g = m.get(key);
    if (!g) {
      g = {
        key, firstId: r.id, creatorId: r.created_source_by, createdAt: r.created_at, publishAt: r.publish_at,
        channel: r.channel, contentType: r.content_type, batches: r.batches,
        posts: [], published: 0, blocked: 0, pending: 0,
      };
      m.set(key, g);
    }
    g.posts.push({ id: r.id, status: r.execution_status, university: r.university });
    g[statusBucket(r.execution_status)]++;
  }
  for (const g of m.values()) g.posts.sort((a, b) => (a.university?.name ?? "").localeCompare(b.university?.name ?? ""));
  return [...m.values()];
}

/** Upcoming / Today: soonest first, no publish time last. Past: most recent first. */
export function sortGroups(groups: PostGroup[], tab: MyPostsTab): PostGroup[] {
  const t = (g: PostGroup) => (g.publishAt ? Date.parse(g.publishAt) : Number.POSITIVE_INFINITY);
  const dir = tab === "past" ? -1 : 1;
  return [...groups].sort((a, b) => (t(a) - t(b)) * dir || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Case-insensitive search across message, channel, content type, batches, universities and creator. */
export function matchesSearch(g: PostGroup, q: string, message: string, creatorName: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [message, g.channel, g.contentType, (g.batches ?? []).join(" "), creatorName, ...g.posts.map((p) => p.university?.name ?? "")]
    .filter(Boolean).join("\n").toLowerCase();
  return hay.includes(needle);
}

/** "All batches (2025, 2026)" · "2025, 2026" · "—" — "All" spelled out with the actual batches. */
export function describeBatches(b: readonly string[] | null | undefined, allBatches: readonly string[]): string {
  if (!b || b.length === 0) return "—";
  if (b.includes("All")) {
    const list = [...allBatches].filter((x) => x !== "All").sort();
    return list.length ? `All batches (${list.join(", ")})` : "All batches";
  }
  return [...b].sort().join(", ");
}

/** Start of the message on one line (line breaks → spaces), cut at `max` characters. */
export function messageStart(msg: string | null | undefined, max = 90): string {
  const s = (msg ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "(no message)";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
