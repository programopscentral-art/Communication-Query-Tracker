-- 0066 message_only_edits — after creation, ONLY a post's message can be edited (user, 2026-12-09)
--
-- 1. tasks_content_guard (signed-in users — full admins included): an update that changes any of university,
--    team, update type, category, priority, channel(s), content type, target audience, poster link, publish time,
--    special instructions, batches or entry date is refused:
--    "Only the message can be changed after a post is created. To change anything else, delete the post and
--    create it again." (SQLSTATE PB031). The 30-minute / status lock still applies to message edits (PB030).
--    "Edited" is set only by a message change. Status / issue / actual publish time are not content (unchanged).
--    The 0064 rule "a new publish time must be 30+ minutes away" is gone (the publish time can't change any more).
-- 2. edit_post_group (Edit all) accepts only {"message_content": …}; anything else is refused with the same
--    sentence (22023). Pending, unlocked posts only (as before); one History entry per action (as before).
-- Not affected: + New (insert), Delete / Delete selected, status updates, proofs, channel ticks, the service role
-- (scheduled sheet sync; the app's "Sync now" also uses it from 0066) and database owner functions (Admin → Lists
-- renames, data migrations).
--
-- Rollback: PingBoard-backups/rollback-0066.sql (restores the 0064 guard and the 0065 edit_post_group).

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'set_channel_tick') then
    raise exception '0066 stopped: 0065 is not applied.';
  end if;
end $$;

-- ── 1. guard: only the message can change ───────────────────────────────────────────────────────
create or replace function public.tasks_content_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  why text;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- service role (sheet sync) / owner functions: unchanged
  end if;

  if tg_op = 'INSERT' then
    new.content_edited_at := null;
    new.content_edited_by := null;
    return new;
  end if;

  -- UPDATE: every content field except the message is fixed after creation (for everyone signed in).
  if (new.university_id, new.team, new.update_type, new.category, new.priority, new.channel, new.channels,
      new.content_type, new.target_audience, new.poster_drive_link, new.publish_at, new.special_instructions,
      new.batches, new.entry_date)
     is distinct from
     (old.university_id, old.team, old.update_type, old.category, old.priority, old.channel, old.channels,
      old.content_type, old.target_audience, old.poster_drive_link, old.publish_at, old.special_instructions,
      old.batches, old.entry_date) then
    raise exception 'Only the message can be changed after a post is created. To change anything else, delete the post and create it again.'
      using errcode = 'PB031';
  end if;

  if new.message_content is distinct from old.message_content then
    why := post_lock_reason(old.execution_status, old.publish_at);
    if why is not null then
      raise exception '%. This post can''t be edited.', why using errcode = 'PB030';
    end if;
    new.content_edited_at := now();
    new.content_edited_by := auth.uid();
  else
    new.content_edited_at := old.content_edited_at;
    new.content_edited_by := old.content_edited_by;
  end if;
  return new;
end $function$;

-- ── 2. Edit all: the message only ────────────────────────────────────────────────────────────────
create or replace function public.edit_post_group(p_group uuid, p_patch jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  k        text;
  v_msg    text;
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
    if k <> 'message_content' then
      raise exception 'Only the message can be changed after a post is created. To change anything else, delete the post and create it again.'
        using errcode = '22023';
    end if;
  end loop;
  v_msg := nullif(p_patch ->> 'message_content', '');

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

    update tasks t
       set message_content   = v_msg,
           updated_by        = auth.uid(),
           content_edited_at = now(),          -- "Edited": a message change (the only edit there is)
           content_edited_by = auth.uid()
     where t.id = r.id
       and t.message_content is distinct from v_msg;
    get diagnostics n = row_count;

    if n = 1 then
      n_upd := n_upd + 1;
      unis := unis || jsonb_build_object('id', r.university_id, 'name', r.uni_name, 'result', 'updated');
      if fields is null then   -- from → to, as seen on the first updated post
        fields := jsonb_build_object('message_content', jsonb_build_object(
          'from', to_jsonb(left(coalesce(r.message_content, ''), 80)), 'to', to_jsonb(left(coalesce(v_msg, ''), 80))));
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
      'change', 'edited', 'message', left(coalesce(v_msg, ''), 80), 'fields', fields,
      'total', n_total, 'updated', n_upd, 'unchanged', n_same, 'done', n_done, 'locked', n_locked,
      'kept', kept, 'universities', unis, 'university_ids', uni_ids)));
  end if;

  return jsonb_build_object('total', n_total, 'updated', n_upd, 'unchanged', n_same, 'done', n_done, 'locked', n_locked);
end $function$;
