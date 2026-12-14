-- 0072 report_approval — PB-06: approve / send back event reports (user, 2026-12-14). Only events WITH the Submit
-- step (report_submit_required, 0068); older events are not touched.
--
--   not_submitted ──Submit──▶ submitted ("Awaiting approval") ──Approve──▶ approved
--                                   ▲                         └─Send back (remarks)──▶ sent_back
--                                   └────────────Resubmit (all 11 fields again)────────────┘
--
--   • Approve / Send back: ANY full admin (is_admin()), only through review_event_report(); read-only admins and
--     staff are refused (42501), even on events they created. Remarks are required to send back (1–1000 chars).
--   • Staff may change the report only while it is not_submitted or sent_back, and every staff save must submit
--     (no drafts, all 11 fields — the 0068 rules). Submitted ("awaiting") and approved reports are locked for staff.
--     Full admins can still edit the report fields at any time (an edit of an APPROVED report is recorded in History
--     by the app, saveEventReport); nobody
--     can set the status to approved / sent_back except review_event_report().
--   • DONE (report_done) = submitted at least once (status <> not_submitted), so reminders still stop at the first
--     submit and a sent-back report does NOT restart the due / overdue reminders (user, 2026-12-14).
--   • Send back queues one Teams card ("sent_back" stage in event_nudges, numbered per send-back) to the same people
--     as the report reminders (active staff with "receive reminders" on, Student Engagement / all scope). Only when
--     Teams is on for the university (master switch + university switch + saved webhook) — otherwise no card and
--     the function says why. Queued cards wait out quiet hours (sent after 08:00 by the every-minute Teams job).
--   • History: "report_approved" / "report_sent_back" (with remarks) written here; "report_resubmitted" by the
--     existing submit log trigger.
-- The 4 reports already submitted on 2026-12-14 become "Awaiting approval" (no change to their rows).
--
-- Rollback: PingBoard-backups/rollback-0072.sql (deploy the pre-0072 app first). Approved / sent-back reports go back
-- to "submitted"; review columns, send-back cards still queued and the new rules are removed; History stays.

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events'
                   and column_name = 'report_submit_required') then
    raise exception '0072 stopped: 0068 is not applied.';
  end if;
end $$;

-- ── 1. statuses + review columns ────────────────────────────────────────────────────────────────────
alter table public.events drop constraint events_report_status_check;
alter table public.events
  add constraint events_report_status_check
    check (report_status in ('not_submitted', 'submitted', 'sent_back', 'approved')),
  add column report_reviewed_at timestamptz,
  add column report_reviewed_by uuid,
  add column report_review_remarks text,
  add column report_send_backs integer not null default 0;

-- done = submitted at least once (sent back / approved count as done: no new reminder stages)
alter table public.events alter column report_done set expression as (
    case when report_submit_required then report_status <> 'not_submitted'
    else nullif(btrim(registrations), '') is not null
     and nullif(btrim(participants), '') is not null
     and nullif(btrim(feedback), '') is not null
     and nullif(btrim(highlights), '') is not null
     and nullif(btrim(improvements), '') is not null
     and nullif(btrim(photos_link), '') is not null
    end);

-- ── 2. send-back cards ride the report-reminder queue ───────────────────────────────────────────────
alter table public.event_nudges drop constraint event_nudges_stage_check;
alter table public.event_nudges
  add constraint event_nudges_stage_check check (stage in ('due', 'overdue', 'sent_back')),
  add column review_round integer not null default 0;
alter table public.event_nudges drop constraint event_nudges_event_id_stage_boa_id_key;
alter table public.event_nudges
  add constraint event_nudges_event_id_stage_boa_id_round_key unique (event_id, stage, boa_id, review_round);

alter table public.teams_cards drop constraint teams_cards_event_stage_check;
alter table public.teams_cards
  add constraint teams_cards_event_stage_check check (event_stage in ('due', 'overdue', 'manual', 'sent_back'));

-- ── 3. the guard (0068 + approval states) ──────────────────────────────────────────────────────────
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
  fields_changed boolean;
begin
  if tg_op = 'INSERT' then
    -- every event added from now on needs a submitted report — whoever adds it (+ New event, the sheet sync)
    new.report_submit_required := true;
    if current_user in ('authenticated', 'anon', 'service_role') then
      new.report_status := 'not_submitted';
      new.report_submitted_at := null;
      new.report_submitted_by := null;
      new.report_reviewed_at := null;
      new.report_reviewed_by := null;
      new.report_review_remarks := null;
      new.report_send_backs := 0;
    end if;
    return new;
  end if;

  -- the flag never changes after insert (only the database owner, e.g. a data migration, can change it)
  if current_user in ('authenticated', 'anon', 'service_role') then
    new.report_submit_required := old.report_submit_required;
  end if;
  if not signed_in then
    return new;   -- service role (event sheet sync, Sync now) / owner functions (review_event_report): no staff rules
  end if;

  -- review columns are written only by review_event_report()
  new.report_reviewed_at := old.report_reviewed_at;
  new.report_reviewed_by := old.report_reviewed_by;
  new.report_review_remarks := old.report_review_remarks;
  new.report_send_backs := old.report_send_backs;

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
    if new.report_status in ('approved', 'sent_back') then
      raise exception 'Use Approve or Send back on the event page.' using errcode = 'PB033';
    end if;
    if old.report_status = 'approved' then
      raise exception 'This report has been approved and can''t be reopened.' using errcode = 'PB033';
    end if;
    if old.report_status = 'submitted' then
      raise exception 'A submitted report can''t be reopened.' using errcode = 'PB033';
    end if;
    -- not_submitted / sent_back → submitted (Submit / Resubmit)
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

  fields_changed := (new.registrations, new.participants, new.feedback_rate, new.avg_rating, new.feedback, new.highlights,
                     new.improvements, new.photos_link, new.registration_form_link, new.feedback_form_link, new.recording_link)
                is distinct from
                    (old.registrations, old.participants, old.feedback_rate, old.avg_rating, old.feedback, old.highlights,
                     old.improvements, old.photos_link, old.registration_form_link, old.feedback_form_link, old.recording_link);
  if staff and fields_changed then
    if old.report_status = 'approved' then
      raise exception 'This report has been approved and is locked. Contact the Student Engagement team to change it.'
        using errcode = 'PB033';
    end if;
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

-- ── 4. History: Submit / Resubmit (Approve / Send back are written by review_event_report) ──────────────
create or replace function public.events_report_submitted_log()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.report_status = 'submitted' and old.report_status is distinct from 'submitted' then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'event', new.id,
      case when old.report_status = 'sent_back' then 'report_resubmitted' else 'report_submitted' end,
      jsonb_build_object('event_report', jsonb_build_object(
        'change', case when old.report_status = 'sent_back' then 'resubmitted' else 'submitted' end,
        'title', new.title,
        'university', (select u.name from universities u where u.id = new.university_id),
        'university_id', new.university_id,
        'filled', new.report_fields_filled,
        'total', 11)));
  end if;
  return null;
end;
$function$;

-- ── 5. Approve / Send back ──────────────────────────────────────────────────────────────────────────
-- Returns {status, card, recipients}: card = 'queued' (a Teams card to `recipients` people, sent within a minute or
-- after quiet hours), 'teams_off' (Teams off for the university / no webhook), 'no_recipients', or null (approve).
create or replace function public.review_event_report(p_event uuid, p_decision text, p_remarks text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  e events%rowtype;
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_uni text;
  v_round integer;
  v_card text;
  v_n integer := 0;
begin
  if not is_admin() then
    raise exception 'Only full admins can approve or send back reports.' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'send_back') then
    raise exception 'Unknown decision.' using errcode = '22023';
  end if;

  select * into e from events where id = p_event for update;
  if not found
     or exists (select 1 from archived_events a where a.event_id = p_event)
     or p_event in (select concealed_event_ids()) then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;
  if not e.report_submit_required then
    raise exception 'This event''s report has no Submit step.' using errcode = 'PB033';
  end if;
  if e.report_status <> 'submitted' then
    raise exception 'This report isn''t awaiting approval any more (it is %). Reload the page.',
      replace(e.report_status, '_', ' ') using errcode = 'PB035';
  end if;
  if p_decision = 'send_back' and v_remarks is null then
    raise exception 'Write remarks so the staff know what to fix.' using errcode = 'PB035';
  end if;
  if char_length(coalesce(v_remarks, '')) > 1000 then
    raise exception 'Remarks can be at most 1000 characters.' using errcode = 'PB035';
  end if;

  v_round := e.report_send_backs + case when p_decision = 'send_back' then 1 else 0 end;
  update events
     set report_status = case when p_decision = 'approve' then 'approved' else 'sent_back' end,
         report_reviewed_at = now(),
         report_reviewed_by = auth.uid(),
         report_review_remarks = v_remarks,
         report_send_backs = v_round
   where id = p_event;

  select u.name into v_uni from universities u where u.id = e.university_id;

  if p_decision = 'send_back' then
    if not exists (select 1 from app_settings s where s.id = 1 and s.teams_enabled)
       or not exists (select 1 from university_teams t where t.university_id = e.university_id and t.enabled and t.webhook_saved_at is not null) then
      v_card := 'teams_off';
    else
      insert into event_nudges (event_id, boa_id, stage, review_round, status, channel, message)
      select distinct on (b.id) e.id, b.id, 'sent_back', v_round, 'queued', 'teams', v_remarks
        from university_boas ub
        join boas b on b.id = ub.boa_id
       where ub.university_id = e.university_id
         and ub.receive_reminders
         and b.active
         and (coalesce(btrim(lower(ub.team_scope)), '') in ('', 'all') or lower(ub.team_scope) like '%student%')
       order by b.id;
      get diagnostics v_n = row_count;
      v_card := case when v_n > 0 then 'queued' else 'no_recipients' end;
    end if;
  end if;

  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'event', e.id,
    case when p_decision = 'approve' then 'report_approved' else 'report_sent_back' end,
    jsonb_build_object('event_report', jsonb_strip_nulls(jsonb_build_object(
      'change', case when p_decision = 'approve' then 'approved' else 'sent_back' end,
      'title', e.title,
      'university', v_uni,
      'university_id', e.university_id,
      'remarks', v_remarks,
      'round', case when p_decision = 'send_back' then v_round end,
      'card', v_card,
      'recipients', case when p_decision = 'send_back' then v_n end))));

  return jsonb_build_object('status', case when p_decision = 'approve' then 'approved' else 'sent_back' end,
                            'card', v_card, 'recipients', v_n);
end;
$function$;

revoke all on function public.review_event_report(uuid, text, text) from public, anon;
grant execute on function public.review_event_report(uuid, text, text) to authenticated;
