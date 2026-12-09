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
  proof_count?: number;
  content_edited_at?: string | null; // 0063
  channels?: string[] | null;         // 0065 (PB-05)
  channels_done?: number;
  channel_checklist?: boolean;
  university: { name: string; code: string } | null;
};

export type PostGroup = {
  key: string;
  groupId: string | null; // stored post_group_id (null = fallback grouping)
  firstId: string; // a post of the group (its message is fetched separately)
  creatorId: string;
  createdAt: string;
  publishAt: string | null;
  channel: string | null;
  contentType: string | null;
  batches: string[] | null;
  editedAt: string | null; // latest "Edited" time of the group's posts (0063)
  posts: {
    id: string; status: string; proofCount: number; publishAt: string | null; university: { name: string; code: string } | null;
    channelsTotal: number; channelsDone: number; // PB-05: total 0 = no checklist (older posts, one channel)
  }[];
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
        key, groupId: r.post_group_id, firstId: r.id, creatorId: r.created_source_by, createdAt: r.created_at, publishAt: r.publish_at,
        channel: r.channel, contentType: r.content_type, batches: r.batches, editedAt: null,
        posts: [], published: 0, blocked: 0, pending: 0,
      };
      m.set(key, g);
    }
    g.posts.push({
      id: r.id, status: r.execution_status, proofCount: r.proof_count ?? 0, publishAt: r.publish_at, university: r.university,
      channelsTotal: r.channel_checklist ? r.channels?.length ?? 0 : 0, channelsDone: r.channels_done ?? 0,
    });
    if (r.content_edited_at && (!g.editedAt || Date.parse(r.content_edited_at) > Date.parse(g.editedAt))) g.editedAt = r.content_edited_at;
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

// ── Edit all (0062) ─────────────────────────────────────────────────────────────────────────────

/** Text fields Edit all can change (tasks columns); plus publish_at (IST input), batches and channels (PB-05). */
export const GROUP_TEXT_FIELDS = [
  "team", "update_type", "category", "priority", "content_type",
  "target_audience", "message_content", "poster_drive_link", "special_instructions",
] as const;
export type GroupTextField = (typeof GROUP_TEXT_FIELDS)[number];

/** The form's values: text fields as typed, publish_at as the IST datetime-local value, batches as stored. */
export type GroupFormValues = Record<GroupTextField, string> & { publish_at: string; batches: string[] | null; channels: string[] | null };
export type GroupPatch = Partial<Record<GroupTextField, string | null>> & { publish_at?: string | null; batches?: string[] | null; channels?: string[] | null };

/** IST wall-clock "YYYY-MM-DDTHH:MM" → UTC ISO (India = UTC+5:30, no DST). */
export function istInputToUTC(v: string | null | undefined): string | null {
  const m = (v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi) - IST_OFFSET_MIN * 60000).toISOString();
}

const norm = (s: string | null | undefined) => (s ?? "").replace(/\r\n/g, "\n").trim();
const sameList = (a: readonly string[] | null, b: readonly string[] | null) => {
  const x = [...(a ?? [])].sort(), y = [...(b ?? [])].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** Only the fields the admin changed (form vs. what the form was prefilled with). Empty text → null. */
export function buildGroupPatch(orig: GroupFormValues, now: GroupFormValues): GroupPatch {
  const patch: GroupPatch = {};
  for (const f of GROUP_TEXT_FIELDS) {
    if (norm(orig[f]) !== norm(now[f])) patch[f] = norm(now[f]) || null;
  }
  if (norm(orig.publish_at) !== norm(now.publish_at)) patch.publish_at = istInputToUTC(now.publish_at);
  if (!sameList(orig.batches, now.batches)) patch.batches = now.batches && now.batches.length ? now.batches : null;
  if (!sameList(orig.channels, now.channels)) patch.channels = now.channels && now.channels.length ? now.channels : null;
  return patch;
}

/** True when a publish time is earlier than the current minute (the database refuses it too). */
export function isPastPublish(iso: string | null | undefined, nowMs = Date.now()): boolean {
  if (!iso) return false;
  return Date.parse(iso) < Math.floor(nowMs / 60000) * 60000;
}

/** Which My posts tab a publish time falls in (to return to the group after Edit all). */
export function tabFor(iso: string | null | undefined, nowMs = Date.now()): MyPostsTab {
  if (!iso) return "upcoming";
  const t = Date.parse(iso);
  const today = tabWindow("today", nowMs);
  if (t < Date.parse(today.gte!)) return "past";
  if (t < Date.parse(today.lt!)) return "today";
  return "upcoming";
}

/** The value most of the pending posts have (ties → first seen), and whether they differ. */
export function commonValue<T>(values: T[], key: (v: T) => string = (v) => JSON.stringify(v)): { value: T | undefined; varies: boolean } {
  const counts = new Map<string, { v: T; n: number }>();
  for (const v of values) {
    const k = key(v);
    const c = counts.get(k);
    if (c) c.n++;
    else counts.set(k, { v, n: 1 });
  }
  let best: { v: T; n: number } | undefined;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return { value: best?.v, varies: counts.size > 1 };
}

/** Start of the message on one line (line breaks → spaces), cut at `max` characters. */
export function messageStart(msg: string | null | undefined, max = 90): string {
  const s = (msg ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "(no message)";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
