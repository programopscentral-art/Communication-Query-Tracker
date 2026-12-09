// PB-02 (0063): a post's CONTENT can be edited or deleted only while it is pending and its publish time is
// MORE than 30 minutes away. Fixed — the database enforces the same rule (post_lock_reason, tasks_content_guard).
// This copy only decides what the pages show; the server actions and the database refuse on their own.

export const LOCK_MINUTES = 30;
export const LOCKED_SOON = "Locked: less than 30 minutes to publish";
export const LOCKED_DONE = "Locked: published / blocked";

/** Why the post is locked, or null when it can still be edited / deleted. */
export function lockReason(status: string, publishAt: string | null | undefined, nowMs = Date.now()): string | null {
  if (status !== "pending") return LOCKED_DONE;
  if (publishAt && Date.parse(publishAt) <= nowMs + LOCK_MINUTES * 60_000) return LOCKED_SOON;
  return null;
}

/** The database's lock refusal (SQLSTATE PB030) → its own message ("Locked: … This post can't be edited."). */
export function isLockError(e: { code?: string } | null | undefined): boolean {
  return e?.code === "PB030";
}
