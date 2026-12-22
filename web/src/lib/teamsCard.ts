// Teams reminder cards — pure helpers (no database, no network), so they can be
// tested on their own. The webhook URL is a SECRET: nothing here ever puts it in a
// message, a log line or a return value meant for the browser.

import { ALLOWED_DOMAIN } from "@/lib/constants";
import { formatBatches } from "@/lib/batches";
import { APP_URL, fmtShortIST } from "@/lib/whatsappMessages";
import { fmtEventDate, REPORT_TOTAL, SUBMIT_REPORT_TOTAL, missingReportFields } from "@/lib/events";

// ── Webhook URL ──────────────────────────────────────────────────────────────
// Must match set_teams_webhook() in migration 0037 (the database re-checks it).
const WEBHOOK_RE = /^https:\/\/[A-Za-z0-9.-]+\.(logic\.azure\.com|api\.powerplatform\.com)(:443)?\/\S*workflows\/\S+$/;

export type WebhookCheck = { ok: true; hint: string } | { ok: false; message: string };

/** Is this a Teams Workflows (Power Automate) webhook URL? Returns a masked hint to show instead of it. */
export function checkWebhookUrl(raw: string): WebhookCheck {
  const url = raw.trim();
  if (!url) return { ok: false, message: "Paste the webhook URL from the Teams workflow." };
  if (!WEBHOOK_RE.test(url)) {
    return {
      ok: false,
      message:
        "That doesn't look like a Teams Workflows webhook URL. It must start with https:// and come from Teams → the channel → Workflows → “Send webhook alerts to a channel” (a logic.azure.com or api.powerplatform.com link).",
    };
  }
  const m = url.match(WEBHOOK_RE)!;
  return { ok: true, hint: `…${m[1]}` };
}

/** Remove anything that looks like a link from text we show or store (an error body could echo the URL). */
export function scrub(text: string, max = 240): string {
  return text
    .replace(/https?:\/\/\S+/gi, "[link]")
    .replace(/\bsig=[^\s&"']+/gi, "sig=[hidden]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// ── Who can be tagged ────────────────────────────────────────────────────────
/** A Teams @mention needs the person's work account, i.e. an @nxtwave.co.in email. */
export function isTaggableEmail(email: string | null | undefined): email is string {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+$/.test(e) && e.endsWith(`@${ALLOWED_DOMAIN}`);
}

export const NOT_TAGGED_REASON = `Card posted, but not tagged — no valid @${ALLOWED_DOMAIN} email on the Staff page`;

// ── Replies from Teams ───────────────────────────────────────────────────────
export type PostKind = "ok" | "retry" | "rejected" | "broken";
export type PostResult = { ok: boolean; kind: PostKind; status: number | null; message: string };

/** What a reply means for us. 2xx = Teams accepted it (Workflows answers 202 before it posts). */
export function classifyHttp(status: number): PostKind {
  if (status >= 200 && status < 300) return "ok";
  if (status === 408 || status === 429 || status >= 500) return "retry"; // temporary — try again
  if (status === 401 || status === 403 || status === 404 || status === 410) return "broken"; // URL revoked / flow off or deleted
  return "rejected"; // 400 etc. — Teams didn't like the card
}

export function describeHttp(status: number, body: string): string {
  const b = scrub(body, 160);
  const tail = b ? ` — ${b}` : "";
  switch (classifyHttp(status)) {
    case "ok":
      return "Accepted by Teams";
    case "retry":
      return `Teams is busy or unavailable (HTTP ${status})${tail}`;
    case "broken":
      return `Teams webhook rejected (HTTP ${status}) — the workflow may be turned off, deleted or its URL changed. Check the URL on Admin → Teams.${tail}`;
    default:
      return `Teams rejected the card (HTTP ${status})${tail}`;
  }
}

// ── Quiet hours (IST) ────────────────────────────────────────────────────────
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
/** Is `now` inside the IST window start–end? Handles windows that cross midnight. */
export function inQuietWindow(start: string, end: string, now = new Date()): boolean {
  const ist = new Date(now.getTime() + 330 * 60000);
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const a = toMin(start), b = toMin(end);
  if (a === b) return false;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

// ── Cards ────────────────────────────────────────────────────────────────────
export type CardPerson = { name: string; email: string };

export type ReminderCardInput = {
  offsetMin: number; // + min before publish, − min after, 0 = "Send now"
  /** The schedule step's wording (migration 0044). Absent for Send now and older reminders. */
  step?: { heading: string; message: string } | null;
  university: string;
  universityCode: string;
  taskId: string;
  channel: string | null;
  contentType: string | null;
  publishAt: string | null;
  priority: string | null;
  batches: readonly string[] | null;
  /** Today's active batches, to spell out "All" ("All batches (2024, 2025, 2026)"). */
  activeBatches?: readonly string[];
  tagged: CardPerson[]; // get an @mention
  notTagged: string[]; // names shown in plain text
};

/** Names are shown inside <at>…</at>; keep them plain so the mention text matches exactly. */
const cleanName = (n: string) => n.replace(/[<>*_`~[\]\\]/g, "").replace(/\s+/g, " ").trim() || "Staff";

function mentions(people: CardPerson[]) {
  const entities = people.map((p) => {
    const name = cleanName(p.name);
    return { type: "mention", text: `<at>${name}</at>`, mentioned: { id: p.email.trim().toLowerCase(), name } };
  });
  // "<at>A</at>, <at>B</at>": comma-separated in the visible text; each <at> still matches its entity, so everyone is notified.
  return { text: entities.map((e) => e.text).join(", "), entities };
}

function message(body: unknown[], actions: unknown[], entities: unknown[]) {
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body,
          actions,
          msteams: { width: "Full", entities },
        },
      },
    ],
  };
}

export function taskUrl(universityCode: string, taskId: string): string {
  return `${APP_URL}/u/${encodeURIComponent(universityCode)}/task/${encodeURIComponent(taskId)}`;
}

/** Admin-written card text: one line, no mention markup of its own. */
const plainText = (s: string) => s.replace(/<\/?at>/gi, "").replace(/\s+/g, " ").trim();

/** "Publishes in 60 min — 29 Nov, 3:00 PM IST" · "Was due 15 min ago — 29 Nov, 3:00 PM IST". */
export function timingLine(offsetMin: number, when: string): string {
  if (offsetMin > 0) return `Publishes in ${offsetMin} min — ${when} IST`;
  if (offsetMin < 0) return `Was due ${-offsetMin} min ago — ${when} IST`;
  return `Publishes ${when} IST`;
}

/** ONE card for one post at one reminder step, @mentioning every taggable staff member. */
export function buildReminderCard(d: ReminderCardInput) {
  const when = fmtShortIST(d.publishAt);
  const what = [d.channel, d.contentType].filter(Boolean).join(" · ") || "Scheduled post";
  const m = mentions(d.tagged);
  const step = d.step && plainText(d.step.heading) && plainText(d.step.message) ? d.step : null;

  // With a schedule step: its heading, then the timing. Without (Send now / older reminders): as before.
  const heading = step
    ? plainText(step.heading)
    : d.offsetMin > 0
      ? `⏰ Publishes in ${d.offsetMin} min — ${when} IST`
      : `⏰ Reminder — publishes ${when} IST`;
  const subline = step ? `${timingLine(d.offsetMin, when)} · ${d.university} · ${what}` : `${d.university} · ${what}`;
  const ask = step ? plainText(step.message) : "please publish this on time and mark it done in PingBoard.";

  const body: unknown[] = [
    { type: "TextBlock", text: heading, weight: "Bolder", size: "Medium", wrap: true },
    { type: "TextBlock", text: subline, isSubtle: true, spacing: "None", wrap: true },
    m.entities.length
      ? { type: "TextBlock", text: `${m.text} ${ask}`, wrap: true }
      : { type: "TextBlock", text: "No one could be tagged for this post — please check the staff emails on the Staff page.", color: "Attention", wrap: true },
    {
      type: "FactSet",
      facts: [
        { title: "University", value: d.university },
        { title: "Channel", value: d.channel || "—" },
        { title: "Content type", value: d.contentType || "—" },
        { title: "Publish time", value: `${when} IST` },
        { title: "Priority", value: d.priority || "Normal" },
        { title: "Batches", value: formatBatches(d.batches, d.activeBatches) },
      ],
    },
  ];
  if (d.offsetMin === 0) body.push({ type: "TextBlock", text: "Sent manually from PingBoard (Send now).", isSubtle: true, size: "Small", wrap: true });
  if (d.notTagged.length) {
    body.push({
      type: "TextBlock",
      text: `Not tagged (no valid @${ALLOWED_DOMAIN} email on the Staff page): ${d.notTagged.map(cleanName).join(", ")}`,
      isSubtle: true,
      size: "Small",
      wrap: true,
    });
  }
  return message(body, [{ type: "Action.OpenUrl", title: "Open task", url: taskUrl(d.universityCode, d.taskId) }], m.entities);
}

/** The "Send test card" card. Optionally tags one person (e.g. to test someone who isn't in the team). */
export function buildTestCard(d: { university: string; sentBy: string; tag: CardPerson | null; at?: Date }) {
  const m = mentions(d.tag ? [d.tag] : []);
  const at = fmtShortIST((d.at ?? new Date()).toISOString());
  const body: unknown[] = [
    { type: "TextBlock", text: `✅ PingBoard test card — ${d.university}`, weight: "Bolder", size: "Medium", wrap: true },
    { type: "TextBlock", text: "If you can see this, the Teams webhook for this university works. Real reminders look like this card, with the post details below.", wrap: true },
    ...(m.entities.length ? [{ type: "TextBlock", text: `Test tag: ${m.text}`, wrap: true }] : []),
    {
      type: "FactSet",
      facts: [
        { title: "Sent by", value: d.sentBy },
        { title: "Sent at", value: `${at} IST` },
      ],
    },
  ];
  return message(body, [{ type: "Action.OpenUrl", title: "Open PingBoard", url: `${APP_URL}/admin/teams` }], m.entities);
}

// ── Event-report reminders (0049) ────────────────────────────────────────────
export type EventStage = "due" | "overdue" | "manual" | "sent_back";

export function eventUrl(universityCode: string, eventId: string): string {
  return `${APP_URL}/u/${encodeURIComponent(universityCode)}/events/${encodeURIComponent(eventId)}`;
}

/** "06 Nov 2026" or "06 Nov 2026 – 08 Nov 2026"; falls back to the sheet's text. */
export function eventWhen(e: { event_date: string | null; event_end_date: string | null; event_date_text?: string | null }): string {
  if (e.event_end_date && e.event_end_date !== e.event_date) return `${fmtEventDate(e.event_date)} – ${fmtEventDate(e.event_end_date)}`;
  return fmtEventDate(e.event_date) || e.event_date_text || "";
}

export type EventCardInput = {
  stage: EventStage;
  university: string;
  universityCode: string;
  eventId: string;
  title: string | null;
  when: string;
  /** NEW events (PB-09, 0068 — report_submit_required): x of 11 + the missing fields; older events: x of 6 key fields. */
  submitFlow?: boolean;
  filled: number;
  /** PB-09: the report fields still empty (labels), in form order (new events only). */
  missing?: string[];
  tagged: CardPerson[];
  notTagged: string[];
  /** 0072, stage "sent_back": the approver's remarks. */
  remarks?: string | null;
};

/** The card's report part for an event row: older events → 6 key fields (as before); new events → 11 + missing. */
export function reportCardFields(e: { report_submit_required?: boolean | null; report_filled?: number | null; report_fields_filled?: number | null } & Record<string, unknown>) {
  return e.report_submit_required
    ? { submitFlow: true, filled: e.report_fields_filled ?? 0, missing: missingReportFields(e).map((f) => f.label) }
    : { submitFlow: false, filled: e.report_filled ?? 0, missing: [] as string[] };
}

/** ONE card per event per stage, @mentioning everyone that stage reminds, with "Open report". */
export function buildEventReportCard(d: EventCardInput) {
  const m = mentions(d.tagged);
  const title = plainText(d.title ?? "") || "Event";
  const missing = d.missing ?? [];
  if (d.stage === "sent_back") return buildSentBackCard(d, m, title);
  const heading = d.submitFlow
    ? d.stage === "overdue" ? "⚠️ Overdue: event report not submitted" : d.stage === "manual" ? "📝 Event report reminder" : "📝 Event report not submitted"
    : d.stage === "overdue" ? "⚠️ Overdue: event report still pending" : d.stage === "manual" ? "📝 Event report reminder" : "📝 Event report pending";
  const ask = !d.submitFlow
    ? `the report for this event is still pending — ${d.filled}/${REPORT_TOTAL} key fields filled. Please complete it in PingBoard.`
    : missing.length
      ? `the report for this event isn't submitted yet — ${d.filled} of ${SUBMIT_REPORT_TOTAL} fields filled. Please fill every field (NA if it doesn't apply) and submit it in PingBoard.`
      : `every field of this event's report is filled, but it isn't submitted yet. Please press Submit in PingBoard.`;
  const body: unknown[] = [
    { type: "TextBlock", text: heading, weight: "Bolder", size: "Medium", wrap: true },
    { type: "TextBlock", text: `${title} · ${d.when || "date not set"} · ${d.university}`, isSubtle: true, spacing: "None", wrap: true },
    m.entities.length
      ? { type: "TextBlock", text: `${m.text} ${ask}`, wrap: true }
      : { type: "TextBlock", text: "No one could be tagged for this event — please check the staff emails on the Staff page.", color: "Attention", wrap: true },
    {
      type: "FactSet",
      facts: [
        { title: "University", value: d.university },
        { title: "Event", value: title },
        { title: "Date", value: d.when || "—" },
        { title: "Report", value: d.submitFlow ? `${d.filled} of ${SUBMIT_REPORT_TOTAL} fields filled · not submitted` : `${d.filled}/${REPORT_TOTAL} key fields filled` },
      ],
    },
  ];
  if (d.submitFlow && missing.length) {
    body.push({ type: "TextBlock", text: `Missing: ${missing.map((x) => plainText(x)).join(", ")}`, wrap: true, spacing: "Small" });
  }
  if (d.stage === "manual") body.push({ type: "TextBlock", text: "Sent manually from PingBoard (Send now).", isSubtle: true, size: "Small", wrap: true });
  if (d.notTagged.length) {
    body.push({
      type: "TextBlock",
      text: `Not tagged (no valid @${ALLOWED_DOMAIN} email on the Staff page): ${d.notTagged.map(cleanName).join(", ")}`,
      isSubtle: true,
      size: "Small",
      wrap: true,
    });
  }
  return message(body, [{ type: "Action.OpenUrl", title: "Open report", url: eventUrl(d.universityCode, d.eventId) }], m.entities);
}

/** 0072: a submitted report the Student Engagement team sent back — the remarks, and "fix and resubmit". */
function buildSentBackCard(d: EventCardInput, m: ReturnType<typeof mentions>, title: string) {
  const ask = "the Student Engagement team sent this event's report back. Please fix it as the remarks say and press Resubmit in PingBoard.";
  const remarks = plainText(d.remarks ?? "");
  const body: unknown[] = [
    { type: "TextBlock", text: "↩️ Event report sent back — please fix and resubmit", weight: "Bolder", size: "Medium", wrap: true },
    { type: "TextBlock", text: `${title} · ${d.when || "date not set"} · ${d.university}`, isSubtle: true, spacing: "None", wrap: true },
    m.entities.length
      ? { type: "TextBlock", text: `${m.text} ${ask}`, wrap: true }
      : { type: "TextBlock", text: "No one could be tagged for this event — please check the staff emails on the Staff page.", color: "Attention", wrap: true },
    {
      type: "FactSet",
      facts: [
        { title: "University", value: d.university },
        { title: "Event", value: title },
        { title: "Date", value: d.when || "—" },
      ],
    },
  ];
  if (remarks) body.push({ type: "TextBlock", text: `Remarks: ${remarks}`, wrap: true, spacing: "Small" });
  if (d.notTagged.length) {
    body.push({
      type: "TextBlock",
      text: `Not tagged (no valid @${ALLOWED_DOMAIN} email on the Staff page): ${d.notTagged.map(cleanName).join(", ")}`,
      isSubtle: true,
      size: "Small",
      wrap: true,
    });
  }
  return message(body, [{ type: "Action.OpenUrl", title: "Open report", url: eventUrl(d.universityCode, d.eventId) }], m.entities);
}

// ── Assets (0074) ────────────────────────────────────────────────────────────
export type AssetCardKind = "created" | "added" | "reminder" | "escalation" | "manual" | "sent_back" | "cancelled" | "withdrawn";

export function assetUrl(universityCode: string, dispatchId: string): string {
  return `${APP_URL}/u/${encodeURIComponent(universityCode)}/assets?d=${encodeURIComponent(dispatchId)}`;
}

export type AssetCardInput = {
  kind: AssetCardKind;
  code: string;
  university: string;
  universityCode: string;
  dispatchId: string;
  items: string; // "2 × Camera, 10 × Trophies"
  courier: string;
  trackingId: string | null;
  expected: string; // "14 Dec 2026"
  eventName: string | null;
  receivers: string; // receivers' names (shown on the escalation card)
  remarks?: string | null; // send-back remarks / cancel reason
  /** Escalation: days past the expected (or send-back) date when it was queued — the setting since 0075. */
  lateDays?: number;
  fromSendBack?: boolean;
  tagged: CardPerson[];
  notTagged: string[];
};

/** ONE card per dispatch per action / reminder step, @mentioning the people it is for. */
export function buildAssetCard(d: AssetCardInput) {
  const m = mentions(d.tagged);
  const heading: Record<AssetCardKind, string> = {
    created: `📦 ${d.code} is on its way to ${d.university}`,
    added: `📦 You've been added to ${d.code} for ${d.university}`,
    reminder: `⏰ Please confirm what arrived — ${d.code}`,
    manual: `⏰ Please confirm what arrived — ${d.code}`,
    escalation: d.lateDays && d.lateDays > 0
      ? `⚠️ ${d.code} not confirmed — ${d.lateDays} day${d.lateDays === 1 ? "" : "s"} past the ${d.fromSendBack ? "send-back" : "expected"} date`
      : `⚠️ ${d.code} not confirmed`,
    sent_back: `↩️ ${d.code} sent back — please check and resubmit`,
    cancelled: `🚫 ${d.code} cancelled`,
    withdrawn: `🚫 ${d.code} withdrawn`,
  };
  const ask: Record<AssetCardKind, string> = {
    created: "these materials have been dispatched to you. When they arrive, confirm what came (with photos) on PingBoard → Assets.",
    added: "you can now confirm this dispatch. When it arrives, confirm what came (with photos) on PingBoard → Assets.",
    reminder: "please confirm what arrived for this dispatch (with photos) on PingBoard → Assets.",
    manual: "please confirm what arrived for this dispatch (with photos) on PingBoard → Assets.",
    escalation: `this dispatch still isn't confirmed${plainText(d.receivers) ? ` by ${plainText(d.receivers)}` : ""}. Please make sure it is confirmed on PingBoard → Assets.`,
    sent_back: "the Student Engagement team sent your confirmation back. Please fix it as the remarks say and press Resubmit on PingBoard → Assets.",
    cancelled: "this dispatch has been cancelled — nothing to confirm.",
    withdrawn: "the Student Engagement team has withdrawn this dispatch — nothing to confirm, and no more reminders.",
  };
  const facts = [
    { title: "Dispatch", value: d.code },
    { title: "University", value: d.university },
    { title: "Items", value: plainText(d.items) || "—" },
    { title: "Courier", value: [plainText(d.courier), d.trackingId && `Tracking ID ${plainText(d.trackingId)}`].filter(Boolean).join(" · ") || "—" },
    { title: "Expected", value: d.expected },
    ...(d.eventName ? [{ title: "For event", value: plainText(d.eventName) }] : []),
  ];
  const body: unknown[] = [
    { type: "TextBlock", text: heading[d.kind], weight: "Bolder", size: "Medium", wrap: true },
    m.entities.length
      ? { type: "TextBlock", text: `${m.text} ${ask[d.kind]}`, wrap: true }
      : { type: "TextBlock", text: "No one could be tagged — please check the staff emails on the Staff page.", color: "Attention", wrap: true },
    { type: "FactSet", facts },
  ];
  const remarks = plainText(d.remarks ?? "");
  if (remarks) body.push({ type: "TextBlock", text: `${d.kind === "cancelled" ? "Reason" : "Remarks"}: ${remarks}`, wrap: true, spacing: "Small" });
  if (d.kind === "manual") body.push({ type: "TextBlock", text: "Sent manually from PingBoard (Send reminder now).", isSubtle: true, size: "Small", wrap: true });
  if (d.notTagged.length) {
    body.push({
      type: "TextBlock",
      text: `Not tagged (no valid @${ALLOWED_DOMAIN} email on the Staff page): ${d.notTagged.map(cleanName).join(", ")}`,
      isSubtle: true,
      size: "Small",
      wrap: true,
    });
  }
  return message(body, d.kind === "cancelled" || d.kind === "withdrawn" ? [] : [{ type: "Action.OpenUrl", title: "Open Assets", url: assetUrl(d.universityCode, d.dispatchId) }], m.entities);
}
