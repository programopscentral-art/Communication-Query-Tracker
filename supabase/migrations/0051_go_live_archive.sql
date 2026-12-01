-- ============================================================================
-- 0051_go_live_archive.sql — "fresh start" for the SE team handover.
--
-- Go-live date (app_settings.go_live_date, 1 Dec 2026): every post and event dated
-- BEFORE it is ARCHIVED — never deleted, only hidden — by ONE shared rule in the
-- database, so every page, count, view, the ticker, exports and the Reminders log
-- leave archived rows out without any page-by-page filter.
--
--  • archived_tasks / archived_events: the archive marks (ids). Kept in their own
--    tables so archiving never writes to a post or event (no History rows, no
--    "last updated" change, nothing the sheet sync touches) — a later sheet edit
--    can NEVER un-archive a row. Only a change of the go-live date moves marks.
--  • Day of a row:  post  = publish time (IST) → entry date → date created
--                   event = event date → the sheet's "31-Oct-2026" text → created
--  • RESTRICTIVE row rules hide archived rows (and their reminders / report
--    reminders) from every signed-in user. Code running as the service role
--    bypasses row rules, so every such path is closed explicitly here:
--    building / sending / Send-now of post reminders, queuing and sending of
--    report reminders — archived rows NEVER get a reminder.
--  • archive_posts() / archive_events(): the only way to read archived rows —
--    full and read-only admins (Admin → Archive + CSV export).
--  • go_live_date: shown to admins; only the Source allow-list (0048) may change
--    it; every change is in History (from → to) and re-applies the marks
--    (moving it back un-archives).
--  • History keeps channel + university for archived posts (task_label()).
-- Apply AFTER deploying the code that uses it (the code tolerates its absence).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0051.sql
-- ============================================================================

-- ── Setting ─────────────────────────────────────────────────────────────────
alter table public.app_settings add column go_live_date date;

-- ── Archive marks ───────────────────────────────────────────────────────────
create table public.archived_tasks (
  task_id     uuid primary key references public.tasks(id) on delete cascade,
  archived_at timestamptz not null default now()
);
create table public.archived_events (
  event_id    uuid primary key references public.events(id) on delete cascade,
  archived_at timestamptz not null default now()
);
-- Every signed-in user must be able to evaluate the hiding rule, so the ids are
-- readable to them (nothing else is in these tables). Only the database writes them.
alter table public.archived_tasks  enable row level security;
alter table public.archived_events enable row level security;
revoke all on public.archived_tasks, public.archived_events from anon, authenticated;
grant select on public.archived_tasks, public.archived_events to authenticated;
grant all on public.archived_tasks, public.archived_events to service_role;
create policy archived_tasks_read  on public.archived_tasks  for select to authenticated using (true);
create policy archived_events_read on public.archived_events for select to authenticated using (true);

-- ── Day of a post / an event ────────────────────────────────────────────────
create function public.post_day(p_publish timestamptz, p_entry date, p_created timestamptz)
returns date language sql stable set search_path to 'public' as $$
  select coalesce((p_publish at time zone 'Asia/Kolkata')::date, p_entry, (p_created at time zone 'Asia/Kolkata')::date)
$$;

create function public.event_day(p_date date, p_text text, p_created timestamptz)
returns date language plpgsql stable set search_path to 'public' as $$
declare d date;
begin
  if p_date is not null then return p_date; end if;
  if p_text ~ '^\s*\d{1,2}-[A-Za-z]{3}-\d{4}\s*$' then
    begin
      d := to_date(btrim(p_text), 'DD-Mon-YYYY');
    exception when others then d := null;
    end;
  end if;
  return coalesce(d, (p_created at time zone 'Asia/Kolkata')::date);
end $$;

-- ── (Re)apply the go-live date ──────────────────────────────────────────────
create function public.apply_go_live(p_date date)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  -- Un-archive what is now on/after the date (or everything when cleared).
  delete from archived_tasks a using tasks t
   where t.id = a.task_id and (p_date is null or post_day(t.publish_at, t.entry_date, t.created_at) >= p_date);
  delete from archived_events a using events e
   where e.id = a.event_id and (p_date is null or event_day(e.event_date, e.event_date_text, e.created_at) >= p_date);
  if p_date is null then return; end if;

  insert into archived_tasks (task_id)
  select t.id from tasks t where post_day(t.publish_at, t.entry_date, t.created_at) < p_date
  on conflict do nothing;
  insert into archived_events (event_id)
  select e.id from events e where event_day(e.event_date, e.event_date_text, e.created_at) < p_date
  on conflict do nothing;

  -- Archived rows never get a reminder: stop anything still waiting.
  update reminder_jobs j set status = 'cancelled', skip_reason = 'Archived (before go-live)', claimed_at = null
   where j.status in ('pending', 'sending') and exists (select 1 from archived_tasks a where a.task_id = j.task_id);
  update event_nudges n set status = 'skipped', error = 'Archived (before go-live)', claimed_at = null
   where n.status in ('queued', 'sending') and exists (select 1 from archived_events a where a.event_id = n.event_id);
end $$;
revoke all on function public.apply_go_live(date) from public, anon, authenticated;

-- New rows dated before go-live (a late sheet row, an old date in + New) are archived on arrival.
-- Named so it runs BEFORE tasks_reminder_sync_trg (alphabetical) — no reminders get built.
create function public.archive_new_task()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare g date;
begin
  select go_live_date into g from app_settings where id = 1;
  if g is not null and post_day(new.publish_at, new.entry_date, new.created_at) < g then
    insert into archived_tasks (task_id) values (new.id) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger tasks_archive_insert_trg after insert on public.tasks
  for each row execute function public.archive_new_task();

create function public.archive_new_event()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare g date;
begin
  select go_live_date into g from app_settings where id = 1;
  if g is not null and event_day(new.event_date, new.event_date_text, new.created_at) < g then
    insert into archived_events (event_id) values (new.id) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger events_archive_insert_trg after insert on public.events
  for each row execute function public.archive_new_event();

-- ── The shared rule: archived rows are hidden from every signed-in user ─────
create policy tasks_hide_archived on public.tasks as restrictive for all to authenticated
  using (not exists (select 1 from public.archived_tasks a where a.task_id = tasks.id));
create policy events_hide_archived on public.events as restrictive for all to authenticated
  using (not exists (select 1 from public.archived_events a where a.event_id = events.id));
create policy reminder_jobs_hide_archived on public.reminder_jobs as restrictive for select to authenticated
  using (not exists (select 1 from public.archived_tasks a where a.task_id = reminder_jobs.task_id));
create policy event_nudges_hide_archived on public.event_nudges as restrictive for select to authenticated
  using (not exists (select 1 from public.archived_events a where a.event_id = event_nudges.event_id));

-- ── Service-role paths: archived rows NEVER get a reminder ──────────────────
-- Belt and braces on the tables themselves (catches every path).
create function public.reminder_jobs_not_archived()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status in ('pending', 'sending') and exists (select 1 from archived_tasks a where a.task_id = new.task_id) then
    if tg_op = 'INSERT' then return null; end if;
    new.status := 'cancelled'; new.skip_reason := 'Archived (before go-live)'; new.claimed_at := null;
  end if;
  return new;
end $$;
create trigger reminder_jobs_not_archived_trg before insert or update on public.reminder_jobs
  for each row execute function public.reminder_jobs_not_archived();

create function public.event_nudges_not_archived()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from archived_events a where a.event_id = new.event_id) then return null; end if;
  return new;
end $$;
create trigger event_nudges_not_archived_trg before insert on public.event_nudges
  for each row execute function public.event_nudges_not_archived();

-- Building post reminders: an archived post is treated like a non-pending one.
create or replace function public.generate_reminder_jobs(p_task_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  t            tasks;
  reminders_on boolean;
  max_late     int;
begin
  select * into t from tasks where id = p_task_id;
  if not found then return; end if;

  select reminders_enabled, coalesce(teams_max_late_min, 5) into reminders_on, max_late
    from app_settings where id = 1;

  -- Off, unscheduled, no longer pending, or ARCHIVED (0051) → stop every remaining
  -- automatic step (Send now rows, offset 0, are left alone).
  if not coalesce(reminders_on, true) or t.publish_at is null or t.execution_status <> 'pending'
     or exists (select 1 from archived_tasks a where a.task_id = p_task_id) then
    update reminder_jobs set status = 'cancelled'
     where task_id = p_task_id and status = 'pending' and offset_min <> 0;
    return;
  end if;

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

  delete from reminder_jobs j
  where j.task_id = p_task_id
    and j.status = 'pending'
    and j.offset_min <> 0
    and not exists (
      select 1 from reminder_steps s
      cross join lateral step_recipients(t, s.roles, s.only_ticked) r
      where s.enabled and s.offset_min = j.offset_min and r.boa_id = j.boa_id);
end $function$;

-- Send now: refused for an archived post.
create or replace function public.enqueue_manual_reminder(p_task_id uuid)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  t tasks;
  n int;
begin
  select * into t from tasks where id = p_task_id;
  if not found then raise exception 'task not found'; end if;
  if not (is_admin() or t.university_id in (select my_university_ids())) then
    raise exception 'not authorized';
  end if;
  if exists (select 1 from archived_tasks a where a.task_id = p_task_id) then
    raise exception 'This post is archived (before go-live) — reminders are off for it.' using errcode = '42501';
  end if;

  insert into reminder_jobs (task_id, boa_id, offset_min, fire_at, status)
  select p_task_id, e.boa_id, 0, now(), 'pending'
  from eligible_boas_for_task(t) e
  on conflict (task_id, boa_id, offset_min) do update
    set status = 'pending', fire_at = now(), claimed_at = null, attempts = 0, error = null;

  get diagnostics n = row_count;
  return n;
end $function$;

-- Teams claims: never hand out an archived post's or event's reminder.
create or replace function public.claim_teams_reminders(p_limit_groups integer default 20, p_max_late_min integer default 5)
 returns setof reminder_jobs
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not exists (select 1 from app_settings where id = 1 and teams_enabled) then
    return;
  end if;

  update reminder_jobs set status = 'pending', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '5 minutes';

  update reminder_jobs
     set status = 'skipped', skip_reason = 'Too late — the reminder time had already passed', claimed_at = null
   where status = 'pending' and fire_at < now() - make_interval(mins => p_max_late_min);

  return query
  update reminder_jobs r
     set status = 'sending', attempts = r.attempts + 1, claimed_at = now()
    from (
      select j.id from reminder_jobs j
       where j.status = 'pending' and j.fire_at <= now()
         and not exists (select 1 from archived_tasks a where a.task_id = j.task_id)
         and (j.task_id, j.offset_min) in (
           select g.task_id, g.offset_min from reminder_jobs g
            where g.status = 'pending' and g.fire_at <= now()
            group by g.task_id, g.offset_min
            order by min(g.fire_at)
            limit p_limit_groups)
       for update skip locked
    ) due
   where r.id = due.id
  returning r.*;
end $function$;

create or replace function public.claim_teams_event_nudges(p_limit_groups int default 20, p_max_age_hours int default 24)
returns setof public.event_nudges
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not exists (select 1 from app_settings where id = 1 and teams_enabled) then
    return;
  end if;

  update event_nudges set status = 'queued', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '5 minutes';

  update event_nudges
     set status = 'skipped', error = 'Expired — not sent within ' || p_max_age_hours || ' h of being queued', claimed_at = null
   where status = 'queued' and created_at < now() - make_interval(hours => p_max_age_hours);

  return query
  update event_nudges n
     set status = 'sending', attempts = n.attempts + 1, claimed_at = now(), channel = 'teams'
    from (
      select q.id from event_nudges q
       where q.status = 'queued'
         and not exists (select 1 from archived_events a where a.event_id = q.event_id)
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

-- ── History keeps channel + university for archived posts ───────────────────
create function public.task_label(p_task_id uuid)
returns table (channel text, content_type text, university_name text, university_code text)
language sql stable security definer set search_path to 'public' as $$
  select t.channel, t.content_type, u.name, u.code
  from tasks t left join universities u on u.id = t.university_id
  where t.id = p_task_id and has_admin_read()
$$;
revoke all on function public.task_label(uuid) from public, anon;
grant execute on function public.task_label(uuid) to authenticated, service_role;

create or replace view public.v_recent_activity with (security_invoker = on) as
select a.id,
    a.created_at,
    a.action,
    a.changes,
    a.actor_id,
    a.entity_id,
    coalesce(au.full_name, b.name, 'System'::text) as actor_name,
    b.employee_id,
    b.id as boa_id,
    l.channel,
    l.content_type,
    l.university_name,
    l.university_code
   from audit_log a
     left join app_users au on au.id = a.actor_id
     left join boas b on b.id = au.boa_id
     left join lateral public.task_label(a.entity_id) l on a.entity = 'task'::text;

-- ── Archive view (full + read-only admins) ──────────────────────────────────
create function public.archive_posts(
  p_university uuid default null, p_month text default null, p_status text default null, p_q text default null,
  p_limit int default 100, p_offset int default 0)
returns table (rec jsonb, university text, university_code text, day date, total bigint)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not has_admin_read() then raise exception 'Only admins can open the archive.' using errcode = '42501'; end if;
  return query
  select to_jsonb(t), u.name, u.code, post_day(t.publish_at, t.entry_date, t.created_at) d, count(*) over ()
  from archived_tasks a
  join tasks t on t.id = a.task_id
  left join universities u on u.id = t.university_id
  where (p_university is null or t.university_id = p_university)
    and (p_month is null or to_char(post_day(t.publish_at, t.entry_date, t.created_at), 'YYYY-MM') = p_month)
    and (p_status is null or t.execution_status::text = p_status)
    and (p_q is null or t.message_content ilike '%' || p_q || '%' or t.channel ilike '%' || p_q || '%' or t.content_type ilike '%' || p_q || '%')
  order by d desc, t.publish_at desc nulls last, t.id
  limit greatest(1, least(p_limit, 50000)) offset greatest(0, p_offset);
end $$;

create function public.archive_events(
  p_university uuid default null, p_month text default null, p_q text default null,
  p_limit int default 100, p_offset int default 0)
returns table (rec jsonb, university text, university_code text, day date, total bigint)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not has_admin_read() then raise exception 'Only admins can open the archive.' using errcode = '42501'; end if;
  return query
  select to_jsonb(e), u.name, u.code, event_day(e.event_date, e.event_date_text, e.created_at) d, count(*) over ()
  from archived_events a
  join events e on e.id = a.event_id
  left join universities u on u.id = e.university_id
  where (p_university is null or e.university_id = p_university)
    and (p_month is null or to_char(event_day(e.event_date, e.event_date_text, e.created_at), 'YYYY-MM') = p_month)
    and (p_q is null or e.title ilike '%' || p_q || '%')
  order by d desc, e.id
  limit greatest(1, least(p_limit, 50000)) offset greatest(0, p_offset);
end $$;
revoke all on function public.archive_posts(uuid, text, text, text, int, int) from public, anon;
revoke all on function public.archive_events(uuid, text, text, int, int) from public, anon;
grant execute on function public.archive_posts(uuid, text, text, text, int, int) to authenticated, service_role;
grant execute on function public.archive_events(uuid, text, text, int, int) to authenticated, service_role;

-- ── Go-live date: only the Source allow-list; History; re-apply ─────────────
create function public.app_settings_go_live_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.go_live_date is distinct from old.go_live_date
     and auth.uid() is not null and not can_change_data_source() then
    raise exception 'Only % can change the go-live date.', data_source_admin_names() using errcode = '42501';
  end if;
  return new;
end $$;
create trigger app_settings_go_live_guard_trg before update of go_live_date on public.app_settings
  for each row execute function public.app_settings_go_live_guard();

create function public.app_settings_go_live_apply()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.go_live_date is distinct from old.go_live_date then
    perform apply_go_live(new.go_live_date);
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'go_live', null, 'update',
            jsonb_build_object('go_live_date', jsonb_build_object('from', old.go_live_date, 'to', new.go_live_date)));
  end if;
  return null;
end $$;
create trigger app_settings_go_live_apply_trg after update of go_live_date on public.app_settings
  for each row execute function public.app_settings_go_live_apply();

revoke all on function public.archive_new_task() from public, anon, authenticated;
revoke all on function public.archive_new_event() from public, anon, authenticated;
revoke all on function public.reminder_jobs_not_archived() from public, anon, authenticated;
revoke all on function public.event_nudges_not_archived() from public, anon, authenticated;
revoke all on function public.app_settings_go_live_guard() from public, anon, authenticated;
revoke all on function public.app_settings_go_live_apply() from public, anon, authenticated;

-- ── Go live: 1 Dec 2026 (the user's decision, 2026-12-01) ───────────────────
-- Runs as the database owner (no signed-in user): allowed, recorded in History as System.
update public.app_settings set go_live_date = date '2026-12-01' where id = 1;
