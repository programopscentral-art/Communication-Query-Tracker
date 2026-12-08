-- 0062 post_group_actions — "My posts", part 2: Edit all / Delete for a post group (0061 post_group_id)
--
-- Full admins only (is_admin(); read-only admins, staff and the public key are refused with 42501).
-- Both functions lock the group's posts first (FOR UPDATE), so a status change or proof upload in the
-- same moment either waits or is seen — a post that is no longer pending is never written or deleted.
-- Archived posts in a group are always left alone.
--
--   edit_post_group(group, patch)  patch = ONLY the fields the admin changed (whitelist below).
--     Writes them to the group's PENDING posts; published / blocked / restricted / in-progress are kept.
--     A publish time earlier than the current minute is refused. Reminders re-plan through the existing
--     tasks_reminder_sync_trg (publish_at / team). Returns {total, updated, unchanged, done}.
--   delete_post_group(group)  deletes the group's PENDING posts WITHOUT proof images (their reminders
--     cascade; sent Teams cards stay in the log with the post link cleared). Keeps the rest.
--     Returns {total, deleted, kept_done, kept_proof}.
--
-- History: ONE audit_log row per action (entity 'post_group', action 'group_edit' / 'group_delete',
-- changes.post_group = what changed, counts, and each university's result + university_ids so the
-- per-university History page can list it). The per-post History triggers audit_task_change /
-- audit_task_delete skip rows changed inside these functions (transaction-local flag
-- pingboard.group_action, set and cleared by the functions; nobody can set it through the API).
-- Nothing is logged when nothing changed / nothing was deleted.
--
-- Rollback: PingBoard-backups/rollback-0062.sql (+ snapshot-0062-before.json). Deploy the pre-0062 code first.

do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('edit_post_group', 'delete_post_group')) then
    raise exception '0062 stopped: edit_post_group / delete_post_group already exist (already applied?).';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'tasks' and column_name = 'post_group_id') then
    raise exception '0062 stopped: 0061 (tasks.post_group_id) is not applied.';
  end if;
end $$;

-- ── per-post History triggers: skip rows changed by a group action (otherwise identical) ─────────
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

create or replace function public.audit_task_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  -- 0062: a group delete writes one History entry for the whole group instead
  if current_setting('pingboard.group_action', true) = 'on' then
    return old;
  end if;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'task', old.id, 'delete', jsonb_build_object('deleted', jsonb_build_object(
    'university', (select name from universities where id = old.university_id),
    'channel', old.channel,
    'content_type', old.content_type,
    'publish_at', old.publish_at,
    'message', left(coalesce(old.message_content, ''), 80)
  )));
  return old;
end $function$;

-- ── Edit all ─────────────────────────────────────────────────────────────────────────────────────
create function public.edit_post_group(p_group uuid, p_patch jsonb)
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
      'total', n_total, 'updated', n_upd, 'unchanged', n_same, 'done', n_done,
      'kept', kept, 'universities', unis, 'university_ids', uni_ids)));
  end if;

  return jsonb_build_object('total', n_total, 'updated', n_upd, 'unchanged', n_same, 'done', n_done);
end $function$;

-- ── Delete ───────────────────────────────────────────────────────────────────────────────────────
create function public.delete_post_group(p_group uuid)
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
  kept     jsonb := '[]';
  unis     jsonb := '[]';
  uni_ids  jsonb := '[]';
  msg      text;
  v_ch     text;
  v_ct     text;
  v_pub    timestamptz;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only full admins can delete posts.' using errcode = '42501';
  end if;
  if p_group is null then
    raise exception 'No post group given.' using errcode = '22023';
  end if;

  perform set_config('pingboard.group_action', 'on', true);

  for r in
    select t.*, u.name as uni_name, exists (select 1 from post_proofs p where p.task_id = t.id) as has_proof
      from tasks t left join universities u on u.id = t.university_id
     where t.post_group_id = p_group
       and not exists (select 1 from archived_tasks a where a.task_id = t.id)
     order by u.name, t.id
       for update of t
  loop
    n_total := n_total + 1;
    uni_ids := uni_ids || to_jsonb(r.university_id);
    msg := coalesce(msg, r.message_content);
    v_ch := coalesce(v_ch, r.channel); v_ct := coalesce(v_ct, r.content_type); v_pub := coalesce(v_pub, r.publish_at);

    if r.execution_status <> 'pending' then
      n_done := n_done + 1;
      kept := kept || jsonb_build_object('university', r.uni_name, 'status', r.execution_status, 'reason', 'done');
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'kept_done', 'status', r.execution_status);
    elsif r.has_proof then
      n_proof := n_proof + 1;
      kept := kept || jsonb_build_object('university', r.uni_name, 'status', r.execution_status, 'reason', 'proof');
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'kept_proof', 'status', r.execution_status);
    else
      delete from tasks where id = r.id;
      n_del := n_del + 1;
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'deleted');
    end if;
  end loop;

  perform set_config('pingboard.group_action', '', true);

  if n_total = 0 then
    raise exception 'This post no longer exists (deleted or archived).' using errcode = 'P0002';
  end if;

  if n_del > 0 then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'post_group', p_group, 'group_delete', jsonb_build_object('post_group', jsonb_build_object(
      'change', 'deleted', 'message', left(coalesce(msg, ''), 80),
      'channel', v_ch, 'content_type', v_ct, 'publish_at', v_pub,
      'total', n_total, 'deleted', n_del, 'kept_done', n_done, 'kept_proof', n_proof,
      'kept', kept, 'universities', unis, 'university_ids', uni_ids)));
  end if;

  return jsonb_build_object('total', n_total, 'deleted', n_del, 'kept_done', n_done, 'kept_proof', n_proof);
end $function$;

revoke all on function public.edit_post_group(uuid, jsonb), public.delete_post_group(uuid) from public, anon;
grant execute on function public.edit_post_group(uuid, jsonb), public.delete_post_group(uuid) to authenticated;
