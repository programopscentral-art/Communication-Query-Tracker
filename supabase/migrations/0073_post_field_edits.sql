-- 0073 post_field_edits — single-post Edit and Edit all can change more fields again (user, 2026-12-14)
--
-- Replaces the 0066 rule "only the message can be edited after creation":
--   • Editable (signed-in full admins; the 30-minute / status lock still applies — PB030): update type, category,
--     priority, channels, content type, target audience, batches, publish time, poster link, special instructions,
--     message.
--   • Still refused for everyone signed in: university, team (and entry date) — PB031 "Universities and team can't be
--     changed after a post is created. To change these, delete the post and create it again."
--   • A changed publish time must be at least 30 minutes from now and can't be cleared — 22023 "Pick a publish time
--     at least 30 minutes from now." A post must keep at least one channel — 22023 "Pick at least one channel."
--   • "Edited" (content_edited_at / _by) is set by any of these changes.
--   • Poster link: the 0067 rule (http/https or NA) — the trigger for single edits, checked here for Edit all
--     (which runs as the owner, so the per-row triggers don't check it).
--   • Channels: removing a channel deletes its tick, adding one adds an unticked item (0065 trigger, unchanged); the
--     checklist flag never changes, so old posts stay without a checklist.
--   • Reminders: the existing trigger rebuilds them when the publish time changes. NEW: a step that was already SENT
--     for the old time (only Heads-up can be — edits stop 30 minutes before publishing) is sent again for the new
--     time if that time is still ahead (generate_reminder_jobs: a sent row is revived only when its fire time moves
--     to the future; schedule edits make new rows anyway, so this only happens when a post's publish time changes).
--   • History: a single edit lists the changed fields (batches now included); Edit all keeps one entry per action
--     with each changed field from → to.
-- Not affected: + New, status updates, proofs, ticks, Delete, the service role (sheet sync, Sync now) and owner
-- functions (Admin → Lists renames, data migrations).
--
-- Rollback: PingBoard-backups/rollback-0073.sql (restores the live 0066/0062/0051 definitions; deploy the pre-0073
-- app first). Values already changed by edits stay changed.

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'tasks_content_guard'
                   and prosrc like '%Only the message can be changed%') then
    raise exception '0073 stopped: the 0066 guard is not the live one.';
  end if;
end $$;

-- ── 1. guard (single edit and any direct update by a signed-in user) ──────────────────────────────
create or replace function public.tasks_content_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  why text;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- service role (sheet sync) / owner functions (Edit all checks its own rules): unchanged
  end if;

  if tg_op = 'INSERT' then
    new.content_edited_at := null;
    new.content_edited_by := null;
    return new;
  end if;

  -- University and team (and entry date) are fixed after creation, for everyone signed in.
  if (new.university_id, new.team, new.entry_date) is distinct from (old.university_id, old.team, old.entry_date) then
    raise exception 'Universities and team can''t be changed after a post is created. To change these, delete the post and create it again.'
      using errcode = 'PB031';
  end if;

  if (new.update_type, new.category, new.priority, new.channel, new.channels, new.content_type, new.target_audience,
      new.message_content, new.poster_drive_link, new.publish_at, new.special_instructions, new.batches)
     is distinct from
     (old.update_type, old.category, old.priority, old.channel, old.channels, old.content_type, old.target_audience,
      old.message_content, old.poster_drive_link, old.publish_at, old.special_instructions, old.batches) then
    why := post_lock_reason(old.execution_status, old.publish_at);
    if why is not null then
      raise exception '%. This post can''t be edited.', why using errcode = 'PB030';
    end if;
    if new.publish_at is distinct from old.publish_at
       and (new.publish_at is null or new.publish_at <= now() + interval '30 minutes') then
      raise exception 'Pick a publish time at least 30 minutes from now.' using errcode = '22023';
    end if;
    if new.channels is distinct from old.channels and coalesce(cardinality(new.channels), 0) = 0 then
      raise exception 'Pick at least one channel.' using errcode = '22023';
    end if;
    new.content_edited_at := now();
    new.content_edited_by := auth.uid();
  else
    new.content_edited_at := old.content_edited_at;
    new.content_edited_by := old.content_edited_by;
  end if;
  return new;
end $function$;

-- ── 2. Edit all ───────────────────────────────────────────────────────────────────────────────────
create or replace function public.edit_post_group(p_group uuid, p_patch jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  allowed constant text[] := array['update_type', 'category', 'priority', 'channels', 'content_type',
    'target_audience', 'message_content', 'poster_drive_link', 'publish_at', 'special_instructions', 'batches'];
  k        text;
  v_pub    timestamptz;
  v_bat    text[];
  v_chs    text[];
  r        record;
  n        int;
  n_total  int := 0;
  n_upd    int := 0;
  n_same   int := 0;
  n_done   int := 0;
  n_locked int := 0;
  kept     jsonb := '[]';
  unis     jsonb := '[]';
  uni_ids  jsonb := '[]';
  fields   jsonb;
  msg      text;
  old_j    jsonb;
  fv       jsonb;
  tv       jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only full admins can edit posts.' using errcode = '42501';
  end if;
  if p_group is null then
    raise exception 'No post group given.' using errcode = '22023';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k in ('team', 'university_id', 'university') then
      raise exception 'Universities and team can''t be changed after a post is created. To change these, delete the post and create it again.'
        using errcode = '22023';
    end if;
    if not (k = any(allowed)) then
      raise exception 'The field "%" can''t be changed for a group.', k using errcode = '22023';
    end if;
  end loop;

  if p_patch ? 'publish_at' then
    if jsonb_typeof(p_patch -> 'publish_at') = 'null' or coalesce(p_patch ->> 'publish_at', '') = '' then
      raise exception 'Pick a publish time at least 30 minutes from now.' using errcode = '22023';
    end if;
    v_pub := (p_patch ->> 'publish_at')::timestamptz;
    if v_pub <= now() + interval '30 minutes' then
      raise exception 'Pick a publish time at least 30 minutes from now.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'batches' then
    if jsonb_typeof(p_patch -> 'batches') = 'array' then
      select array_agg(x) into v_bat from jsonb_array_elements_text(p_patch -> 'batches') x;
    elsif jsonb_typeof(p_patch -> 'batches') <> 'null' then
      raise exception 'Batches must be a list.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'channels' then   -- canonical names, no duplicates (0065); never empty
    if jsonb_typeof(p_patch -> 'channels') = 'array' then
      v_chs := public.channels_from_text((select string_agg(x, ', ') from jsonb_array_elements_text(p_patch -> 'channels') x));
    elsif jsonb_typeof(p_patch -> 'channels') <> 'null' then
      raise exception 'Channels must be a list.' using errcode = '22023';
    end if;
    if coalesce(cardinality(v_chs), 0) = 0 then
      raise exception 'Pick at least one channel.' using errcode = '22023';
    end if;
  end if;
  -- 0067: the poster link rule (the row trigger doesn't check owner functions)
  if p_patch ? 'poster_drive_link' and not public.link_value_ok(p_patch ->> 'poster_drive_link') then
    raise exception 'Poster Drive link: Enter a link starting with http:// or https://' using errcode = 'PB032';
  end if;

  perform set_config('pingboard.group_action', 'on', true);

  for r in
    select t.*, u.name as uni_name
      from tasks t left join universities u on u.id = t.university_id
     where t.post_group_id = p_group
       and not exists (select 1 from archived_tasks a where a.task_id = t.id)
       and (t.university_id is null or t.university_id not in (select concealed_university_ids()))   -- 0060
     order by u.name, t.id
       for update of t
  loop
    n_total := n_total + 1;
    uni_ids := uni_ids || to_jsonb(r.university_id);
    msg := coalesce(msg, coalesce(p_patch ->> 'message_content', r.message_content));

    if r.execution_status <> 'pending' then
      n_done := n_done + 1;
      kept := kept || jsonb_build_object('university', r.uni_name, 'status', r.execution_status);
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'kept_done', 'status', r.execution_status);
      continue;
    end if;
    -- 0063: less than 30 minutes to publish (or past it) → locked, left as it is
    if public.post_lock_reason(r.execution_status, r.publish_at) is not null then
      n_locked := n_locked + 1;
      kept := kept || jsonb_build_object('university', r.uni_name, 'status', r.execution_status, 'reason', 'locked');
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'kept_locked', 'status', r.execution_status);
      continue;
    end if;

    -- Only the keys in the patch are written, and only where this post's value differs
    -- (batches / channels compared as sets). "Edited" is stamped in the same statement.
    update tasks t set
      update_type          = case when p_patch ? 'update_type'          then nullif(p_patch ->> 'update_type', '')          else t.update_type end,
      category             = case when p_patch ? 'category'             then nullif(p_patch ->> 'category', '')             else t.category end,
      priority             = case when p_patch ? 'priority'             then coalesce(nullif(p_patch ->> 'priority', ''), 'Normal') else t.priority end,
      content_type         = case when p_patch ? 'content_type'         then nullif(p_patch ->> 'content_type', '')         else t.content_type end,
      target_audience      = case when p_patch ? 'target_audience'      then nullif(p_patch ->> 'target_audience', '')      else t.target_audience end,
      message_content      = case when p_patch ? 'message_content'      then nullif(p_patch ->> 'message_content', '')      else t.message_content end,
      poster_drive_link    = case when p_patch ? 'poster_drive_link'    then nullif(btrim(p_patch ->> 'poster_drive_link'), '') else t.poster_drive_link end,
      special_instructions = case when p_patch ? 'special_instructions' then nullif(p_patch ->> 'special_instructions', '') else t.special_instructions end,
      publish_at           = case when p_patch ? 'publish_at'           then v_pub                                         else t.publish_at end,
      batches              = case when p_patch ? 'batches'              then v_bat                                         else t.batches end,
      channels             = case when p_patch ? 'channels'             then v_chs                                         else t.channels end,
      updated_by           = auth.uid(),
      content_edited_at    = now(),
      content_edited_by    = auth.uid()
     where t.id = r.id
       and (   (p_patch ? 'update_type'          and t.update_type          is distinct from nullif(p_patch ->> 'update_type', ''))
            or (p_patch ? 'category'             and t.category             is distinct from nullif(p_patch ->> 'category', ''))
            or (p_patch ? 'priority'             and t.priority             is distinct from coalesce(nullif(p_patch ->> 'priority', ''), 'Normal'))
            or (p_patch ? 'content_type'         and t.content_type         is distinct from nullif(p_patch ->> 'content_type', ''))
            or (p_patch ? 'target_audience'      and t.target_audience      is distinct from nullif(p_patch ->> 'target_audience', ''))
            or (p_patch ? 'message_content'      and t.message_content      is distinct from nullif(p_patch ->> 'message_content', ''))
            or (p_patch ? 'poster_drive_link'    and t.poster_drive_link    is distinct from nullif(btrim(p_patch ->> 'poster_drive_link'), ''))
            or (p_patch ? 'special_instructions' and t.special_instructions is distinct from nullif(p_patch ->> 'special_instructions', ''))
            or (p_patch ? 'publish_at'           and t.publish_at           is distinct from v_pub)
            or (p_patch ? 'batches'  and (select array_agg(x order by x) from unnest(t.batches) x)
                                         is distinct from (select array_agg(x order by x) from unnest(v_bat) x))
            or (p_patch ? 'channels' and (select array_agg(x order by x) from unnest(t.channels) x)
                                         is distinct from (select array_agg(x order by x) from unnest(v_chs) x)));
    get diagnostics n = row_count;

    if n = 1 then
      n_upd := n_upd + 1;
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'updated');
      if fields is null then              -- from → to, as seen on the first updated post
        fields := '{}'::jsonb;
        old_j := to_jsonb(r);
        for k in select jsonb_object_keys(p_patch) loop
          fv := old_j -> k;
          tv := p_patch -> k;
          if k = 'message_content' then
            fv := to_jsonb(left(coalesce(old_j ->> k, ''), 80));
            tv := to_jsonb(left(coalesce(p_patch ->> k, ''), 80));
          elsif k = 'publish_at' then
            tv := to_jsonb(v_pub);
          elsif k = 'channels' then
            tv := to_jsonb(v_chs);
          end if;
          if fv is distinct from tv then
            fields := fields || jsonb_build_object(k, jsonb_build_object('from', fv, 'to', tv));
          end if;
        end loop;
      end if;
    else
      n_same := n_same + 1;
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'unchanged');
    end if;
  end loop;

  perform set_config('pingboard.group_action', '', true);

  if n_total = 0 then
    raise exception 'This post no longer exists (deleted or archived).' using errcode = 'P0002';
  end if;

  if n_upd > 0 then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'post_group', p_group, 'group_edit', jsonb_build_object('post_group', jsonb_build_object(
      'change', 'edited', 'message', left(coalesce(msg, ''), 80), 'fields', fields,
      'total', n_total, 'updated', n_upd, 'unchanged', n_same, 'done', n_done, 'locked', n_locked,
      'kept', kept, 'universities', unis, 'university_ids', uni_ids)));
  end if;

  return jsonb_build_object('total', n_total, 'updated', n_upd, 'unchanged', n_same, 'done', n_done, 'locked', n_locked);
end $function$;

-- ── 3. History for single edits: batches listed too ──────────────────────────────────────────────
create or replace function public.audit_task_change()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  ch     jsonb := '{}'::jsonb;
  edited text[] := '{}';
begin
  -- 0062: a group edit writes one History entry for the whole group instead
  if current_setting('pingboard.group_action', true) = 'on' then
    return new;
  end if;

  -- outcome fields (status / actual / blocker)
  if new.execution_status is distinct from old.execution_status then
    ch := ch || jsonb_build_object('status', jsonb_build_object('from', old.execution_status, 'to', new.execution_status));
  end if;
  if new.issue_blocker is distinct from old.issue_blocker then
    ch := ch || jsonb_build_object('issue_blocker', jsonb_build_object('from', old.issue_blocker, 'to', new.issue_blocker));
  end if;
  if new.actual_publish_date is distinct from old.actual_publish_date then
    ch := ch || jsonb_build_object('actual_publish_date', jsonb_build_object('from', old.actual_publish_date, 'to', new.actual_publish_date));
  end if;

  -- content edits → collect changed field names
  if new.team              is distinct from old.team              then edited := array_append(edited, 'team'); end if;
  if new.update_type       is distinct from old.update_type       then edited := array_append(edited, 'update_type'); end if;
  if new.category          is distinct from old.category          then edited := array_append(edited, 'category'); end if;
  if new.priority          is distinct from old.priority          then edited := array_append(edited, 'priority'); end if;
  if new.channel           is distinct from old.channel           then edited := array_append(edited, 'channel'); end if;
  if new.content_type      is distinct from old.content_type      then edited := array_append(edited, 'content_type'); end if;
  if new.target_audience   is distinct from old.target_audience   then edited := array_append(edited, 'target_audience'); end if;
  if new.message_content   is distinct from old.message_content   then edited := array_append(edited, 'message'); end if;
  if new.poster_drive_link is distinct from old.poster_drive_link then edited := array_append(edited, 'poster'); end if;
  if new.publish_at        is distinct from old.publish_at        then edited := array_append(edited, 'publish_at'); end if;
  if new.special_instructions is distinct from old.special_instructions then edited := array_append(edited, 'special_instructions'); end if;
  if new.batches           is distinct from old.batches           then edited := array_append(edited, 'batches'); end if;   -- 0073
  if new.university_id     is distinct from old.university_id     then edited := array_append(edited, 'university'); end if;
  if array_length(edited, 1) is not null then
    ch := ch || jsonb_build_object('edited', to_jsonb(edited));
  end if;

  if ch <> '{}'::jsonb then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'task', new.id, case when ch ? 'edited' then 'edit' else 'update' end, ch);
  end if;
  return new;
end $function$;

-- ── 4. Reminders: a step already sent for the OLD publish time is sent again for the new one ─────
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
    set fire_at         = excluded.fire_at,
        step            = excluded.step,
        status          = 'pending',
        attempts        = 0,
        claimed_at      = null,
        error           = null,
        skip_reason     = null,
        -- 0073: a re-armed SENT step starts clean (the card it sent stays in the Teams card log)
        sent_at         = case when reminder_jobs.status = 'sent' then null else reminder_jobs.sent_at end,
        sent_via        = case when reminder_jobs.status = 'sent' then null else reminder_jobs.sent_via end,
        teams_card_id   = case when reminder_jobs.status = 'sent' then null else reminder_jobs.teams_card_id end,
        wa_message_id   = case when reminder_jobs.status = 'sent' then null else reminder_jobs.wa_message_id end,
        delivery_status = case when reminder_jobs.status = 'sent' then null else reminder_jobs.delivery_status end,
        delivery_at     = case when reminder_jobs.status = 'sent' then null else reminder_jobs.delivery_at end
    where reminder_jobs.status = 'pending'
       or (reminder_jobs.status in ('cancelled', 'skipped') and excluded.fire_at > now())
       -- 0073: the post's publish time moved and this step's new time is still ahead → send it again
       or (reminder_jobs.status = 'sent' and excluded.fire_at > now() and excluded.fire_at <> reminder_jobs.fire_at);

  delete from reminder_jobs j
  where j.task_id = p_task_id
    and j.status = 'pending'
    and j.offset_min <> 0
    and not exists (
      select 1 from reminder_steps s
      cross join lateral step_recipients(t, s.roles, s.only_ticked) r
      where s.enabled and s.offset_min = j.offset_min and r.boa_id = j.boa_id);
end $function$;
