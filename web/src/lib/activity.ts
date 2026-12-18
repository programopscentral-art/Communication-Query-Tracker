import { STATUS_LABEL } from "@/lib/format";
import { describeTiming } from "@/lib/assets";

type Change = { from?: unknown; to?: unknown };
export type Changes = {
  status?: Change;
  issue_blocker?: Change;
  actual_publish_date?: Change;
  edited?: string[];
  deleted?: { university?: string; channel?: string; content_type?: string; message?: string };
  // 0048: Admin → Source
  data_source_mode?: Change;
  data_source_admin?: { change?: "added" | "removed"; email?: string; name?: string };
  // 0051: go-live date
  go_live_date?: Change;
  // Staff page: per-university "Receive reminders"
  staff_link?: { change?: string; staff?: string; university?: string; team_scope?: string };
  // 0055: proof of publishing
  proof?: { change?: string; count?: number; file?: string; by_admin?: boolean };
  // 0054: Admin → Lists
  university?: { change?: string; from?: string; to?: string; name?: string; code?: string };
  batch?: { change?: string; from?: string; to?: string; name?: string; posts?: number; events?: number };
  // 0062: My posts → Edit all / Delete (one entry per group action)
  post_group?: PostGroupChange;
  // 0065 (PB-05): a channel ticked / unticked on a multi-channel post
  channel_tick?: { channel?: string; done?: boolean; done_count?: number; total?: number };
  // 0068 (PB-09): an event report submitted by university staff (who / when = the entry's actor / time)
  // 0072: approved / sent_back (remarks, round, card) / resubmitted; admin_edited_approved (fields) written by the app
  event_report?: {
    change?: string; title?: string; university?: string; university_id?: string; filled?: number; total?: number;
    remarks?: string; round?: number; card?: string; recipients?: number; fields?: string[];
  };
  // 0069: Admin → Lists → University groups (one entry per create / edit / delete)
  university_group?: {
    change?: string; name?: string; from?: string | null; to?: string | null; count?: number;
    universities?: string[]; added?: string[]; removed?: string[];
  };
  // 0075: Settings → Assets reminders (one entry per save that changed something)
  asset_settings?: { from?: TimingJson; to?: TimingJson; by?: string };
};
type TimingJson = { hour?: number; remind?: number; escalate?: number };

export type PostGroupChange = {
  change?: "edited" | "deleted" | "deleted_selected"; // deleted_selected = My posts → Delete selected (0063)
  groups?: number;
  message?: string;
  fields?: Record<string, Change>;
  total?: number;
  updated?: number;
  unchanged?: number;
  done?: number;
  deleted?: number;
  kept_done?: number;
  kept_proof?: number;
  locked?: number; // 0063 (Edit all): less than 30 minutes to publish
  universities?: { id: string; name: string | null; result: string; status?: string }[];
  university_ids?: string[];
};

/** Group-edit patch keys (tasks columns) → History labels. */
const GROUP_FIELD_LABEL: Record<string, string> = {
  team: "team", update_type: "update type", category: "category", priority: "priority",
  channel: "channel", content_type: "content type", target_audience: "audience",
  message_content: "message", poster_drive_link: "poster", publish_at: "publish time",
  special_instructions: "instructions", batches: "batches", channels: "channels",
};

function groupFields(g: PostGroupChange): string {
  return Object.keys(g.fields ?? {}).map((f) => GROUP_FIELD_LABEL[f] ?? f).join(", ");
}

function groupMessage(g: PostGroupChange): string {
  const m = (g.message ?? "").replace(/\s+/g, " ").trim();
  return m ? ` “${m.length > 50 ? `${m.slice(0, 49)}…` : m}”` : "";
}

/** Main History feed: one line for the whole group. */
function deleteParts(g: PostGroupChange): string[] {
  const parts = [`deleted ${g.deleted ?? 0} of ${g.total ?? 0}`];
  if (g.kept_done) parts.push(`${g.kept_done} kept (already done)`);
  if (g.kept_proof) parts.push(`${g.kept_proof} kept (proof images)`);
  return parts;
}

export function describeGroupChange(g: PostGroupChange): string {
  if (g.change === "deleted_selected") {
    const n = g.groups ?? 0;
    return `🗑️ Delete selected (${n} ${n === 1 ? "post" : "posts"})${groupMessage(g)}: ${deleteParts(g).join(", ")}`;
  }
  if (g.change === "deleted") return `🗑️ Group delete${groupMessage(g)}: ${deleteParts(g).join(", ")}`;
  const parts = [`updated ${g.updated ?? 0} of ${g.total ?? 0}`];
  if (g.done) parts.push(`${g.done} already done`);
  if (g.locked) parts.push(`${g.locked} locked (less than 30 minutes to publish)`);
  if (g.unchanged) parts.push(`${g.unchanged} already had these values`);
  return `✏️ Group edit${groupMessage(g)} (${groupFields(g)}): ${parts.join(", ")}`;
}

/** A university's History page: what the group action did to THAT university's post. */
export function describeGroupChangeFor(g: PostGroupChange, universityId: string, actor: string): string {
  const u = (g.universities ?? []).find((x) => x.id === universityId);
  const status = u?.status ? (STATUS_LABEL[u.status] ?? u.status) : "";
  const by = `by ${actor}`;
  if (g.change === "deleted_selected") {
    // One university can have posts in several of the selected groups: count its results.
    const mine = (g.universities ?? []).filter((x) => x.id === universityId);
    const n = (r: string) => mine.filter((x) => x.result === r).length;
    const parts: string[] = [];
    if (n("deleted")) parts.push(`${n("deleted")} deleted`);
    if (n("kept_done")) parts.push(`${n("kept_done")} kept (already done)`);
    if (n("kept_proof")) parts.push(`${n("kept_proof")} kept (proof images)`);
    return `🗑️ Delete selected ${by}${groupMessage(g)}: ${parts.join(", ") || "nothing changed here"}`;
  }
  if (g.change === "deleted") {
    if (u?.result === "deleted") return `🗑️ Deleted via group delete ${by}${groupMessage(g)}`;
    if (u?.result === "kept_proof") return `Kept (has proof images) — group delete ${by}${groupMessage(g)}`;
    return `Kept (already ${status || "done"}) — group delete ${by}${groupMessage(g)}`;
  }
  if (u?.result === "updated") return `✏️ Edited via group edit ${by} (${groupFields(g)})${groupMessage(g)}`;
  if (u?.result === "kept_locked") return `Not changed (locked: less than 30 minutes to publish) — group edit ${by}${groupMessage(g)}`;
  if (u?.result === "unchanged") return `Already up to date — group edit ${by}${groupMessage(g)}`;
  return `Not changed (already ${status || "done"}) — group edit ${by}${groupMessage(g)}`;
}

const SOURCE_LABEL: Record<string, string> = { sheet: "Google Sheet", ui: "This app (UI)" };

/** "2026-12-01" → "1 Dec 2026". */
export function fmtDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

const FIELD_LABEL: Record<string, string> = {
  team: "team", update_type: "update type", category: "category", priority: "priority",
  channel: "channel", content_type: "content type", target_audience: "audience",
  message: "message", poster: "poster", publish_at: "publish time",
  special_instructions: "instructions", university: "university", batches: "batches",
};

/** Human-readable summary of an audit_log `changes` payload. */
export function describeChange(changes: Changes | null): string[] {
  if (!changes) return [];
  const out: string[] = [];
  if (changes.post_group) return [describeGroupChange(changes.post_group)];
  if (changes.asset_settings) {
    const a = changes.asset_settings;
    const t = (x?: TimingJson) => (x ? describeTiming({ remindHour: x.hour ?? 0, remindDays: x.remind ?? 0, escalateDays: x.escalate ?? 0 }) : "—");
    return [`⏰ Assets reminders changed: ${t(a.from)} → ${t(a.to)} by ${a.by ?? "an admin"}`];
  }
  if (changes.data_source_mode) {
    const f = String(changes.data_source_mode.from), t = String(changes.data_source_mode.to);
    return [`🔀 Data source: ${SOURCE_LABEL[f] ?? f} → ${SOURCE_LABEL[t] ?? t}`];
  }
  if (changes.staff_link) {
    const l = changes.staff_link;
    return [`🔔 Receive reminders ${l.change === "reminders_on" ? "ON" : "OFF"}: ${l.staff ?? "staff"} at ${l.university ?? "a university"}`];
  }
  if (changes.proof) {
    const p = changes.proof;
    if (p.change === "uploaded") return [`📷 Proof uploaded (${p.count ?? 1} image${p.count === 1 ? "" : "s"})`];
    if (p.change === "removed") return [`🗑️ Proof image removed${p.by_admin ? " by an admin" : ""}`];
  }
  if (changes.channel_tick) {
    const c = changes.channel_tick;
    const n = c.total ? ` (${c.done_count ?? 0} of ${c.total})` : "";
    return [c.done ? `☑️ Ticked ${c.channel ?? "a channel"} as done${n}` : `⬜ Unticked ${c.channel ?? "a channel"}${n}`];
  }
  if (changes.event_report) {
    const r = changes.event_report;
    const t = (r.title ?? "").replace(/\s+/g, " ").trim();
    const title = t ? ` “${t.length > 50 ? `${t.slice(0, 49)}…` : t}”` : "";
    const where = r.university ? ` — ${r.university}` : "";
    const fields = r.total ? ` (${r.filled ?? 0} of ${r.total} fields)` : "";
    const rem = (r.remarks ?? "").replace(/\s+/g, " ").trim();
    const remarks = rem ? `: “${rem.length > 140 ? `${rem.slice(0, 139)}…` : rem}”` : "";
    if (r.change === "approved") return [`✅ Report approved${title}${where}${remarks}`];
    if (r.change === "sent_back") {
      const card = r.card === "queued" ? ` · Teams card to ${r.recipients ?? 0}` : r.card === "teams_off" ? " · no Teams card (Teams off)" : r.card === "no_recipients" ? " · no Teams card (nobody to tag)" : "";
      return [`↩️ Report sent back${title}${where}${(r.round ?? 0) > 1 ? ` (time ${r.round})` : ""}${remarks}${card}`];
    }
    if (r.change === "resubmitted") return [`🔁 Report resubmitted${title}${where}${fields}`];
    if (r.change === "admin_edited_approved") return [`✏️ Approved report edited by an admin${title}${where}${r.fields?.length ? ` (${r.fields.join(", ")})` : ""}`];
    return [`📝 Report submitted${title}${where}${fields}`];
  }
  if (changes.university_group) {
    const g = changes.university_group;
    const n = typeof g.count === "number" ? ` (${g.count} universit${g.count === 1 ? "y" : "ies"})` : "";
    const few = (xs?: string[]) => (!xs?.length ? "" : xs.length <= 5 ? xs.join(", ") : `${xs.slice(0, 5).join(", ")} +${xs.length - 5} more`);
    if (g.change === "created") return [`🧩 University group created: “${g.name}”${n}`];
    if (g.change === "deleted") return [`🗑️ University group deleted: “${g.name}”${n}`];
    if (g.change === "edited") {
      const bits = [
        g.from ? `renamed from “${g.from}”` : "",
        g.added?.length ? `added ${few(g.added)}` : "",
        g.removed?.length ? `removed ${few(g.removed)}` : "",
      ].filter(Boolean);
      return [`✏️ University group “${g.name}”: ${bits.join("; ") || "edited"}${n}`];
    }
  }
  if (changes.university) {
    const u = changes.university;
    if (u.change === "renamed") return [`🏫 University renamed: ${u.from} → ${u.to} (old name kept as an alias)`];
    if (u.change === "hidden") return [`🙈 University hidden from the pickers: ${u.name}`];
    if (u.change === "shown") return [`👁️ University shown in the pickers again: ${u.name}`];
    if (u.change === "deleted") return [`🗑️ University deleted: ${u.name}`];
  }
  if (changes.batch) {
    const b = changes.batch;
    if (b.change === "renamed") return [`🏷️ Batch renamed: ${b.from} → ${b.to} (${b.posts ?? 0} posts, ${b.events ?? 0} events)`];
    if (b.change === "hidden") return [`🙈 Batch hidden from the pickers: ${b.name}`];
    if (b.change === "shown") return [`👁️ Batch shown in the pickers again: ${b.name}`];
    if (b.change === "deleted") return [`🗑️ Batch deleted: ${b.name}`];
  }
  if (changes.go_live_date) {
    const d = (v: unknown) => (v ? fmtDay(String(v)) : "none");
    return [`📅 Go-live date: ${d(changes.go_live_date.from)} → ${d(changes.go_live_date.to)} (earlier posts and events archived)`];
  }
  if (changes.data_source_admin) {
    const a = changes.data_source_admin;
    const who = a.name || a.email || "someone";
    return [a.change === "removed" ? `➖ Removed ${who} from who can change the data source` : `➕ ${who} can now change the data source`];
  }
  if (changes.deleted) {
    out.push(`🗑️ Deleted task${changes.deleted.university ? ` — ${changes.deleted.university}` : ""}`);
    return out;
  }
  if (changes.status) {
    const from = STATUS_LABEL[String(changes.status.from)] ?? changes.status.from;
    const to = STATUS_LABEL[String(changes.status.to)] ?? changes.status.to;
    out.push(`Status ${from} → ${to}`);
  }
  if (changes.issue_blocker) {
    out.push(changes.issue_blocker.to ? "Logged a blocker" : "Cleared blocker");
  }
  if (changes.actual_publish_date && changes.actual_publish_date.to) {
    out.push("Marked published");
  }
  if (changes.edited && changes.edited.length) {
    out.push(`✏️ Edited: ${changes.edited.map((f) => FIELD_LABEL[f] ?? f).join(", ")}`);
  }
  return out;
}
