// PB-02 (0063 / 0064 / 0066): a post's MESSAGE (the only field editable after creation, 0066) can be edited only
// while it is pending and its publish time is MORE than 30 minutes away. Deleting is not time-locked. Fixed — the database enforces the same rule
// (post_lock_reason, tasks_content_guard). This copy only decides what the pages show; the server actions and
// the database refuse on their own.

export const LOCK_MINUTES = 30;
export const LOCKED_SOON = "Locked: less than 30 minutes to publish";
export const LOCKED_DONE = "Locked: published / blocked";
export const LOCKED_IN_PROGRESS = "Locked: in progress";

/** Why the post is locked for editing, or null when it can still be edited. */
export function lockReason(status: string, publishAt: string | null | undefined, nowMs = Date.now()): string | null {
  if (status === "in_progress") return LOCKED_IN_PROGRESS;
  if (status !== "pending") return LOCKED_DONE;
  if (publishAt && Date.parse(publishAt) <= nowMs + LOCK_MINUTES * 60_000) return LOCKED_SOON;
  return null;
}

/** The database's lock refusal (SQLSTATE PB030) → its own message ("Locked: … This post can't be edited."). */
export function isLockError(e: { code?: string } | null | undefined): boolean {
  return e?.code === "PB030";
}
