// Reminder schedule (migration 0044) — pure helpers shared by Admin → Teams, the
// sender, the Reminders logs and the board. No database or network here.
//
// A post gets up to 4 steps. Each reminder row stores a SIGNED offset in
// `offset_min` (fire time = publish time − offset):
//   positive = minutes BEFORE publish, negative = minutes AFTER, 0 = "Send now".
// Which steps exist, their minutes, who is tagged and the card wording live in
// the `reminder_steps` table; the database re-checks every rule below.

export const STEP_KEYS = ["heads_up", "last_call", "follow_up", "escalation"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

export const ROLES = ["BOA", "PMA", "PM", "COS"] as const;
export type Role = (typeof ROLES)[number];

export type Timing = "before" | "after";

export type ReminderStep = {
  key: StepKey;
  position: number;
  label: string;
  timing: Timing; // fixed per step
  enabled: boolean;
  minutes: number;
  roles: Role[];
  only_ticked: boolean; // only staff with "receive reminders" on
  heading: string;
  message: string;
  updated_by?: string | null;
  updated_at?: string | null;
};

export const STEP_COLUMNS = "key, position, label, timing, enabled, minutes, roles, only_ticked, heading, message, updated_by, updated_at";

export const LIMITS = { minMinutes: 1, maxMinutes: 720, heading: 120, message: 500 } as const;

const LABEL: Record<StepKey, string> = {
  heads_up: "Heads-up",
  last_call: "Last call",
  follow_up: "Follow-up",
  escalation: "Escalation",
};

export const isStepKey = (v: unknown): v is StepKey => typeof v === "string" && (STEP_KEYS as readonly string[]).includes(v);

/** "Heads-up" etc.; null for Send now / reminders made before 0044. */
export function stepLabel(step: string | null | undefined): string | null {
  return isStepKey(step) ? LABEL[step] : null;
}

/** The signed offset a step uses: before → +minutes, after → −minutes. */
export const signedOffset = (timing: Timing, minutes: number) => (timing === "before" ? minutes : -minutes);

/** "15 min before" · "30 min after" · "sent manually". */
export function offsetText(offset: number): string {
  if (offset === 0) return "sent manually";
  return offset > 0 ? `${offset} min before` : `${-offset} min after`;
}

/** One line for logs: "Follow-up · 15 min after", or just "15 min before" for older reminders. */
export function reminderLabel(step: string | null | undefined, offset: number): string {
  const name = stepLabel(step);
  if (offset === 0) return "Send now";
  return name ? `${name} · ${offsetText(offset)}` : offsetText(offset);
}

/** Same rule as staff_role() in migration 0044: any designation starting with "BOA" counts as BOA. */
export function roleOf(designation: string | null | undefined): Role | null {
  const d = (designation ?? "").trim().toUpperCase();
  if (d.startsWith("BOA")) return "BOA";
  return d === "PMA" || d === "PM" || d === "COS" ? d : null;
}

/** "BOA" · "PMA, PM and COS". */
export function rolesText(roles: readonly string[]): string {
  const r = ROLES.filter((x) => roles.includes(x));
  if (r.length <= 1) return r.join("");
  return `${r.slice(0, -1).join(", ")} and ${r[r.length - 1]}`;
}

/** Plain sentence for the board / read-only views. */
export function scheduleSummary(steps: readonly ReminderStep[]): string {
  const on = [...steps].filter((s) => s.enabled).sort((a, b) => signedOffset(b.timing, b.minutes) - signedOffset(a.timing, a.minutes));
  if (!on.length) return "No automatic reminders are switched on.";
  return on.map((s) => `${s.label} ${s.minutes} min ${s.timing}`).join(" · ");
}

export type StepInput = Pick<ReminderStep, "key" | "enabled" | "minutes" | "roles" | "only_ticked" | "heading" | "message">;

/** Checks a full set of 4 steps before saving. Returns the first problem, or null. */
export function stepsProblem(input: readonly StepInput[], timings: Record<StepKey, Timing>): string | null {
  if (input.length !== STEP_KEYS.length || STEP_KEYS.some((k) => !input.some((s) => s.key === k))) return "All 4 steps must be sent.";
  for (const s of input) {
    const name = LABEL[s.key];
    if (!Number.isInteger(s.minutes) || s.minutes < LIMITS.minMinutes || s.minutes > LIMITS.maxMinutes)
      return `${name}: minutes must be a whole number from ${LIMITS.minMinutes} to ${LIMITS.maxMinutes}.`;
    if (!s.roles.length) return `${name}: tick at least one role to tag.`;
    if (s.roles.some((r) => !(ROLES as readonly string[]).includes(r))) return `${name}: unknown role.`;
    if (!s.heading.trim()) return `${name}: the card heading can't be empty.`;
    if (s.heading.length > LIMITS.heading) return `${name}: the card heading is too long (max ${LIMITS.heading} characters).`;
    if (!s.message.trim()) return `${name}: the card message can't be empty.`;
    if (s.message.length > LIMITS.message) return `${name}: the card message is too long (max ${LIMITS.message} characters).`;
  }
  const seen = new Map<number, string>();
  for (const s of input.filter((x) => x.enabled)) {
    const o = signedOffset(timings[s.key], s.minutes);
    if (seen.has(o)) return `${seen.get(o)} and ${LABEL[s.key]} are both at ${offsetText(o)} — give them different times.`;
    seen.set(o, LABEL[s.key]);
  }
  return null;
}
