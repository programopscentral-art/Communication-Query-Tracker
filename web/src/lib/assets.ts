// Assets (0074) — pure helpers shared by the admin and staff screens, the export and the Teams cards.
// No database, no network: safe in the browser and testable on their own. All dates are IST days ("YYYY-MM-DD").

export type DbStatus = "open" | "submitted" | "sentback" | "approved" | "cancelled";
export type ShownStatus = "not_submitted" | "due" | "overdue" | "sentback" | "submitted" | "approved" | "cancelled";
export type Outcome = "received" | "damaged" | "missing";
export type Condition = "New" | "Good" | "Used";

export type AssetItem = {
  id: string; position: number; name: string; category: string; asset_tag: string | null; serial: string | null;
  qty: number; condition: Condition; remarks: string | null;
  /** 0078: the saved-list product this line is matched to (null = no students), and "only students not on an
   *  earlier dispatch". */
  student_product: string | null; student_only_new: boolean;
};
export type AssetAck = { item_id: string; outcome: Outcome; qty_received: number; photos: string[] };
export type Receiver = {
  boa_id: string; name: string; designation: string | null; employee_id: string | null;
  receive_reminders: boolean; email: string | null; active: boolean;
};
export type LogRow = { id: number; at: string; actor: string; text: string };

export type Dispatch = {
  id: string; code: string; created_by: string; university_id: string; event_name: string | null; origin: string;
  dispatch_date: string; courier: string; tracking_id: string | null; tracking_url: string | null; expected_delivery: string;
  note: string | null; packed_photos: string[]; receipt_photos: string[]; status: DbStatus; rounds: number; clock_start: string;
  ack_note: string | null; ack_by: string | null; ack_at: string | null; review_remark: string | null; reviewed_by: string | null;
  reviewed_at: string | null; cancel_reason: string | null; cancelled_by: string | null; cancelled_at: string | null;
  created_at: string; updated_at: string;
  /** "No students for this dispatch" (0076); the saved student list picked (0078: id — null once the list is
   *  deleted —, name copied at pick time, who / when). */
  no_students: boolean; student_list_id: string | null; student_list_name: string | null;
  student_list_by: string | null; student_list_at: string | null;
};

export const STATUS_LABEL: Record<ShownStatus, string> = {
  not_submitted: "Not submitted",
  due: "Due",
  overdue: "Overdue",
  sentback: "Sent back",
  submitted: "Awaiting approval",
  approved: "Approved",
  cancelled: "Cancelled",
};
// Same pill colours as event reports (Not submitted amber, Awaiting blue, Sent back red, Approved green).
export const STATUS_STYLE: Record<ShownStatus, string> = {
  not_submitted: "bg-amber-100 text-amber-800",
  due: "bg-orange-100 text-orange-800",
  overdue: "bg-red-100 text-red-800",
  sentback: "bg-red-100 text-red-800",
  submitted: "bg-blue-100 text-blue-800",
  approved: "bg-green-100 text-green-800",
  cancelled: "bg-gray-100 text-gray-600",
};

export const OUTCOME_LABEL: Record<Outcome, string> = { received: "Received", damaged: "Damaged", missing: "Not received" };
export const CONDITIONS: Condition[] = ["New", "Good", "Used"];
export const DEFAULT_COURIERS = ["Blue Dart", "DTDC", "Delhivery", "India Post", "Hand delivery"];
export const DEFAULT_CATEGORIES = ["Camera", "Camera accessory", "Card reader", "Memory card", "Trophy / award", "Banner / standee", "Merchandise"];

// ── Dates (IST) ──────────────────────────────────────────────────────────────
/** Today in IST as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
}
/** Whole days from a to b (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
export function addDays(d: string, n: number): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "14 Dec 2026". */
export function fmtDay(d: string | null | undefined): string {
  if (!d) return "—";
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return `${String(day).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}

// ── Reminder timing (0075: Settings → Assets reminders) ─────────────────────
/** When the Assets reminders go out: hour (IST, 0–23) and days after clock_start. */
export type AssetTiming = { remindHour: number; remindDays: number; escalateDays: number };
/** The 0074 behaviour and the 0075 seed row. */
export const DEFAULT_TIMING: AssetTiming = { remindHour: 10, remindDays: 1, escalateDays: 2 };
export const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
/** 10 → "10:00 AM", 0 → "12:00 AM", 13 → "1:00 PM". */
export function hourLabel(h: number): string {
  return `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
}
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return (h || 0) * 60 + (m || 0); };
/** Is h:00 IST inside the Teams quiet hours? Same rule as inQuietWindow() and the database's asset_hour_in_quiet(). */
export function hourInQuiet(h: number, quietStart: string, quietEnd: string): boolean {
  const m = h * 60, a = toMin(quietStart), b = toMin(quietEnd);
  if (a === b) return false;
  return a < b ? m >= a && m < b : m >= a || m < b;
}
/** The first problem with a setting, in the words the database uses; null when fine. */
export function timingProblem(t: AssetTiming, quietStart: string, quietEnd: string): string | null {
  if (!Number.isInteger(t.remindHour) || t.remindHour < 0 || t.remindHour > 23) return "Pick a reminder time.";
  if (!Number.isInteger(t.remindDays) || t.remindDays < 1 || t.remindDays > 7) return "Remind after must be 1 to 7 days.";
  if (!Number.isInteger(t.escalateDays) || t.escalateDays < 2 || t.escalateDays > 14) return "Escalate after must be 2 to 14 days.";
  if (t.escalateDays <= t.remindDays) return "Escalation must be after the reminder.";
  if (hourInQuiet(t.remindHour, quietStart, quietEnd)) return "That hour is inside quiet hours.";
  return null;
}
/** "10:00 AM, remind after 1 day, escalate after 2 days" (History). */
export function describeTiming(t: AssetTiming): string {
  return `${hourLabel(t.remindHour)}, remind after ${days(t.remindDays)}, escalate after ${days(t.escalateDays)}`;
}
/** "20 Dec". */
export function fmtShortDay(d: string): string {
  return fmtDay(d).slice(0, 6);
}
/** Preview under the settings form, for a dispatch expected on `expected`. */
export function timingPreview(t: AssetTiming, expected: string): string {
  const at = hourLabel(t.remindHour);
  return `Expected ${fmtShortDay(expected)} → reminder ${fmtShortDay(addDays(expected, t.remindDays))} at ${at}, escalation ${fmtShortDay(addDays(expected, t.escalateDays))} at ${at}. After a send back, the same days count from the send-back date.`;
}

// ── Status ───────────────────────────────────────────────────────────────────
/** The status people see. open/sentback count days from clock_start (IST):
 *  ≤ remindDays → Not submitted, > remindDays → Due, > escalateDays → Overdue (sent back always shows "Sent back"). */
export function shownStatus(d: Pick<Dispatch, "status" | "clock_start">, today = istToday(), t: AssetTiming = DEFAULT_TIMING): ShownStatus {
  if (d.status === "submitted") return "submitted";
  if (d.status === "approved") return "approved";
  if (d.status === "cancelled") return "cancelled";
  if (d.status === "sentback") return "sentback";
  const late = daysBetween(d.clock_start, today);
  if (late > t.escalateDays) return "overdue";
  if (late > t.remindDays) return "due";
  return "not_submitted";
}
/** Overdue card: open or sent back, more than escalateDays past clock_start. */
export function isOverdue(d: Pick<Dispatch, "status" | "clock_start">, today = istToday(), t: AssetTiming = DEFAULT_TIMING): boolean {
  return (d.status === "open" || d.status === "sentback") && daysBetween(d.clock_start, today) > t.escalateDays;
}
export const isWaiting = (d: Pick<Dispatch, "status">) => d.status === "open" || d.status === "sentback";
/** "Due date" shown in lists = clock_start + remindDays (the reminder day). */
export const dueDate = (d: Pick<Dispatch, "clock_start">, t: AssetTiming = DEFAULT_TIMING) => addDays(d.clock_start, t.remindDays);
/** The day PM and COS are tagged = clock_start + escalateDays. */
export const escalationDate = (d: Pick<Dispatch, "clock_start">, t: AssetTiming = DEFAULT_TIMING) => addDays(d.clock_start, t.escalateDays);

// ── Text ─────────────────────────────────────────────────────────────────────
/** "2 × Camera, 10 × Trophies". */
export function itemsSummary(items: Pick<AssetItem, "qty" | "name">[]): string {
  return items.map((i) => `${i.qty} × ${i.name}`).join(", ");
}
/** "Sent 2 · Camera · Tag NW-CAM-020 · S/N 123 · New". */
export function itemMeta(i: Pick<AssetItem, "qty" | "category" | "asset_tag" | "serial" | "condition">): string {
  return [`Sent ${i.qty}`, i.category, i.asset_tag && `Tag ${i.asset_tag}`, i.serial && `S/N ${i.serial}`, i.condition].filter(Boolean).join(" · ");
}

/** Slot shown next to a receiver: POC (BOA / PMA with "receive reminders" on — the POC 1 / POC 2 of the POC tab;
 *  PingBoard doesn't store which one is 1 and which is 2), PM, COS, otherwise the designation. */
export function slotOf(r: Pick<Receiver, "designation" | "receive_reminders">): string {
  const d = (r.designation ?? "").trim().toUpperCase();
  if (d === "PM" || d === "COS") return d;
  if ((d.startsWith("BOA") || d === "PMA") && r.receive_reminders) return "POC";
  return (r.designation ?? "").trim() || "Staff";
}
export const isPoc = (r: Pick<Receiver, "designation" | "receive_reminders">) => slotOf(r) === "POC";
const SLOT_ORDER: Record<string, number> = { POC: 0, PM: 1, COS: 2 };
export function sortReceivers<T extends Pick<Receiver, "designation" | "receive_reminders" | "name">>(list: T[]): T[] {
  return [...list].sort((a, b) => (SLOT_ORDER[slotOf(a)] ?? 3) - (SLOT_ORDER[slotOf(b)] ?? 3) || a.name.localeCompare(b.name));
}

// ── Acknowledgement per item ────────────────────────────────────────────────
export type AckFilter = "received" | "damaged" | "missing" | "short" | "none";
export const ACK_FILTER_LABEL: Record<AckFilter, string> = {
  received: "Received", damaged: "Damaged", missing: "Not received", short: "Short", none: "Not confirmed yet",
};
export function ackLabel(a: AssetAck | undefined): string {
  return a ? OUTCOME_LABEL[a.outcome] : "Not confirmed yet";
}
export const shortBy = (item: Pick<AssetItem, "qty">, a: AssetAck | undefined) =>
  a && a.outcome !== "missing" && a.qty_received < item.qty ? item.qty - a.qty_received : 0;
/** Does any item match the acknowledgement filter? */
export function matchesAck(items: AssetItem[], acks: Map<string, AssetAck>, f: AckFilter): boolean {
  return items.some((i) => {
    const a = acks.get(i.id);
    if (f === "none") return !a;
    if (f === "short") return shortBy(i, a) > 0;
    return a?.outcome === f;
  });
}
/** Lines for "New dispatch for missing items": not received, or short (qty = sent − received). */
export function missingLines(items: AssetItem[], acks: Map<string, AssetAck>) {
  return items.flatMap((i) => {
    const a = acks.get(i.id);
    if (!a) return [];
    const qty = a.outcome === "missing" ? i.qty : shortBy(i, a);
    return qty > 0 ? [{ name: i.name, category: i.category, asset_tag: i.asset_tag, serial: i.serial, qty, condition: i.condition, remarks: i.remarks }] : [];
  });
}

// ── Form lines ───────────────────────────────────────────────────────────────
/** match (0078): "" = not chosen yet, NO_STUDENTS = "No students for this product", otherwise a list product.
 *  onlyNew = only students not on an earlier dispatch; auto = set by auto-match (re-matched when the name changes). */
export type ItemLine = {
  key: string; name: string; category: string; asset_tag: string; serial: string; qty: string; condition: Condition; remarks: string;
  match: string; onlyNew: boolean; auto: boolean;
};
export const NO_STUDENTS = "\u0000none";
export const isBlankLine = (l: ItemLine) => ![l.name, l.category, l.asset_tag, l.serial, l.remarks].some((x) => x.trim());

/** "Split into N units": N lines of qty 1. A tag ending in a number counts up keeping its width
 *  (NW-CAM-020 → -021, -022); otherwise -1, -2… is appended. The serial stays only on the first. */
export function splitLine(l: ItemLine, newKey: () => string): ItemLine[] {
  const n = Math.max(1, Math.floor(Number(l.qty) || 1));
  const tag = l.asset_tag.trim();
  const m = tag.match(/^(.*?)(\d+)$/);
  return Array.from({ length: n }, (_, i) => ({
    ...l,
    key: i === 0 ? l.key : newKey(),
    qty: "1",
    serial: i === 0 ? l.serial : "",
    // one line per list product: the extra units carry no students
    match: i === 0 ? l.match : l.match ? NO_STUDENTS : "",
    auto: i === 0 ? l.auto : false,
    asset_tag: !tag ? "" : m ? `${m[1]}${String(Number(m[2]) + i).padStart(m[2].length, "0")}` : `${tag}-${i + 1}`,
  }));
}

export const STUDENTS_NEEDED = 'Pick a student list, or tick "No students for this dispatch".';
export const NOTHING_MATCHED = 'No product is matched to the list. Match one, or tick "No students for this dispatch".';
export const chooseFor = (name: string) => `Choose students for ${name}: a product from the list, or "No students for this product".`;

/** The students part of the form (0078): what's wrong, and where to show the red outline (the box, or lines). */
export function studentProblem(f: { listId: string; noStudents: boolean; items: ItemLine[] }): { message: string; box: boolean; lines: string[] } | null {
  if (f.noStudents) return null;
  if (!f.listId) return { message: STUDENTS_NEEDED, box: true, lines: [] };
  const lines = f.items.filter((l) => !isBlankLine(l));
  const unset = lines.filter((l) => !l.match);
  if (unset.length) return { message: chooseFor(unset[0].name.trim()), box: false, lines: unset.map((l) => l.key) };
  if (!lines.some((l) => l.match !== NO_STUDENTS)) return { message: NOTHING_MATCHED, box: true, lines: [] };
  return null;
}

/** The first problem with a dispatch form, in the order the spec lists them (null = ok). Last: the students
 *  (a saved list with every line matched, or "No students for this dispatch" — 0078). */
export function formProblem(f: {
  university_id: string; receivers: string[]; courier: string; expected_delivery: string; dispatch_date: string; items: ItemLine[];
  listId: string; noStudents: boolean;
}): string | null {
  if (!f.university_id) return "Choose the university.";
  if (!f.receivers.length) return "Tick at least one person to receive it.";
  if (!f.courier.trim()) return "Add the courier.";
  if (!f.expected_delivery) return "Add the expected delivery date.";
  if (!f.dispatch_date) return "Add the dispatch date.";
  const lines = f.items.filter((l) => !isBlankLine(l));
  if (!lines.length) return "Add at least one product.";
  for (const l of lines) {
    if (!l.name.trim()) return "Add a product name for every product line.";
    if (!l.category.trim()) return `Add a category for ${l.name.trim()}.`;
    const q = Number(l.qty);
    if (!Number.isInteger(q) || q < 1) return `Quantity for ${l.name.trim()} must be 1 or more.`;
  }
  return studentProblem(f)?.message ?? null;
}

/** Items line summary (0076): "2 · 118 of 120 received · 1 damaged or missing", or "2 · not confirmed yet". */
export function itemsLine(items: Pick<AssetItem, "id" | "qty">[], acks: Map<string, AssetAck>, confirmed: boolean): string {
  const n = items.length;
  if (!confirmed || !items.some((i) => acks.has(i.id))) return `${n} · not confirmed yet`;
  const sent = items.reduce((t, i) => t + i.qty, 0);
  const got = items.reduce((t, i) => t + (acks.get(i.id)?.qty_received ?? 0), 0);
  const bad = items.filter((i) => { const o = acks.get(i.id)?.outcome; return o === "damaged" || o === "missing"; }).length;
  return `${n} · ${got.toLocaleString("en-IN")} of ${sent.toLocaleString("en-IN")} received${bad ? ` · ${bad} damaged or missing` : ""}`;
}
/** The university has confirmed at least once, so item outcomes are shown and students can be marked. */
export const hasConfirmed = (d: Pick<Dispatch, "status">) => d.status === "submitted" || d.status === "sentback" || d.status === "approved";

/** Tracking URL: only http(s), anything else dropped (the database does the same). */
export const cleanTrackingUrl = (u: string | null | undefined) => {
  const v = (u ?? "").trim();
  return /^https?:\/\/\S+$/i.test(v) ? v : null;
};

// ── Staff acknowledgement form ──────────────────────────────────────────────
export type AckDraft = { outcome: Outcome | ""; qty: string; photos: string[] };
/** Missing / invalid fields, as labels ("Camera: choose an outcome"), and the item ids with problems. */
export function ackProblems(items: AssetItem[], drafts: Record<string, AckDraft>, note: string): { list: string[]; bad: Set<string>; noteBad: boolean } {
  const list: string[] = [];
  const bad = new Set<string>();
  for (const i of items) {
    const d = drafts[i.id];
    if (!d?.outcome) { list.push(`${i.name}: Received / Damaged / Not received`); bad.add(i.id); continue; }
    if (d.outcome === "missing") continue;
    const q = Number(d.qty);
    if (!Number.isInteger(q) || q < 1 || q > i.qty) { list.push(`${i.name}: qty received (1 to ${i.qty})`); bad.add(i.id); }
    if (!d.photos.length) { list.push(`${i.name}: at least one photo`); bad.add(i.id); }
  }
  const noteBad = !note.trim();
  if (noteBad) list.push("Remarks");
  return { list, bad, noteBad };
}

// ── Admin list filters ──────────────────────────────────────────────────────
export type StatFilter = "all" | "not_submitted" | "overdue" | "submitted" | "sentback" | "approved" | "cancelled";
export const STAT_CARDS: { key: StatFilter; label: string; tone: string }[] = [
  { key: "all", label: "All dispatches", tone: "ink" },
  { key: "not_submitted", label: "Not submitted", tone: "amber" },
  { key: "overdue", label: "Overdue", tone: "red" },
  { key: "submitted", label: "Awaiting approval", tone: "blue" },
  { key: "sentback", label: "Sent back", tone: "red" },
  { key: "approved", label: "Approved", tone: "green" },
  { key: "cancelled", label: "Cancelled", tone: "muted" },
];
export function inStat(d: Pick<Dispatch, "status" | "clock_start">, k: StatFilter, today = istToday(), t: AssetTiming = DEFAULT_TIMING): boolean {
  switch (k) {
    case "all": return true;
    case "not_submitted": return d.status === "open";
    case "overdue": return isOverdue(d, today, t);
    default: return d.status === k;
  }
}

export type Filters = {
  q: string; mine: boolean; uni: string; cat: string; product: string; staff: string; from: string; to: string; ack: AckFilter | "";
};
export type Row = {
  d: Dispatch; universityName: string; raiser: string; items: AssetItem[]; acks: Map<string, AssetAck>; receivers: Receiver[];
};
export function matchesFilters(r: Row, f: Filters, me: string): boolean {
  if (f.mine && r.d.created_by !== me) return false;
  if (f.uni && r.d.university_id !== f.uni) return false;
  if (f.cat && !r.items.some((i) => i.category === f.cat)) return false;
  if (f.product && !r.items.some((i) => i.name === f.product)) return false;
  if (f.staff && !r.receivers.some((x) => x.boa_id === f.staff)) return false;
  if (f.from && r.d.dispatch_date < f.from) return false;
  if (f.to && r.d.dispatch_date > f.to) return false;
  if (f.ack && !matchesAck(r.items, r.acks, f.ack)) return false;
  const q = f.q.trim().toLowerCase();
  if (q) {
    const hay = [
      r.d.code, r.universityName, r.d.courier, r.d.tracking_id, r.d.event_name,
      ...r.receivers.map((x) => x.name), ...r.items.flatMap((i) => [i.name, i.asset_tag, i.serial]),
    ].filter(Boolean).join("\n").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
