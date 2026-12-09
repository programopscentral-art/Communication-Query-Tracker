-- 0064 edit_lock_followup — PB-02 follow-up (user, 2026-12-09)
--
-- 1. Team and university changes also set "Edited" (content_edited_at / _by), in single-post Edit and Edit all.
-- 2. A post that is In progress is locked with its own reason: "Locked: in progress"
--    (published / blocked / restricted stay "Locked: published / blocked").
-- 3. Single-post Edit and Edit all refuse a NEW publish time less than 30 minutes away:
--    "Pick a publish time at least 30 minutes from now." (SQLSTATE 22023). Clearing the publish time is allowed.
--    + New (insert), the service role (cron sheet sync) and database owner functions are unchanged.
-- Delete is unchanged (not time-locked; Delete / Delete selected remove pending posts without proof only).
--
-- Rollback: PingBoard-backups/rollback-0064.sql (restores the 0063 versions of the three functions).

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'tasks_content_guard') then
    raise exception '0064 stopped: 0063 is not applied.';
  end if;
end $$;

-- ── 1. lock reason: "in progress" gets its own text ─────────────────────────────────────────────
create or replace function public.post_lock_reason(p_status public.execution_status, p_publish_at timestamptz)
 returns text
 language sql
 stable
 set search_path to 'public'
as $function$
  select case
    when p_status = 'in_progress'::execution_status then 'Locked: in progress'
    when p_status is distinct from 'pending'::execution_status then 'Locked: published / blocked'
    when p_publish_at is not null and p_publish_at <= now() + interval '30 minutes' then 'Locked: less than 30 minutes to publish'
  end
$function$;

-- ── 2. guard: team / university stamp "Edited"; a new publish time must be 30+ minutes away ─────
create or replace function public.tasks_content_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  why     text;
  stamp   boolean;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- service role / owner functions: unchanged
  end if;

  if tg_op = 'INSERT' then
    new.content_edited_at := null;
    new.content_edited_by := null;
    return new;
  end if;

  -- UPDATE
  stamp := (new.team, new.university_id, new.update_type, new.category, new.priority, new.channel, new.content_type,
            new.target_audience, new.message_content, new.poster_drive_link, new.publish_at, new.special_instructions,
            new.batches)
           is distinct from
           (old.team, old.university_id, old.update_type, old.category, old.priority, old.channel, old.content_type,
            old.target_audience, old.message_content, old.poster_drive_link, old.publish_at, old.special_instructions,
            old.batches);
  if stamp then
    why := post_lock_reason(old.execution_status, old.publish_at);
    if why is not null then
      raise exception '%. This post can''t be edited.', why using errcode = 'PB030';
    end if;
    if new.publish_at is distinct from old.publish_at and new.publish_at is not null
       and new.publish_at <= now() + interval '30 minutes' then
      raise exception 'Pick a publish time at least 30 minutes from now.' using errcode = '22023';
    end if;
    new.content_edited_at := now();
    new.content_edited_by := auth.uid();
  else
    new.content_edited_at := old.content_edited_at;
    new.content_edited_by := old.content_edited_by;
  end if;
  return new;
end $function$;

-- ── 3. Edit all: team stamps "Edited"; new publish time 30+ minutes away ────────────────────────
create or replace function public.edit_post_group(p_group uuid, p_patch jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  allowed constant text[] := array['team', 'update_type', 'category', 'priority', 'channel', 'content_type',
    'target_audience', 'message_content', 'poster_drive_link', 'publish_at', 'special_instructions', 'batches'];
  k        text;
  v_pub    timestamptz;
  v_bat    text[];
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
    if not (k = any(allowed)) then
      raise exception 'The field "%" can''t be changed for a group.', k using errcode = '22023';
    end if;
  end loop;
  if p_patch ? 'publish_at' and jsonb_typeof(p_patch -> 'publish_at') <> 'null' then
    v_pub := (p_patch ->> 'publish_at')::timestamptz;
    if v_pub <= now() + interval '30 minutes' then   -- 0064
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

  perform set_config('pingboard.group_action', 'on', true);

  for r in
    select t.*, u.name as uni_name
      from tasks t left join universities u on u.id = t.university_id
     where t.post_group_id = p_group
       and not exists (select 1 from archived_tasks a where a.task_id = t.id)
       and (t.university_id is null or t.university_id not in (select concealed_university_ids()))   -- 0060: concealed posts are left as they are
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

    update tasks t set
      team                 = case when p_patch ? 'team'                 then nullif(p_patch ->> 'team', '')                 else t.team end,
      update_type          = case when p_patch ? 'update_type'          then nullif(p_patch ->> 'update_type', '')          else t.update_type end,
      category             = case when p_patch ? 'category'             then nullif(p_patch ->> 'category', '')             else t.category end,
      priority             = case when p_patch ? 'priority'             then coalesce(nullif(p_patch ->> 'priority', ''), 'Normal') else t.priority end,
      channel              = case when p_patch ? 'channel'              then nullif(p_patch ->> 'channel', '')              else t.channel end,
      content_type         = case when p_patch ? 'content_type'         then nullif(p_patch ->> 'content_type', '')         else t.content_type end,
      target_audience      = case when p_patch ? 'target_audience'      then nullif(p_patch ->> 'target_audience', '')      else t.target_audience end,
      message_content      = case when p_patch ? 'message_content'      then nullif(p_patch ->> 'message_content', '')      else t.message_content end,
      poster_drive_link    = case when p_patch ? 'poster_drive_link'    then nullif(p_patch ->> 'poster_drive_link', '')    else t.poster_drive_link end,
      special_instructions = case when p_patch ? 'special_instructions' then nullif(p_patch ->> 'special_instructions', '') else t.special_instructions end,
      publish_at           = case when p_patch ? 'publish_at'           then v_pub                                         else t.publish_at end,
      batches              = case when p_patch ? 'batches'              then v_bat                                         else t.batches end,
      updated_by           = auth.uid()
     where t.id = r.id
       and (   (p_patch ? 'team'                 and t.team                 is distinct from nullif(p_patch ->> 'team', ''))
            or (p_patch ? 'update_type'          and t.update_type          is distinct from nullif(p_patch ->> 'update_type', ''))
            or (p_patch ? 'category'             and t.category             is distinct from nullif(p_patch ->> 'category', ''))
            or (p_patch ? 'priority'             and t.priority             is distinct from coalesce(nullif(p_patch ->> 'priority', ''), 'Normal'))
            or (p_patch ? 'channel'              and t.channel              is distinct from nullif(p_patch ->> 'channel', ''))
            or (p_patch ? 'content_type'         and t.content_type         is distinct from nullif(p_patch ->> 'content_type', ''))
            or (p_patch ? 'target_audience'      and t.target_audience      is distinct from nullif(p_patch ->> 'target_audience', ''))
            or (p_patch ? 'message_content'      and t.message_content      is distinct from nullif(p_patch ->> 'message_content', ''))
            or (p_patch ? 'poster_drive_link'    and t.poster_drive_link    is distinct from nullif(p_patch ->> 'poster_drive_link', ''))
            or (p_patch ? 'special_instructions' and t.special_instructions is distinct from nullif(p_patch ->> 'special_instructions', ''))
            or (p_patch ? 'publish_at'           and t.publish_at           is distinct from v_pub)
            or (p_patch ? 'batches'              and t.batches              is distinct from v_bat));
    get diagnostics n = row_count;

    if n = 1 then
      -- 0063 / 0064: "Edited" time — when any content field (team included) actually changed
      update tasks t set content_edited_at = now(), content_edited_by = auth.uid()
       where t.id = r.id
         and (t.team, t.update_type, t.category, t.priority, t.channel, t.content_type, t.target_audience,
              t.message_content, t.poster_drive_link, t.publish_at, t.special_instructions, t.batches)
             is distinct from
             (r.team, r.update_type, r.category, r.priority, r.channel, r.content_type, r.target_audience,
              r.message_content, r.poster_drive_link, r.publish_at, r.special_instructions, r.batches);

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
          end if;
          fields := fields || jsonb_build_object(k, jsonb_build_object('from', fv, 'to', tv));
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
