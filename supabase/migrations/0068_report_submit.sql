-- 0068 report_submit — PB-09: mandatory event report fields + Submit, for NEW events only (user, 2026-12-09)
--
-- Which events: a per-event flag events.report_submit_required, set ONLY by the database and never changed by the
-- app (like the channel checklist, 0065):
--   • on apply: events whose date is 9 Dec 2026 or later (event_day(): event date → "31-Oct-2026" text → date
--     created) — 0 events on 2026-12-09;
--   • every event inserted from now on (+ New event, or the event sheet sync) → true; it never changes afterwards.
--
-- Events WITHOUT the flag behave exactly as before: 6 key fields = complete, no Submit step, no lock, reminders stop
-- when the 6 key fields are filled; Admin → Events counts and the export are unchanged for them.
--
-- Events WITH the flag:
--   • all 11 report fields staff fill (registrations, participants, feedback response rate, average rating,
--     feedback, highlights, improvements, photos / registration form / feedback form / recording links) are
--     mandatory for university staff; "NA" / "N/A" counts as filled; links must pass the PB-10 rule (0067);
--   • no drafts: a staff change to the report must submit it in the same save (PB034 lists what's missing);
--   • after submit the report is locked for staff (PB033); full admins can still edit it, without the mandatory
--     rule; nobody can reopen it (no approval step yet — PB-06 can add states by widening the status check);
--   • DONE = submitted (user, 2026-12-09: even if an admin later empties a field, reminders don't resume);
--   • History: one "Report submitted" entry (audit_log entity 'event', action 'report_submitted').
-- Columns: report_status ('not_submitted' | 'submitted'), report_submitted_at / _by (written only by the database),
-- report_fields_filled (generated, 0–11), report_done (generated: flag ? submitted : 6 key fields filled).
-- v_event_overdue / v_event_month_stats use report_done; for events without the flag the numbers are identical.
-- The service role (event sheet sync, Sync now) is not affected by the staff rules.
--
-- Rollback: PingBoard-backups/rollback-0068.sql (deploy the pre-0068 app first; submissions are lost, their History
-- entries stay).

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'link_value_ok') then
    raise exception '0068 stopped: 0067 is not applied.';
  end if;
end $$;

-- ── 1. columns ────────────────────────────────────────────────────────────────────────────────────
alter table public.events
  add column report_submit_required boolean not null default false,
  add column report_status text not null default 'not_submitted'
    constraint events_report_status_check check (report_status in ('not_submitted', 'submitted')),
  add column report_submitted_at timestamptz,
  add column report_submitted_by uuid,
  add column report_fields_filled smallint generated always as ((
      (nullif(btrim(registrations), '') is not null)::int
    + (nullif(btrim(participants), '') is not null)::int
    + (nullif(btrim(feedback_rate), '') is not null)::int
    + (nullif(btrim(avg_rating), '') is not null)::int
    + (nullif(btrim(feedback), '') is not null)::int
    + (nullif(btrim(highlights), '') is not null)::int
    + (nullif(btrim(improvements), '') is not null)::int
    + (nullif(btrim(photos_link), '') is not null)::int
    + (nullif(btrim(registration_form_link), '') is not null)::int
    + (nullif(btrim(feedback_form_link), '') is not null)::int
    + (nullif(btrim(recording_link), '') is not null)::int)::smallint) stored,
  -- done: new events = submitted; older events = the 6 key fields (same as report_filled = 6, 0033)
  add column report_done boolean generated always as (
    case when report_submit_required then report_status = 'submitted'
    else nullif(btrim(registrations), '') is not null
     and nullif(btrim(participants), '') is not null
     and nullif(btrim(feedback), '') is not null
     and nullif(btrim(highlights), '') is not null
     and nullif(btrim(improvements), '') is not null
     and nullif(btrim(photos_link), '') is not null
    end) stored;

-- events dated today or later get the flag (0 on 2026-12-09). Written as the owner: no guard, no timestamps.
update public.events e set report_submit_required = true
 where event_day(e.event_date, e.event_date_text, e.created_at) >= date '2026-12-09';

create index events_not_done_lastday_idx on public.events (event_last_day) where not report_done;

-- ── 2. which fields are missing (labels as on the form) ─────────────────────────────────────────────
create or replace function public.event_report_missing(e public.events)
 returns text[]
 language sql
 stable
 set search_path to 'public'
as $function$
  select array_remove(array[
    case when nullif(btrim(e.registrations), '') is null then 'No. of registrations' end,
    case when nullif(btrim(e.participants), '') is null then 'No. of participants' end,
    case when nullif(btrim(e.feedback_rate), '') is null then 'Feedback response rate' end,
    case when nullif(btrim(e.avg_rating), '') is null then 'Average feedback rating' end,
    case when nullif(btrim(e.feedback), '') is null then 'Event feedback' end,
    case when nullif(btrim(e.highlights), '') is null then 'What went well / highlights' end,
    case when nullif(btrim(e.improvements), '') is null then 'Suggested improvements' end,
    case when nullif(btrim(e.photos_link), '') is null then 'Event photos link' end,
    case when nullif(btrim(e.registration_form_link), '') is null then 'Registration form link' end,
    case when nullif(btrim(e.feedback_form_link), '') is null then 'Feedback form link' end,
    case when nullif(btrim(e.recording_link), '') is null then 'Event recording (if online)' end
  ], null);
$function$;

-- ── 3. the guard ─────────────────────────────────────────────────────────────────────────────────
create or replace function public.events_report_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  signed_in boolean := current_user in ('authenticated', 'anon');
  staff boolean;
  miss text[];
  bad text;
begin
  if tg_op = 'INSERT' then
    -- every event added from now on needs a submitted report — whoever adds it (+ New event, the sheet sync)
    new.report_submit_required := true;
    if current_user in ('authenticated', 'anon', 'service_role') then
      new.report_status := 'not_submitted';
      new.report_submitted_at := null;
      new.report_submitted_by := null;
    end if;
    return new;
  end if;

  -- the flag never changes after insert (only the database owner, e.g. a data migration, can change it)
  if current_user in ('authenticated', 'anon', 'service_role') then
    new.report_submit_required := old.report_submit_required;
  end if;
  if not signed_in then
    return new;   -- service role (event sheet sync, Sync now) / owner functions: no staff rules
  end if;

  staff := not is_admin();

  if not old.report_submit_required then
    -- older events: exactly as before 0068 (no Submit step, no lock)
    if new.report_status is distinct from old.report_status then
      raise exception 'This event''s report has no Submit step.' using errcode = 'PB033';
    end if;
    new.report_submitted_at := old.report_submitted_at;
    new.report_submitted_by := old.report_submitted_by;
    return new;
  end if;

  if new.report_status is distinct from old.report_status then
    if old.report_status = 'submitted' then
      raise exception 'A submitted report can''t be reopened.' using errcode = 'PB033';
    end if;
    -- not_submitted → submitted
    if staff then
      miss := event_report_missing(new);
      if cardinality(miss) > 0 then
        raise exception 'Fill every field to submit the report. Missing: %', array_to_string(miss, ', ') using errcode = 'PB034';
      end if;
      bad := case
        when not link_value_ok(new.photos_link) then 'Event photos link'
        when not link_value_ok(new.registration_form_link) then 'Registration form link'
        when not link_value_ok(new.feedback_form_link) then 'Feedback form link'
        when not link_value_ok(new.recording_link) then 'Event recording link' end;
      if bad is not null then
        raise exception '%: Enter a link starting with http:// or https://', bad using errcode = 'PB032';
      end if;
    end if;
    new.report_submitted_at := now();
    new.report_submitted_by := auth.uid();
  else
    -- who / when are written only by the database
    new.report_submitted_at := old.report_submitted_at;
    new.report_submitted_by := old.report_submitted_by;
  end if;

  if staff and (new.registrations, new.participants, new.feedback_rate, new.avg_rating, new.feedback, new.highlights,
                new.improvements, new.photos_link, new.registration_form_link, new.feedback_form_link, new.recording_link)
           is distinct from
               (old.registrations, old.participants, old.feedback_rate, old.avg_rating, old.feedback, old.highlights,
                old.improvements, old.photos_link, old.registration_form_link, old.feedback_form_link, old.recording_link) then
    if old.report_status = 'submitted' then
      raise exception 'This report has been submitted and is locked. Contact the Student Engagement team to change it.'
        using errcode = 'PB033';
    end if;
    if new.report_status <> 'submitted' then
      raise exception 'Fill every field and submit the report. Reports can''t be saved as drafts.' using errcode = 'PB034';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists events_report_guard_trg on public.events;
create trigger events_report_guard_trg
  before insert or update on public.events
  for each row execute function public.events_report_guard();

-- ── 4. History: "Report submitted" ───────────────────────────────────────────────────────────────
create or replace function public.events_report_submitted_log()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.report_status = 'submitted' and old.report_status is distinct from 'submitted' then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'event', new.id, 'report_submitted', jsonb_build_object('event_report', jsonb_build_object(
      'change', 'submitted',
      'title', new.title,
      'university', (select u.name from universities u where u.id = new.university_id),
      'university_id', new.university_id,
      'filled', new.report_fields_filled,
      'total', 11)));
  end if;
  return null;
end;
$function$;

revoke all on function public.events_report_submitted_log() from public, anon, authenticated;

drop trigger if exists events_report_submitted_log_trg on public.events;
create trigger events_report_submitted_log_trg
  after update of report_status on public.events
  for each row execute function public.events_report_submitted_log();

-- ── 5. done rule in the views (identical numbers for events without the flag) ─────────────────────────
create or replace view public.v_event_overdue with (security_invoker = on) as
 SELECT e.university_id,
    e.period,
    count(*)::integer AS overdue
   FROM events e
     CROSS JOIN app_settings s
  WHERE s.id = 1 AND NOT e.report_done AND e.event_last_day IS NOT NULL AND e.sheet_missing_since IS NULL
    AND e.event_last_day <= ((now() AT TIME ZONE 'Asia/Kolkata'::text)::date - s.event_nudge_after_days)
  GROUP BY e.university_id, e.period;

-- complete = done (6 key fields, or submitted); partial / pending: older events by the 6 key fields as before,
-- new events by the 11 fields.
create or replace view public.v_event_month_stats with (security_invoker = on) as
 SELECT period,
    university_id,
    count(*)::integer AS total,
    count(*) FILTER (WHERE report_done)::integer AS complete,
    count(*) FILTER (WHERE NOT report_done AND
      CASE WHEN report_submit_required THEN report_fields_filled > 0 ELSE report_filled > 0 END)::integer AS partial,
    count(*) FILTER (WHERE NOT report_done AND
      CASE WHEN report_submit_required THEN report_fields_filled = 0 ELSE report_filled = 0 END)::integer AS pending,
    count(*) FILTER (WHERE sheet_missing_since IS NOT NULL)::integer AS missing
   FROM events
  GROUP BY period, university_id;
