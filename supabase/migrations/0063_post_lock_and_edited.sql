-- 0063 post_lock_and_edited — PB-02: 30-minute lock, Delete selected, "Edited" time
--
-- 1. 30-MINUTE EDIT LOCK (fixed here; no setting anywhere). A post's CONTENT can be edited only while it is
--    PENDING and its publish time is MORE than 30 minutes away (no publish time = editable while pending).
--    DELETING is not time-locked (user, 2026-12-09): the rules from before stay (a post with proof images
--    can't be deleted; Delete / Delete selected remove only pending posts without proof).
--    post_lock_reason(status, publish_at) says why a post is locked (NULL = editable).
--    Guard trigger tasks_content_guard_trg refuses, for every signed-in user (full admins included), an UPDATE
--    that changes a content column of a locked post (SQLSTATE PB030, message starts "Locked: …").
--    Content columns: team, university, update type, category, priority, channel,
--    content type, audience, message, poster, publish time, instructions, batches.
--    NOT affected: status / issue / actual publish (staff updates and admin status changes), proof uploads
--    (proof_count), anything the service role does (cron sheet sync, senders) and database functions that run
--    as their owner (Admin → Lists batch rename, …).
--    Edit all (SECURITY DEFINER, so the trigger doesn't see it) checks the same rule itself: locked posts are
--    skipped and listed ("locked") in the result and the History entry.
--
-- 2. "EDITED" TIME: tasks.content_edited_at / content_edited_by = when / who last changed the post's content
--    (message, channel, content type, publish time, poster, instructions, batches, audience, priority, category,
--    update type). Set by the trigger for a signed-in user's edit (single-post Edit) and by edit_post_group
--    (Edit all). Status changes, proof uploads, team / university changes and the sheet sync don't set it.
--    Nobody can set or change it directly: for signed-in users the trigger always overwrites it (NULL on insert).
--
-- 3. DELETE SELECTED: delete_post_groups(groups[]) — the same rules as delete_post_group across several groups,
--    ONE History entry for the whole action (entity 'post_group', action 'groups_delete', change
--    'deleted_selected'; university_ids lists every affected university, so each university's History shows it).
--    delete_post_group(group) keeps its own History entry ('group_delete'); its rules are unchanged.
--
-- Rollback: PingBoard-backups/rollback-0063.sql (+ snapshot-0063-before.json). Deploy the pre-0063 code first.

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'tasks' and column_name = 'content_edited_at') then
    raise exception '0063 stopped: tasks.content_edited_at already exists (already applied?).';
  end if;
  if not exists (select 1 from pg_proc where proname = 'concealed_university_ids') then
    raise exception '0063 stopped: 0060 (concealed universities) is not applied.';
  end if;
end $$;

-- ── 1. columns ───────────────────────────────────────────────────────────────────────────────────
alter table public.tasks add column content_edited_at timestamptz, add column content_edited_by uuid;
comment on column public.tasks.content_edited_at is
  'When the post''s content was last edited (single-post Edit / Edit all). NULL = never. Set by the database only (0063).';
comment on column public.tasks.content_edited_by is 'Who made that edit (auth user id). Set by the database only (0063).';

-- ── 2. the lock rule (fixed: 30 minutes) ─────────────────────────────────────────────────────────
create function public.post_lock_reason(p_status public.execution_status, p_publish_at timestamptz)
 returns text
 language sql
 stable
 set search_path to 'public'
as $function$
  select case
    when p_status is distinct from 'pending'::execution_status then 'Locked: published / blocked'
    when p_publish_at is not null and p_publish_at <= now() + interval '30 minutes' then 'Locked: less than 30 minutes to publish'
  end
$function$;
revoke all on function public.post_lock_reason(public.execution_status, timestamptz) from public, anon;
grant execute on function public.post_lock_reason(public.execution_status, timestamptz) to authenticated;

-- ── 3. guard trigger: lock + "Edited" stamp ──────────────────────────────────────────────────────
create function public.tasks_content_guard()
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
  stamp := (new.update_type, new.category, new.priority, new.channel, new.content_type, new.target_audience,
            new.message_content, new.poster_drive_link, new.publish_at, new.special_instructions, new.batches)
           is distinct from
           (old.update_type, old.category, old.priority, old.channel, old.content_type, old.target_audience,
            old.message_content, old.poster_drive_link, old.publish_at, old.special_instructions, old.batches);
  if stamp or (new.team, new.university_id) is distinct from (old.team, old.university_id) then
    why := post_lock_reason(old.execution_status, old.publish_at);
    if why is not null then
      raise exception '%. This post can''t be edited.', why using errcode = 'PB030';
    end if;
  end if;
  if stamp then
    new.content_edited_at := now();
    new.content_edited_by := auth.uid();
  else
    new.content_edited_at := old.content_edited_at;
    new.content_edited_by := old.content_edited_by;
  end if;
  return new;
end $function$;
revoke all on function public.tasks_content_guard() from public, anon, authenticated;

-- BEFORE triggers run in name order: this one first (before keep_creation / set_updated_at / staff guard).
create trigger tasks_content_guard_trg before insert or update on public.tasks
  for each row execute function public.tasks_content_guard();

-- ── 4. Edit all: skip locked posts, stamp "Edited" ───────────────────────────────────────────────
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
    if v_pub < date_trunc('minute', now()) then
      raise exception 'Publish time can''t be in the past. Pick a time from now on.' using errcode = '22023';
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
      -- 0063: "Edited" time — only when a content field other than team actually changed
      update tasks t set content_edited_at = now(), content_edited_by = auth.uid()
       where t.id = r.id
         and (t.update_type, t.category, t.priority, t.channel, t.content_type, t.target_audience,
              t.message_content, t.poster_drive_link, t.publish_at, t.special_instructions, t.batches)
             is distinct from
             (r.update_type, r.category, r.priority, r.channel, r.content_type, r.target_audience,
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

-- ── 5. Delete / Delete selected: one shared body (same rules as 0062's delete_post_group) ─────────────────────────────────────────────────
-- Internal: not callable through the API (only by the two functions below, which check is_admin()).
create function public.post_groups_delete_internal(p_groups uuid[], p_single boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  r        record;
  n_total  int := 0;
  n_del    int := 0;
  n_done   int := 0;
  n_proof  int := 0;
  n_groups int;
  kept     jsonb := '[]';
  unis     jsonb := '[]';
  uni_ids  jsonb := '[]';
  msgs     jsonb := '[]';
  msg      text;
  v_ch     text;
  v_ct     text;
  v_pub    timestamptz;
  seen     uuid[] := '{}';
begin
  perform set_config('pingboard.group_action', 'on', true);

  for r in
    select t.*, u.name as uni_name, exists (select 1 from post_proofs p where p.task_id = t.id) as has_proof
      from tasks t left join universities u on u.id = t.university_id
     where t.post_group_id = any(p_groups)
       and not exists (select 1 from archived_tasks a where a.task_id = t.id)
       and (t.university_id is null or t.university_id not in (select concealed_university_ids()))   -- 0060: concealed posts are left as they are
     order by t.post_group_id, u.name, t.id
       for update of t
  loop
    n_total := n_total + 1;
    if not (r.university_id = any(seen)) and r.university_id is not null then
      seen := seen || r.university_id;
      uni_ids := uni_ids || to_jsonb(r.university_id);
    end if;
    msg := coalesce(msg, r.message_content);
    v_ch := coalesce(v_ch, r.channel); v_ct := coalesce(v_ct, r.content_type); v_pub := coalesce(v_pub, r.publish_at);
    if not exists (select 1 from jsonb_array_elements(msgs) m where m ->> 'group' = r.post_group_id::text) then
      msgs := msgs || jsonb_build_object('group', r.post_group_id, 'message', left(coalesce(r.message_content, ''), 80));
    end if;

    if r.execution_status <> 'pending' then
      n_done := n_done + 1;
      kept := kept || jsonb_build_object('university', r.uni_name, 'status', r.execution_status, 'reason', 'done');
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'kept_done', 'status', r.execution_status, 'group', r.post_group_id);
    elsif r.has_proof then
      n_proof := n_proof + 1;
      kept := kept || jsonb_build_object('university', r.uni_name, 'status', r.execution_status, 'reason', 'proof');
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'kept_proof', 'status', r.execution_status, 'group', r.post_group_id);
    else
      delete from tasks where id = r.id;
      n_del := n_del + 1;
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'deleted', 'group', r.post_group_id);
    end if;
  end loop;

  perform set_config('pingboard.group_action', '', true);

  if n_total = 0 then
    raise exception '%', case when p_single then 'This post no longer exists (deleted or archived).'
                              else 'The selected posts no longer exist (deleted or archived).' end
      using errcode = 'P0002';
  end if;
  n_groups := jsonb_array_length(msgs);

  if n_del > 0 then
    if p_single then
      insert into audit_log (actor_id, entity, entity_id, action, changes)
      values (auth.uid(), 'post_group', p_groups[1], 'group_delete', jsonb_build_object('post_group', jsonb_build_object(
        'change', 'deleted', 'message', left(coalesce(msg, ''), 80),
        'channel', v_ch, 'content_type', v_ct, 'publish_at', v_pub,
        'total', n_total, 'deleted', n_del, 'kept_done', n_done, 'kept_proof', n_proof,
        'kept', kept, 'universities', unis, 'university_ids', uni_ids)));
    else
      insert into audit_log (actor_id, entity, entity_id, action, changes)
      values (auth.uid(), 'post_group', null, 'groups_delete', jsonb_build_object('post_group', jsonb_build_object(
        'change', 'deleted_selected', 'groups', n_groups, 'messages', msgs,
        'message', case when n_groups = 1 then left(coalesce(msg, ''), 80) else '' end,
        'total', n_total, 'deleted', n_del, 'kept_done', n_done, 'kept_proof', n_proof,
        'kept', kept, 'universities', unis, 'university_ids', uni_ids)));
    end if;
  end if;

  return jsonb_build_object('groups', n_groups, 'total', n_total, 'deleted', n_del,
                            'kept_done', n_done, 'kept_proof', n_proof);
end $function$;
revoke all on function public.post_groups_delete_internal(uuid[], boolean) from public, anon, authenticated;

create or replace function public.delete_post_group(p_group uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only full admins can delete posts.' using errcode = '42501';
  end if;
  if p_group is null then
    raise exception 'No post group given.' using errcode = '22023';
  end if;
  return public.post_groups_delete_internal(array[p_group], true);
end $function$;

create function public.delete_post_groups(p_groups uuid[])
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only full admins can delete posts.' using errcode = '42501';
  end if;
  if p_groups is null or cardinality(p_groups) = 0 then
    raise exception 'Select at least one post.' using errcode = '22023';
  end if;
  if cardinality(p_groups) > 200 then
    raise exception 'Select at most 200 posts at a time.' using errcode = '22023';
  end if;
  return public.post_groups_delete_internal(p_groups, false);
end $function$;
revoke all on function public.delete_post_groups(uuid[]) from public, anon;
grant execute on function public.delete_post_groups(uuid[]) to authenticated;
