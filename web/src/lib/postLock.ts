// PB-02 (0063 / 0064 / 0073): a post's content (since 0073 every field except university and team) can be edited
// only while it is pending and its publish time is MORE than 30 minutes away. Deleting is not time-locked. Fixed — the database enforces the same rule
// (post_lock_reason, tasks_content_guard). This copy only decides what the pages show; the server actions and
// the database refuse on their own.

export const LOCK_MINUTES = 30;
export const LOCKED_SOON = "Locked: less than 30 minutes to publish";
export const LOCKED_DONE = "Locked: published / blocked";
export const LOCKED_IN_PROGRESS = "Locked: in progress";
export const PUBLISH_TOO_SOON = "Pick a publish time at least 30 minutes from now.";
export const NO_CHANNEL = "Pick at least one channel.";

/** Why the post is locked for editing, or null when it can still be edited. */
export function lockReason(status: string, publishAt: string | null | undefined, nowMs = Date.now()): string | null {
  if (status === "in_progress") return LOCKED_IN_PROGRESS;
  if (status !== "pending") return LOCKED_DONE;
  if (publishAt && Date.parse(publishAt) <= nowMs + LOCK_MINUTES * 60_000) return LOCKED_SOON;
  return null;
}

/** A NEW publish time must be more than 30 minutes away (single edit, Edit all; + New is not affected, 0073).
 *  A changed publish time can't be cleared either — callers treat null as too soon. */
export function isTooSoon(iso: string | null | undefined, nowMs = Date.now()): boolean {
  if (!iso) return false;
  return Date.parse(iso) <= nowMs + LOCK_MINUTES * 60_000;
}

/** The database's lock refusal (SQLSTATE PB030) → its own message ("Locked: … This post can't be edited."). */
export function isLockError(e: { code?: string } | null | undefined): boolean {
  return e?.code === "PB030";
}
