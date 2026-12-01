-- ============================================================================
-- 0052_remove_post_send_now.sql — the post "Send reminder now" is removed.
-- The button, the server action (sendReminderNow) and the card on the post page
-- are gone from the code; this closes the database side, so it can't be called
-- directly through the API either: enqueue_manual_reminder() keeps working for the
-- database owner only (nothing in the app calls it any more).
-- Old Send-now reminder rows (offset 0) stay as history; the sender still reads them.
-- The event "Send report reminder now" is unrelated and unchanged (full admins only).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0052.sql
-- ============================================================================

revoke all on function public.enqueue_manual_reminder(uuid) from public, anon, authenticated, service_role;
