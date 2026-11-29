-- ============================================================================
-- 0044_reminder_steps.sql — configurable reminder schedule with pre- AND
-- post-publish steps, replacing the fixed 15/10-minute reminders.
--
--  • reminder_steps: exactly 4 steps (Heads-up, Last call, Follow-up,
--    Escalation). Each: on/off, minutes, before/after publish (fixed per step),
--    which roles are tagged (BOA / PMA / PM / COS), "only staff with receive
--    reminders on", card heading + message. Full admins edit (save_reminder_steps),
--    every signed-in user can read (the board shows the schedule).
--  • reminder_jobs.offset_min is now SIGNED: + before publish, − after, 0 = Send now
--    (fire_at = publish_at − offset, as before). reminder_jobs.step + teams_cards.step
--    record which step a reminder/card belongs to.
--  • generate_reminder_jobs builds one reminder per (switched-on step × person):
--      - only while the post's status is 'pending' — any other status (published,
--        blocked, restricted, in progress) cancels the remaining steps;
--      - a step whose time is already more than teams_max_late_min in the past
--        when the post is (re)built is NOT created (a post entered 20 min before
--        publish gets no Heads-up but still gets the later steps);
--      - people = active staff of the post's university whose designation maps to
--        one of the step's roles (staff_role: anything starting "BOA" = BOA), team
--        scope + date window as before, and — if the step says so — "receive
--        reminders" ticked. Escalation ignores the tick by default.
--      - the per-university "Reminder timing" (reminder_prefs) and per-post offsets
--        are no longer used (kept untouched for the rollback).
--  • Staff/assignment changes and schedule edits rebuild reminders for pending
--    posts up to 13 h after publish (max 720 min + 60 min lateness), not only
--    future ones, so after-publish steps pick up staff changes.
--  • Send now (enqueue_manual_reminder, offset 0) is unchanged.
--  • reminder_job_details: `step` appended at the end (security_invoker kept on).
--
-- Backfill (data): pending automatic reminders of posts that are no longer
-- 'pending' are cancelled, and pending posts published within the last 13 h or
-- later are rebuilt under the new steps (old 10-min reminders removed, old 15-min
-- ones become "Last call"). Sent/skipped reminders are never touched.
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0044.sql
-- ============================================================================

-- ── The schedule ─────────────────────────────────────────────────────────────
create table if not exists reminder_steps (
  key         text primary key check (key in ('heads_up', 'last_call', 'follow_up', 'escalation')),
  position    smallint not null unique,
  label       text not null,
  timing      text not null check (timing in ('before', 'after')),
  enabled     boolean not null default true,
  minutes     int not null check (minutes between 1 and 720),
  offset_min  int generated always as (case when timing = 'before' then minutes else -minutes end) stored,
  roles       text[] not null check (cardinality(roles) between 1 and 4 and roles <@ array['BOA', 'PMA', 'PM', 'COS']),
  only_ticked boolean not null default true,
  heading     text not null check (char_length(btrim(heading)) between 1 and 120),
  message     text not null check (char_length(btrim(message)) between 1 and 500),
  updated_by  text,
  updated_at  timestamptz not null default now(),
  -- before/after is part of what a step IS; only the minutes change.
  constraint reminder_steps_fixed_timing check ((key in ('heads_up', 'last_call')) = (timing = 'before'))
);

insert into reminder_steps (key, position, label, timing, enabled, minutes, roles, only_ticked, heading, message) values
  ('heads_up',   1, 'Heads-up',   'before', true, 60, array['BOA'], true,
   '⏰ Heads-up: a post is coming up',
   'please get this post ready and publish it on time, then mark it done in PingBoard.'),
  ('last_call',  2, 'Last call',  'before', true, 15, array['BOA'], true,
   '⏰ Last call: publish time is near',
   'please publish this on time and mark it done in PingBoard.'),
  ('follow_up',  3, 'Follow-up',  'after',  true, 15, array['BOA'], true,
   '🔔 Follow-up: is this post published?',
   'this post is still pending in PingBoard. If it''s done, please update its status in PingBoard now (Published, Blocked or Restricted).'),
  ('escalation', 4, 'Escalation', 'after',  true, 30, array['PMA', 'PM', 'COS'], false,
   '🚨 Escalation: post still pending',
   'this post is still pending in PingBoard after its publish time. Please check with the university team and make sure the post is published and its status updated.')
on conflict (key) do nothing;

alter table reminder_steps enable row level security;
drop policy if exists reminder_steps_read on reminder_steps;
create policy reminder_steps_read on reminder_steps for select using ((select auth.uid()) is not null);
drop policy if exists reminder_steps_admin_update on reminder_steps;
create policy reminder_steps_admin_update on reminder_steps for update using ((select is_admin())) with check ((select is_admin()));
-- No insert/delete policy: the 4 rows are fixed.
revoke all on reminder_steps from anon;
revoke insert, delete, truncate on reminder_steps from authenticated;

-- ── Which step a reminder / card belongs to ──────────────────────────────────
alter table reminder_jobs add column if not exists step text;
alter table reminder_jobs drop constraint if exists reminder_jobs_step_check;
alter table reminder_jobs add constraint reminder_jobs_step_check
  check (step in ('heads_up', 'last_call', 'follow_up', 'escalation'));
alter table teams_cards add column if not exists step text;

-- ── Role from designation ("BOA", "BOA -Student Engagement", "BOA-1" … = BOA) ─
create or replace function public.staff_role(p_designation text)
returns text language sql immutable set search_path = public as $$
  select case
    when upper(btrim(coalesce(p_designation, ''))) like 'BOA%' then 'BOA'
    when upper(btrim(coalesce(p_designation, ''))) in ('PMA', 'PM', 'COS') then upper(btrim(p_designation))
  end
$$;

-- ── Who a step tags for a post ───────────────────────────────────────────────
create or replace function public.step_recipients(p_task tasks, p_roles text[], p_only_ticked boolean)
returns table (boa_id uuid) language sql stable security definer set search_path = public as $$
  select distinct b.id
  from university_boas ub
  join boas b on b.id = ub.boa_id
  where ub.university_id = p_task.university_id
    and b.active
    and staff_role(b.designation) = any (p_roles)
    and (not p_only_ticked or ub.receive_reminders)
    and (ub.team_scope = '' or ub.team_scope = coalesce(p_task.team, ''))
    and (ub.effective_from is null or ub.effective_from <= current_date)
    and (ub.effective_to   is null or ub.effective_to   >= current_date)
$$;

-- ── (Re)build one post's reminders from the schedule ─────────────────────────
create or replace function public.generate_reminder_jobs(p_task_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  t            tasks;
  reminders_on boolean;
  max_late     int;
begin
  select * into t from tasks where id = p_task_id;
  if not found then return; end if;

  select reminders_enabled, coalesce(teams_max_late_min, 5) into reminders_on, max_late
    from app_settings where id = 1;

  -- Off, unscheduled, or no longer pending → stop every remaining automatic step
  -- (Send now rows, offset 0, are left alone).
  if not coalesce(reminders_on, true) or t.publish_at is null or t.execution_status <> 'pending' then
    update reminder_jobs set status = 'cancelled'
     where task_id = p_task_id and status = 'pending' and offset_min <> 0;
    return;
  end if;

  -- One reminder per switched-on step × person. Steps already more than max_late
  -- minutes in the past are not created. Revives cancelled/skipped ones only if
  -- their (new) time is still ahead; sent ones are never re-sent.
  insert into reminder_jobs (task_id, boa_id, offset_min, fire_at, status, step)
  select p_task_id, r.boa_id, s.offset_min, t.publish_at - make_interval(mins => s.offset_min), 'pending', s.key
  from reminder_steps s
  cross join lateral step_recipients(t, s.roles, s.only_ticked) r
  where s.enabled
    and t.publish_at - make_interval(mins => s.offset_min) >= now() - make_interval(mins => max_late)
  on conflict (task_id, boa_id, offset_min) do update
    set fire_at     = excluded.fire_at,
        step        = excluded.step,
        status      = 'pending',
        attempts    = 0,
        claimed_at  = null,
        error       = null,
        skip_reason = null
    where reminder_jobs.status = 'pending'
       or (reminder_jobs.status in ('cancelled', 'skipped') and excluded.fire_at > now());

  -- Drop pending automatic reminders no step wants any more (step switched off,
  -- minutes changed, person no longer matches).
  delete from reminder_jobs j
  where j.task_id = p_task_id
    and j.status = 'pending'
    and j.offset_min <> 0
    and not exists (
      select 1 from reminder_steps s
      cross join lateral step_recipients(t, s.roles, s.only_ticked) r
      where s.enabled and s.offset_min = j.offset_min and r.boa_id = j.boa_id);
end $$;

-- ── Rebuild a university's pending posts (staff / assignment changes) ────────
-- Includes posts whose publish time passed up to 13 h ago (after-publish steps).
create or replace function public.regen_reminders_for_university(p_uni uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select id from tasks
    where university_id = p_uni
      and execution_status = 'pending'
      and publish_at is not null
      and publish_at > now() - interval '13 hours'
  loop
    perform generate_reminder_jobs(r.id);
  end loop;
end $$;

-- ── Schedule edits: one check + one rebuild per save ─────────────────────────
create or replace function public.reminder_steps_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dup text;
  r   record;
begin
  -- Two switched-on steps can't fire at the same moment (they'd share a slot).
  select string_agg(label, ' and ' order by position) into dup
    from reminder_steps
   where enabled and offset_min in (select offset_min from reminder_steps where enabled group by 1 having count(*) > 1);
  if dup is not null then
    raise exception '% are at the same time — give them different minutes.', dup using errcode = '23514';
  end if;

  for r in
    select id from tasks
    where execution_status = 'pending'
      and publish_at is not null
      and publish_at > now() - interval '13 hours'
  loop
    perform generate_reminder_jobs(r.id);
  end loop;
  return null;
end $$;

drop trigger if exists reminder_steps_changed_trg on reminder_steps;
create trigger reminder_steps_changed_trg
  after update on reminder_steps
  for each statement execute function reminder_steps_changed();

-- Save all 4 steps in ONE statement (so swapping two steps' minutes works and the
-- rebuild runs once). Full admins only.
create or replace function public.save_reminder_steps(p_steps jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  who text;
  n   int;
begin
  if not is_admin() then
    raise exception 'Only full admins can change the reminder schedule.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) <> 4 then
    raise exception 'Send all 4 steps.' using errcode = '22023';
  end if;
  select email into who from app_users where id = auth.uid();

  update reminder_steps s
     set enabled     = x.enabled,
         minutes     = x.minutes,
         roles       = x.roles,
         only_ticked = x.only_ticked,
         heading     = btrim(x.heading),
         message     = btrim(x.message),
         updated_by  = who,
         updated_at  = now()
    from jsonb_to_recordset(p_steps) as x(key text, enabled boolean, minutes int, roles text[], only_ticked boolean, heading text, message text)
   where s.key = x.key;
  get diagnostics n = row_count;
  if n <> 4 then
    raise exception 'Expected 4 steps, saved %.', n using errcode = '22023';
  end if;
end $$;

-- ── Reminder log view: step appended at the end ──────────────────────────────
create or replace view reminder_job_details with (security_invoker = on) as
  select r.id as job_id, r.boa_id, r.offset_min, r.attempts, r.status, r.fire_at, r.sent_at,
         b.whatsapp_e164, b.name as boa_name, b.preferred_language,
         u.name as university_name, u.code as university_code, u.timezone,
         t.id as task_id, t.team, t.update_type, t.category, t.priority,
         t.channel, t.content_type, t.target_audience, t.message_content,
         t.poster_drive_link, t.publish_at, t.special_instructions,
         t.execution_status,
         r.skip_reason, r.error, r.delivery_status, r.wa_message_id,
         r.sent_via, r.teams_card_id,
         r.step
  from reminder_jobs r
  join boas b on b.id = r.boa_id
  join tasks t on t.id = r.task_id
  join universities u on u.id = t.university_id;

-- ── Permissions ──────────────────────────────────────────────────────────────
revoke execute on function public.step_recipients(tasks, text[], boolean) from public, anon, authenticated;
grant  execute on function public.step_recipients(tasks, text[], boolean) to service_role;
revoke execute on function public.reminder_steps_changed()                from public, anon, authenticated;
revoke execute on function public.save_reminder_steps(jsonb)              from public, anon;
grant  execute on function public.save_reminder_steps(jsonb)              to authenticated, service_role;
-- generate_reminder_jobs / regen_reminders_for_university keep their grants
-- (service_role only, from 0031); CREATE OR REPLACE preserves them.

-- ── Backfill ─────────────────────────────────────────────────────────────────
-- 1) Posts that are no longer pending (e.g. "in progress") stop their steps.
update reminder_jobs j set status = 'cancelled'
  from tasks t
 where t.id = j.task_id and j.status = 'pending' and j.offset_min <> 0 and t.execution_status <> 'pending';

-- 2) Rebuild pending posts under the new steps.
do $$
declare r record;
begin
  for r in
    select id from tasks
    where execution_status = 'pending' and publish_at is not null and publish_at > now() - interval '13 hours'
  loop
    perform generate_reminder_jobs(r.id);
  end loop;
end $$;
