import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAssetCard, inQuietWindow, isTaggableEmail, NOT_TAGGED_REASON, scrub, type AssetCardKind, type PostResult } from "@/lib/teamsCard";
import { daysBetween, fmtDay, istToday, itemsSummary } from "@/lib/assets";
import type { TeamsSettings } from "@/lib/teamsSender";

// Sends the queued Assets Teams cards (asset_cards, 0074) — its own step after post and report reminders in the
// every-minute Teams job, and right after an admin / staff action (only that action's cards). Same rules as the
// report reminders: nothing while Teams is off; during quiet hours cards stay queued until they end (08:00);
// university switched off / no webhook → skipped; inactive people dropped; people without a work email named but
// not tagged; temporary errors retried (max 4 tries); a broken webhook marks the university red on Admin → Teams.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any>;
type Post = (url: string, payload: unknown) => Promise<PostResult>;

/** A withdrawn card (0078) outlives its dispatch: dispatch_id is null and the snapshot holds what the card shows. */
type Snapshot = {
  code: string; university_id: string; university: string; university_code: string; items: string; courier: string;
  tracking_id: string | null; expected_delivery: string; event_name: string | null; receivers: string;
};
type Card = { id: number; dispatch_id: string | null; kind: AssetCardKind; boa_ids: string[]; remarks: string | null; attempts: number; created_at: string; snapshot: Snapshot | null };
export type AssetSendResult = { ran: boolean; quiet?: boolean; cards: number; failed: number; skipped: number; retry: number };

const MAX_ATTEMPTS = 4;

const CARD_NAME: Record<AssetCardKind, string> = {
  created: "dispatch card", added: "newly-ticked card", reminder: "reminder", escalation: "escalation",
  manual: "manual reminder", sent_back: "send-back card", cancelled: "cancellation card", withdrawn: "withdrawn card",
};
// Skips that mean nobody was told (shown in the dispatch's history). Others ("Already submitted", "Dispatch was
// cancelled", …) are expected and not logged.
const VISIBLE_SKIP = /^(Teams reminders are off|No Teams webhook|Nobody active)/;

export async function sendAssetCards(
  supabase: DB,
  s: TeamsSettings,
  post: Post,
  opts: { ids?: number[]; clock?: () => number } = {},
): Promise<AssetSendResult> {
  const clock = opts.clock ?? Date.now;
  const res: AssetSendResult = { ran: false, cards: 0, failed: 0, skipped: 0, retry: 0 };
  if (!s.enabled) return res;
  if (inQuietWindow(s.quietStart, s.quietEnd, new Date(clock()))) return { ...res, quiet: true };
  if (opts.ids && !opts.ids.length) return res;
  res.ran = true;

  const { data: claimed, error } = await supabase.rpc("claim_asset_cards", { p_limit: 20, p_max_age_hours: 24, p_ids: opts.ids ?? null });
  if (error) throw new Error(`Couldn't claim asset cards: ${error.message}`);
  const cards = (claimed ?? []) as Card[];
  if (!cards.length) return res;

  // Withdrawn cards (0078) have no dispatch; an id that matches nothing keeps the queries valid when all are.
  const found = [...new Set(cards.map((c) => c.dispatch_id).filter((x): x is string => !!x))];
  const dIds = found.length ? found : ["00000000-0000-0000-0000-000000000000"];
  const [{ data: ds, error: de }, { data: items }, { data: staff }] = await Promise.all([
    supabase.from("asset_dispatches").select("id, code, status, rounds, clock_start, courier, tracking_id, expected_delivery, event_name, university_id, universities(id, name, code)").in("id", dIds),
    supabase.from("asset_items").select("dispatch_id, position, name, qty").in("dispatch_id", dIds).order("position"),
    supabase.from("boas").select("id, name, email, active").in("id", [...new Set(cards.flatMap((c) => c.boa_ids))]),
  ]);
  if (de) throw new Error(`Couldn't read dispatches: ${de.message}`);
  type D = { id: string; code: string; status: string; rounds: number; clock_start: string; courier: string; tracking_id: string | null; expected_delivery: string; event_name: string | null; university_id: string; universities: { id: string; name: string; code: string } | null };
  const byId = new Map(((ds ?? []) as unknown as D[]).map((d) => [d.id, d]));
  const staffById = new Map(((staff ?? []) as { id: string; name: string; email: string | null; active: boolean }[]).map((b) => [b.id, b]));
  const { data: recv } = await supabase.from("asset_dispatch_receivers").select("dispatch_id, boa_id").in("dispatch_id", dIds);
  const uniIds = [...new Set([...[...byId.values()].map((d) => d.university_id), ...cards.flatMap((c) => (c.snapshot ? [c.snapshot.university_id] : []))])];
  const { data: on } = await supabase.from("university_teams").select("university_id").eq("enabled", true).in("university_id", uniIds);
  const enabled = new Set((on ?? []).map((r) => r.university_id as string));
  const urls = new Map<string, string | null>();
  const broken = new Map<string, string>();

  const update = async (ids: number[], patch: Record<string, unknown>) => {
    const r = await supabase.from("asset_cards").update(patch).in("id", ids);
    if (r.error) throw new Error(`Couldn't update asset cards: ${r.error.message}`);
  };
  // A failed / skipped card is written to the dispatch's history (actor "System") so it shows on the dispatch.
  const logLine = async (c: Card, text: string) => {
    if (!c.dispatch_id) return;   // a withdrawn card: its dispatch is gone
    await supabase.from("asset_dispatch_log").insert({ dispatch_id: c.dispatch_id, actor: "System", text });
  };
  const skip = async (c: Card, reason: string) => {
    await update([c.id], { status: "skipped", error: reason, claimed_at: null });
    res.skipped++;
    if (VISIBLE_SKIP.test(reason)) {
      await logLine(c, /^Teams reminders are off/.test(reason)
        ? `No Teams card (${CARD_NAME[c.kind]}): Teams is off for this university.`
        : `No Teams card (${CARD_NAME[c.kind]}): ${reason}.`);
    }
  };
  const fail = async (c: Card, message: string) => {
    await update([c.id], { status: "failed", error: message, claimed_at: null });
    res.failed++;
    await logLine(c, `Teams card failed (${CARD_NAME[c.kind]}): ${message}`);
  };

  for (const c of cards) {
    const snap = c.kind === "withdrawn" ? c.snapshot : null;
    const d = snap || !c.dispatch_id ? undefined : byId.get(c.dispatch_id);
    const uni = snap ? { id: snap.university_id, name: snap.university, code: snap.university_code } : d?.universities;
    if ((!snap && !d) || !uni) { await skip(c, "Dispatch no longer exists"); continue; }
    if (d && c.kind === "sent_back" && d.status !== "sentback") { await skip(c, "Already resubmitted"); continue; }
    if (d && ["created", "added", "reminder", "escalation", "manual"].includes(c.kind) && d.status !== "open" && d.status !== "sentback") {
      await skip(c, d.status === "cancelled" ? "Dispatch was cancelled" : "Already submitted"); continue;
    }
    if (!enabled.has(uni.id)) { await skip(c, `Teams reminders are off for ${uni.name}`); continue; }
    if (broken.has(uni.id)) { await fail(c, broken.get(uni.id)!); continue; }
    if (!urls.has(uni.id)) {
      const r = await supabase.rpc("get_teams_webhook", { p_university_id: uni.id });
      if (r.error) throw new Error("Couldn't read the Teams webhook from the vault.");
      urls.set(uni.id, (r.data as string | null) || null);
    }
    const url = urls.get(uni.id);
    if (!url) { await skip(c, `No Teams webhook saved for ${uni.name}`); continue; }

    const people = c.boa_ids.map((id) => staffById.get(id)).filter((b): b is { id: string; name: string; email: string | null; active: boolean } => !!b?.active);
    if (!people.length) { await skip(c, "Nobody active to tag"); continue; }
    const tagged = people.filter((p) => isTaggableEmail(p.email));
    const notTagged = people.filter((p) => !isTaggableEmail(p.email)).map((p) => p.name);
    const who = { tagged: tagged.map((p) => ({ name: p.name, email: p.email! })), notTagged };
    const r = await post(url, snap
      ? buildAssetCard({
        kind: c.kind, code: snap.code, university: snap.university, universityCode: snap.university_code, dispatchId: "",
        items: snap.items, courier: snap.courier, trackingId: snap.tracking_id, expected: fmtDay(snap.expected_delivery),
        eventName: snap.event_name, receivers: snap.receivers, remarks: null, ...who,
      })
      : buildAssetCard({
        kind: c.kind, code: d!.code, university: uni.name, universityCode: uni.code, dispatchId: d!.id,
        items: itemsSummary((items ?? []).filter((i) => i.dispatch_id === d!.id) as { name: string; qty: number }[]),
        courier: d!.courier, trackingId: d!.tracking_id, expected: fmtDay(d!.expected_delivery), eventName: d!.event_name,
        receivers: (recv ?? []).filter((x) => x.dispatch_id === d!.id).map((x) => staffById.get(x.boa_id as string)?.name).filter(Boolean).join(", "),
        remarks: c.remarks,
        // Escalation heading: how late it was when the daily step queued it (0075: the days are a setting).
        lateDays: c.kind === "escalation" ? daysBetween(d!.clock_start, istToday(new Date(c.created_at))) : undefined,
        fromSendBack: d!.rounds > 0 && d!.status === "sentback",
        ...who,
      }));
    const message = scrub(r.message, 300);
    if (r.ok) {
      res.cards++;
      await update([c.id], {
        status: "sent", sent_at: new Date(clock()).toISOString(), http_status: r.status, mentioned: tagged.length,
        not_tagged: notTagged.length, error: notTagged.length ? NOT_TAGGED_REASON : null, claimed_at: null,
      });
      await supabase.from("university_teams").update({ last_error: null, last_error_at: null }).eq("university_id", uni.id);
      continue;
    }
    if (r.kind === "broken") {
      broken.set(uni.id, `${uni.name}: ${message}`);
      await supabase.from("university_teams").update({ last_error: message, last_error_at: new Date(clock()).toISOString() }).eq("university_id", uni.id);
      await fail(c, message);
      continue;
    }
    if (r.kind === "retry" && c.attempts < MAX_ATTEMPTS) {
      await update([c.id], { status: "queued", error: message, http_status: r.status, claimed_at: null });
      res.retry++;
      continue;
    }
    await fail(c, r.kind === "retry" ? `${message} (gave up after ${MAX_ATTEMPTS} tries)` : message);
  }
  return res;
}

export function describeAssetRun(r: AssetSendResult): string {
  if (!r.ran || (!r.cards && !r.failed && !r.skipped && !r.retry)) return "";
  const bits = [`${r.cards} asset card${r.cards === 1 ? "" : "s"}`];
  if (r.failed) bits.push(`${r.failed} failed`);
  if (r.skipped) bits.push(`${r.skipped} skipped`);
  if (r.retry) bits.push(`${r.retry} will retry`);
  return bits.join(", ");
}
