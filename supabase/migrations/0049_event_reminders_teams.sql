-- ============================================================================
-- 0049_event_reminders_teams.sql — event-report reminders (Admin → Events →
-- Report reminders) are delivered by Teams instead of WhatsApp.
--
-- Unchanged: the daily 10:00 IST queue (after X / escalate after Y / look back Z
-- days), the recipients, one row per (event, stage, person), the stop rule
-- (report complete), and the 24 h expiry of queued rows. WhatsApp stays off and
-- untouched (claim_event_nudges is left as it is).
-- New:
--  • teams_cards: kind 'event' + event_id + event_stage (due | overdue | manual).
--  • event_nudges.teams_card_id: which card delivered the reminder.
--  • claim_teams_event_nudges(): claims whole (event, stage) groups — one card per
--    event per stage — only while Teams is switched on; releases stuck rows after
--    5 min; expires queued rows older than 24 h (as WhatsApp did).
--  • pingboard-teams-send also wakes up for queued report reminders.
--  • The 17 rows queued while delivery was WhatsApp (never switched on, 9–28 Nov)
--    are retired as skipped, so they can't all go out at once.
-- Apply BEFORE deploying the code (the current code ignores all of this).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0049.sql
-- ============================================================================

-- ── Card log ────────────────────────────────────────────────────────────────
alter table public.teams_cards drop constraint teams_cards_kind_check;
alter table public.teams_cards add constraint teams_cards_kind_check check (kind in ('reminder', 'test', 'event'));
alter table public.teams_cards add column event_id uuid references public.events(id) on delete set null;
alter table public.teams_cards add column event_stage text check (event_stage in ('due', 'overdue', 'manual'));
alter table public.teams_cards add constraint teams_cards_event_shape check (
  (kind = 'event') = (event_stage is not null)
);

alter table public.event_nudges add column teams_card_id uuid references public.teams_cards(id) on delete set null;
alter table public.event_nudges alter column channel set default 'teams';

-- ── Retire what was queued for WhatsApp (never sent) ────────────────────────
update public.event_nudges
   set status = 'skipped', claimed_at = null,
       error = 'Not sent — queued while report reminders went by WhatsApp (never switched on); retired when they moved to Teams'
 where status in ('queued', 'sending');

-- ── Claim queued report reminders as (event, stage) groups ──────────────────
create function public.claim_teams_event_nudges(p_limit_groups int default 20, p_max_age_hours int default 24)
returns setof public.event_nudges
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- Never claim anything while Teams is switched off.
  if not exists (select 1 from app_settings where id = 1 and teams_enabled) then
    return;
  end if;

  -- A worker died mid-send: release after 5 min.
  update event_nudges set status = 'queued', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '5 minutes';

  -- Same expiry as WhatsApp: not sent within 24 h of being queued → skipped.
  update event_nudges
     set status = 'skipped', error = 'Expired — not sent within ' || p_max_age_hours || ' h of being queued', claimed_at = null
   where status = 'queued' and created_at < now() - make_interval(hours => p_max_age_hours);

  return query
  update event_nudges n
     set status = 'sending', attempts = n.attempts + 1, claimed_at = now(), channel = 'teams'
    from (
      select q.id from event_nudges q
       where q.status = 'queued'
         and (q.event_id, q.stage) in (
           select g.event_id, g.stage from event_nudges g
            where g.status = 'queued'
            group by g.event_id, g.stage
            order by min(g.created_at)
            limit p_limit_groups)
       for update skip locked
    ) due
   where n.id = due.id
  returning n.*;
end $$;

revoke all on function public.claim_teams_event_nudges(int, int) from public, anon, authenticated;
grant execute on function public.claim_teams_event_nudges(int, int) to service_role;

-- ── Wake the Teams sender for report reminders too ──────────────────────────
select cron.unschedule(jobid) from cron.job where jobname = 'pingboard-teams-send';
select cron.schedule(
  'pingboard-teams-send',
  '* * * * *',
  $cron$
  select net.http_get(
    url := 'https://communication-query-tracker.vercel.app/api/cron/send-teams',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'pingboard_cron_secret'
      )
    ),
    timeout_milliseconds := 60000
  )
  where exists (select 1 from app_settings where id = 1 and teams_enabled)
    and (
      exists (select 1 from reminder_jobs where status = 'pending' and fire_at <= now())
      or exists (select 1 from reminder_jobs where status = 'sending' and claimed_at < now() - interval '5 minutes')
      or exists (select 1 from event_nudges where status = 'queued')
      or exists (select 1 from event_nudges where status = 'sending' and claimed_at < now() - interval '5 minutes')
    );
  $cron$
);
