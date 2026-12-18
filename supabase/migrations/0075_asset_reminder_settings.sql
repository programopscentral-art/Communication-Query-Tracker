-- 0075 asset_reminder_settings — admin setting for when the Assets reminders go out (Settings → Assets reminders),
-- and the Assets reminder step moved out of the daily 10:00 event-report job into its own hourly job.
--
--   • asset_settings: ONE row (id = 1) — remind_hour (IST, whole hours 0–23, default 10), remind_after_days (1–7,
--     default 1), escalate_after_days (2–14, default 2, greater than remind_after_days), updated_by / updated_at.
--     Seeded with the defaults, so behaviour doesn't change on apply.
--   • Read: full + read-only admins (has_admin_read()). Change: full admins only, ONLY through
--     save_asset_settings() (no write rule for any login). An hour inside the Teams quiet hours is refused for
--     everyone (trigger), as is escalation on or before the reminder (check).
--   • Every change is ONE History entry (audit_log entity 'asset_settings', changes.asset_settings = from / to / by).
--   • queue_asset_reminders() now reads the setting and runs only from remind_hour (IST) onwards each day; earlier
--     runs do nothing. A later run the same day catches up whatever the remind_hour run missed. Per dispatch (open or
--     sent back): escalation due when today >= clock_start + escalate_after_days and not yet sent this round
--     (sent even if the reminder wasn't — then the reminder is never sent for that round); otherwise the reminder
--     when today >= clock_start + remind_after_days and neither step was sent. asset_reminder_log (unique dispatch,
--     clock_start, step) still guarantees each step at most once per round, whatever the settings do later.
--   • New pg_cron job pingboard-asset-reminders, every hour at :00 IST (30 * * * * UTC), calls the function in the
--     database (same scheduler as pingboard-teams-send, no Vercel hop); the cards it queues go out through the
--     every-minute Teams job as before (quiet hours: held until 08:00; Teams off → skipped + history line).
--   • The signature of queue_asset_reminders(p_lookback) is unchanged, so the code still live before the deploy
--     (which calls it from the 10:00 event-report job) keeps working; the new code no longer calls it there.
-- Apply BEFORE deploying the code.
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0075.sql

-- ── Setting ─────────────────────────────────────────────────────────────────
create table public.asset_settings (
  id                  int primary key default 1 check (id = 1),
  remind_hour         int not null default 10 check (remind_hour between 0 and 23),
  remind_after_days   int not null default 1  check (remind_after_days between 1 and 7),
  escalate_after_days int not null default 2  check (escalate_after_days between 2 and 14),
  updated_by          uuid,
  updated_at          timestamptz not null default now(),
  constraint asset_settings_escalate_after_remind check (escalate_after_days > remind_after_days)
);
insert into public.asset_settings (id) values (1);

alter table public.asset_settings enable row level security;
create policy asset_settings_admin_read on public.asset_settings for select to authenticated
  using ((select has_admin_read()));
revoke all on public.asset_settings from anon, authenticated;
grant select on public.asset_settings to authenticated, service_role;

-- Is the whole hour h (h:00 IST) inside the Teams quiet hours? Same rule as inQuietWindow() in lib/teamsCard.ts.
create function public.asset_hour_in_quiet(h int) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select case
    when s.teams_quiet_start = s.teams_quiet_end then false
    when s.teams_quiet_start < s.teams_quiet_end then make_time(h, 0, 0) >= s.teams_quiet_start and make_time(h, 0, 0) < s.teams_quiet_end
    else make_time(h, 0, 0) >= s.teams_quiet_start or make_time(h, 0, 0) < s.teams_quiet_end
  end
  from app_settings s where s.id = 1
$$;
revoke all on function public.asset_hour_in_quiet(int) from public, anon;
grant execute on function public.asset_hour_in_quiet(int) to authenticated, service_role;

create function public.asset_settings_check() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(asset_hour_in_quiet(new.remind_hour), false) then
    raise exception 'That hour is inside quiet hours.' using errcode = 'PB040';
  end if;
  return new;
end $$;
revoke all on function public.asset_settings_check() from public, anon, authenticated;
create trigger asset_settings_check_trg
  before insert or update on public.asset_settings
  for each row execute function public.asset_settings_check();

-- Save (full admins). Returns {changed}. Nothing changed → no History entry.
create function public.save_asset_settings(p_remind_hour int, p_remind_after_days int, p_escalate_after_days int)
returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  o asset_settings;
  v_name text;
begin
  if not is_admin() then
    raise exception 'Only full admins can change the Assets reminder settings.' using errcode = '42501';
  end if;
  if p_remind_hour is null or p_remind_hour not between 0 and 23 then
    raise exception 'Pick a reminder time.' using errcode = 'PB040';
  end if;
  if p_remind_after_days is null or p_remind_after_days not between 1 and 7 then
    raise exception 'Remind after must be 1 to 7 days.' using errcode = 'PB040';
  end if;
  if p_escalate_after_days is null or p_escalate_after_days not between 2 and 14 then
    raise exception 'Escalate after must be 2 to 14 days.' using errcode = 'PB040';
  end if;
  if p_escalate_after_days <= p_remind_after_days then
    raise exception 'Escalation must be after the reminder.' using errcode = 'PB040';
  end if;
  if coalesce(asset_hour_in_quiet(p_remind_hour), false) then
    raise exception 'That hour is inside quiet hours.' using errcode = 'PB040';
  end if;

  select * into o from asset_settings where id = 1 for update;
  if o.remind_hour = p_remind_hour and o.remind_after_days = p_remind_after_days and o.escalate_after_days = p_escalate_after_days then
    return jsonb_build_object('changed', false);
  end if;

  update asset_settings
     set remind_hour = p_remind_hour, remind_after_days = p_remind_after_days, escalate_after_days = p_escalate_after_days,
         updated_by = auth.uid(), updated_at = now()
   where id = 1;

  select coalesce(nullif(btrim(full_name), ''), email) into v_name from app_users where id = auth.uid();
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'asset_settings', null, 'update', jsonb_build_object('asset_settings', jsonb_build_object(
    'from', jsonb_build_object('hour', o.remind_hour, 'remind', o.remind_after_days, 'escalate', o.escalate_after_days),
    'to',   jsonb_build_object('hour', p_remind_hour, 'remind', p_remind_after_days, 'escalate', p_escalate_after_days),
    'by',   coalesce(v_name, 'an admin'))));
  return jsonb_build_object('changed', true);
end $$;
revoke all on function public.save_asset_settings(int, int, int) from public, anon;
grant execute on function public.save_asset_settings(int, int, int) to authenticated;

-- ── Reminder step (reads the setting) ───────────────────────────────────────
create or replace function public.queue_asset_reminders(p_lookback int default 45) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  s asset_settings;
  d record;
  v_today date := asset_today();
  v_hour int := extract(hour from (now() at time zone 'Asia/Kolkata'))::int;
  v_late int;
  v_step text;
  v_ids uuid[];
  v_card jsonb;
  v_rem int := 0;
  v_esc int := 0;
  v_off int := 0;
  v_days int;
begin
  select * into s from asset_settings where id = 1;
  if s.id is null then
    s.remind_hour := 10; s.remind_after_days := 1; s.escalate_after_days := 2;
  end if;
  -- Runs from the reminder hour onwards; a later run the same day catches up a missed one.
  if v_hour < s.remind_hour then
    return jsonb_build_object('reminders', 0, 'escalations', 0, 'teams_off', 0,
      'skipped', format('Before the reminder hour (%s:00 IST).', s.remind_hour));
  end if;

  for d in
    select x.* from asset_dispatches x
     where x.status in ('open', 'sentback')
       and x.clock_start >= v_today - p_lookback
       and v_today - x.clock_start >= s.remind_after_days
       and x.university_id not in (select concealed_university_ids())
     order by x.clock_start, x.code
  loop
    v_late := v_today - d.clock_start;
    if v_late >= s.escalate_after_days
       and not exists (select 1 from asset_reminder_log l where l.dispatch_id = d.id and l.clock_start = d.clock_start and l.step = 'escalation') then
      v_step := 'escalation';
    elsif not exists (select 1 from asset_reminder_log l where l.dispatch_id = d.id and l.clock_start = d.clock_start) then
      v_step := 'reminder';   -- neither step sent this round (an escalation already sent → never a reminder after it)
    else
      continue;
    end if;
    insert into asset_reminder_log (dispatch_id, clock_start, step) values (d.id, d.clock_start, v_step)
    on conflict do nothing;
    if not found then
      continue;   -- a run at the same moment got there first
    end if;
    select coalesce(array_agg(r.boa_id), '{}') into v_ids
      from asset_dispatch_receivers r join boas b on b.id = r.boa_id where r.dispatch_id = d.id and b.active;
    if v_step = 'escalation' then
      v_ids := array(select distinct x from unnest(v_ids || array(
        select b.id from university_boas ub join boas b on b.id = ub.boa_id
         where ub.university_id = d.university_id and b.active and staff_role(b.designation) in ('PM', 'COS'))) x);
    end if;
    v_card := asset_queue_card(d.id, v_step, v_ids);
    v_days := case v_step when 'reminder' then s.remind_after_days else s.escalate_after_days end;
    insert into asset_dispatch_log (dispatch_id, actor, text)
    values (d.id, 'System', case v_step when 'reminder' then 'Teams reminder (' else 'Escalation to PM and COS (' end
      || v_days || case when v_days = 1 then ' day' else ' days' end || ' after '
      || case when d.rounds > 0 and d.status = 'sentback' then 'the send-back' else 'the expected date' end || ')'
      || case v_card->>'card' when 'teams_off' then ': not sent, Teams is off.' when 'no_recipients' then ': nobody to tag.' else '.' end);
    if v_card->>'card' = 'teams_off' then v_off := v_off + 1;
    elsif v_step = 'reminder' then v_rem := v_rem + 1;
    else v_esc := v_esc + 1; end if;
  end loop;
  return jsonb_build_object('reminders', v_rem, 'escalations', v_esc, 'teams_off', v_off);
end $$;
revoke all on function public.queue_asset_reminders(int) from public, anon, authenticated;
grant execute on function public.queue_asset_reminders(int) to service_role;

-- ── Hourly job (every hour at :00 IST = :30 UTC) ────────────────────────────
select cron.schedule(
  'pingboard-asset-reminders',
  '30 * * * *',
  $cron$ select public.queue_asset_reminders(); $cron$
);
