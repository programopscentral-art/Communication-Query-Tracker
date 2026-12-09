-- 0065 channel_checklist — PB-05: several channels per post, staff tick each one as they publish it
--
-- 1. tasks.channels text[] — the post's channels (canonical names). tasks.channel (text) stays, always
--    = the channels joined with ", " (kept by trigger tasks_channels_sync_trg), so Teams cards, exports, History,
--    the WhatsApp texts and the sheet sync keep working unchanged and show every channel.
--    channels_from_text(text) maps a written channel to the list: "Student App and Whatsapp" →
--    {Student App, Student Whatsapp}, "Parent App and Whatsapp" → {Parent App, Parent Whatsapp},
--    "Parent WhatsApp" → {Parent Whatsapp}; "a, b" / "a + b" are split; anything else is kept as one channel.
--    Whoever writes only channel (sheet sync, old code) gets channels filled from it; whoever writes channels
--    gets channel recomputed.
-- 2. Backfill: every post (archived included) gets channels from its channel; the 466 "Student App and Whatsapp"
--    posts' channel text becomes "Student App, Student Whatsapp". Done with user triggers off: no History,
--    no updated_at, no reminder or Edited change.
-- 3. post_channel_ticks (task, channel, who, when) + tasks.channels_done (count, kept by the database). Ticks are
--    written ONLY through set_channel_tick(task, channel, done): staff of the post's university or a full admin,
--    only while the post is pending / in progress (then they lock with the status), only for posts with 2+
--    channels and only for one of the post's channels. Every tick / untick is one History entry
--    (entity task, action channel_tick, changes.channel_tick = {channel, done, done_count, total}).
--    When an admin edits the channels, ticks for removed channels are dropped.
--    The checklist exists ONLY on posts created from now on (user, 9 Dec): tasks.channel_checklist is true only
--    for a post a full admin creates with + New (origin 'ui') with 2+ channels. The database decides it on insert
--    (the + New request asks for it; anyone else — sheet sync, "Sync now", the API — gets false) and never lets
--    anyone change it afterwards. Every existing post (incl. the 466 mapped "Student App and Whatsapp" ones) is false:
--    no checklist, no tick rule, Published as today. Checklist shown / enforced = flag AND 2+ channels.
-- 4. tasks_status_lock (staff rules): on checklist posts Published also needs every channel ticked ("Tick X to mark Published.").
--    Full admins keep "any status, any time" (as with the proof rule). Blocked / Restricted unchanged.
-- 5. edit_post_group accepts 'channels' (Edit all).
-- 6. ref_channel: the picker becomes single channels — the combined values "Student App and Whatsapp",
--    "Parent App and Whatsapp" and the duplicate "Parent WhatsApp" are removed (saved in the snapshot).
-- Reminders, proofs and statuses are not touched.
--
-- Rollback: PingBoard-backups/rollback-0065.sql (+ snapshot-0065-before.json). Deploy the pre-0065 code first.

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name = 'channels') then
    raise exception '0065 stopped: tasks.channels already exists (already applied?).';
  end if;
  if not exists (select 1 from pg_proc where proname = 'post_lock_reason') then
    raise exception '0065 stopped: 0063 / 0064 are not applied.';
  end if;
end $$;

-- ── 1. mapping ───────────────────────────────────────────────────────────────────────────────────
create function public.channels_from_text(p_text text)
 returns text[]
 language plpgsql
 immutable
 set search_path to 'public'
as $function$
declare
  part text;
  k    text;
  add  text[];
  res  text[] := '{}';
  i    int;
begin
  if p_text is null or btrim(p_text) = '' then
    return null;
  end if;
  foreach part in array regexp_split_to_array(p_text, '\s*[,+]\s*') loop
    part := btrim(regexp_replace(part, '\s+', ' ', 'g'));
    continue when part = '';
    k := lower(part);
    add := case k
      when 'student app and whatsapp' then array['Student App', 'Student Whatsapp']
      when 'parent app and whatsapp'  then array['Parent App', 'Parent Whatsapp']
      when 'student whatsapp'         then array['Student Whatsapp']
      when 'parent whatsapp'          then array['Parent Whatsapp']
      when 'student app'              then array['Student App']
      when 'parent app'               then array['Parent App']
      else array[part]
    end;
    for i in 1 .. cardinality(add) loop
      if not (add[i] = any(res)) then
        res := res || add[i];
      end if;
    end loop;
  end loop;
  return nullif(res, '{}');
end $function$;
grant execute on function public.channels_from_text(text) to authenticated, service_role;

-- ── 2. columns + ticks table ─────────────────────────────────────────────────────────────────────
alter table public.tasks add column channels text[], add column channels_done int not null default 0,
  add column channel_checklist boolean not null default false;
comment on column public.tasks.channel_checklist is 'Channel checklist on this post (0065): true only for + New posts with 2+ channels created after 0065. Set by the database on insert; never changes.';
comment on column public.tasks.channels is 'The post''s channels (0065). tasks.channel = these joined with ", " (kept by trigger).';
comment on column public.tasks.channels_done is 'How many of the post''s channels are ticked (0065). Kept by the database.';

create table public.post_channel_ticks (
  task_id    uuid not null references public.tasks(id) on delete cascade,
  channel    text not null,
  ticked_by  uuid,
  ticked_at  timestamptz not null default now(),
  primary key (task_id, channel)
);
comment on table public.post_channel_ticks is 'PB-05 (0065): which of a post''s channels are done. Written only by set_channel_tick().';
alter table public.post_channel_ticks enable row level security;
-- Read: whoever can see the post (tasks' own rules, incl. archived / concealed hiding). No write policies.
create policy post_channel_ticks_read on public.post_channel_ticks for select to authenticated
  using (task_id in (select id from public.tasks));
revoke insert, update, delete, truncate on public.post_channel_ticks from anon, authenticated;
grant select on public.post_channel_ticks to authenticated;

-- ── 3. backfill (no History / updated_at / reminder / Edited side effects) ───────────────────────
alter table public.tasks disable trigger user;
update public.tasks
   set channels = public.channels_from_text(channel),
       channel  = array_to_string(public.channels_from_text(channel), ', ')
 where channel is not null;
alter table public.tasks enable trigger user;

-- ── 4. keep channel / channels in step; drop ticks of removed channels ───────────────────────────
create function public.post_channel_ticks_prune(p_task uuid, p_channels text[])
 returns int
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  -- Only from the tasks trigger (an admin's channel edit runs it as that admin); never as a direct API call.
  if pg_trigger_depth() = 0 then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  delete from post_channel_ticks where task_id = p_task and (p_channels is null or not (channel = any(p_channels)));
  return (select count(*) from post_channel_ticks where task_id = p_task);
end $function$;
revoke all on function public.post_channel_ticks_prune(uuid, text[]) from public, anon;
grant execute on function public.post_channel_ticks_prune(uuid, text[]) to authenticated;

create function public.tasks_channels_sync()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if tg_op = 'INSERT' then
    new.channels := case when new.channels is not null then channels_from_text(array_to_string(new.channels, ', '))
                         else channels_from_text(new.channel) end;
    new.channels_done := 0;
    -- Checklist only when + New asks for it: a signed-in full admin, an app-authored post, 2+ channels.
    new.channel_checklist := coalesce(new.channel_checklist, false)
                             and current_user = 'authenticated'
                             and coalesce(is_admin(), false)
                             and new.origin = 'ui'
                             and coalesce(cardinality(new.channels), 0) >= 2;
  else
    new.channel_checklist := old.channel_checklist;    -- never changes after creation (silently kept)
    if new.channels is distinct from old.channels then
      new.channels := channels_from_text(array_to_string(new.channels, ', '));
    elsif new.channel is distinct from old.channel then
      new.channels := channels_from_text(new.channel);
    end if;
    if new.channels is distinct from old.channels then
      new.channels_done := post_channel_ticks_prune(new.id, new.channels);
    elsif current_user in ('authenticated', 'anon') then
      new.channels_done := old.channels_done;          -- only the database counts ticks
    end if;
  end if;
  new.channel := array_to_string(new.channels, ', ');
  return new;
end $function$;
revoke all on function public.tasks_channels_sync() from public, anon, authenticated;

-- BEFORE triggers run in name order: this one first, so the content guard / History see the final values.
create trigger tasks_channels_sync_trg before insert or update on public.tasks
  for each row execute function public.tasks_channels_sync();

-- ── 5. ticking a channel ─────────────────────────────────────────────────────────────────────────
create function public.set_channel_tick(p_task uuid, p_channel text, p_done boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  t       record;
  changed int;
  n_done  int;
  at      timestamptz;
begin
  select tk.id, tk.university_id, tk.channels, tk.channel_checklist, tk.execution_status into t
    from tasks tk
   where tk.id = p_task
     and not exists (select 1 from archived_tasks a where a.task_id = tk.id)
     and (tk.university_id is null or tk.university_id not in (select concealed_university_ids()))
     for update;
  if not found then
    raise exception 'This post no longer exists.' using errcode = 'P0002';
  end if;
  if not (coalesce(is_admin(), false) or t.university_id in (select my_university_ids())) then
    raise exception 'Only this university''s staff or a full admin can tick channels.' using errcode = '42501';
  end if;
  if not t.channel_checklist or coalesce(cardinality(t.channels), 0) < 2 then
    raise exception 'This post has no channel checklist.' using errcode = '22023';
  end if;
  if not (p_channel = any(t.channels)) then
    raise exception '"%" isn''t one of this post''s channels.', p_channel using errcode = '22023';
  end if;
  if t.execution_status not in ('pending', 'in_progress') then
    raise exception 'Status is locked, so the channels are too. Contact an admin to change it.' using errcode = '42501';
  end if;

  if p_done then
    insert into post_channel_ticks (task_id, channel, ticked_by) values (p_task, p_channel, auth.uid())
      on conflict (task_id, channel) do nothing;
  else
    delete from post_channel_ticks where task_id = p_task and channel = p_channel;
  end if;
  get diagnostics changed = row_count;

  select count(*) into n_done from post_channel_ticks where task_id = p_task;
  select ticked_at into at from post_channel_ticks where task_id = p_task and channel = p_channel;
  if changed > 0 then
    update tasks set channels_done = n_done where id = p_task;
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'task', p_task, 'channel_tick', jsonb_build_object('channel_tick', jsonb_build_object(
      'channel', p_channel, 'done', p_done, 'done_count', n_done, 'total', cardinality(t.channels))));
  end if;
  return jsonb_build_object('channel', p_channel, 'done', p_done, 'at', at, 'done_count', n_done, 'total', cardinality(t.channels));
end $function$;
revoke all on function public.set_channel_tick(uuid, text, boolean) from public, anon;
grant execute on function public.set_channel_tick(uuid, text, boolean) to authenticated;

-- ── 6. staff: Published needs every channel ticked ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tasks_status_lock()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  is_staff boolean := current_user in ('authenticated', 'anon') and not is_admin();
  missing  text;
begin
  if not is_staff then
    return new;
  end if;

  if new.execution_status = 'in_progress' and new.execution_status is distinct from old.execution_status then
    raise exception 'Only an admin can set a task to In progress.'
      using errcode = 'insufficient_privilege';
  end if;

  if old.execution_status <> 'pending'
     and (new.execution_status, new.issue_blocker, new.actual_publish_date)
         is distinct from (old.execution_status, old.issue_blocker, old.actual_publish_date) then
    raise exception 'Status is locked. Contact an admin to change it.'
      using errcode = 'insufficient_privilege';
  end if;

  -- 0055: Published only from the publish time, and only with at least one proof image.
  if new.execution_status = 'published' and old.execution_status is distinct from 'published' then
    if old.publish_at is not null and now() < old.publish_at then
      raise exception 'You can mark this Published after its publish time.'
        using errcode = 'insufficient_privilege';
    end if;
    if not exists (select 1 from post_proofs p where p.task_id = old.id) then
      raise exception 'Upload at least one proof image before marking it Published.'
        using errcode = 'insufficient_privilege';
    end if;
    -- 0065 (PB-05): a checklist post (+ New after 0065, several channels) needs every channel ticked first.
    if old.channel_checklist and cardinality(old.channels) > 1 then
      select c into missing from unnest(old.channels) with ordinality u(c, o)
       where not exists (select 1 from post_channel_ticks k where k.task_id = old.id and k.channel = u.c)
       order by o limit 1;
      if missing is not null then
        raise exception 'Tick % to mark Published.', missing using errcode = 'insufficient_privilege';
      end if;
    end if;
  end if;

  return new;
end $function$;

-- ── 7. Edit all: channels ────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.edit_post_group(p_group uuid, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  allowed constant text[] := array['team', 'update_type', 'category', 'priority', 'channel', 'content_type',
    'target_audience', 'message_content', 'poster_drive_link', 'publish_at', 'special_instructions', 'batches', 'channels'];
  k        text;
  v_pub    timestamptz;
  v_bat    text[];
  v_chs    text[];   -- 0065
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

  if p_patch ? 'channels' then   -- 0065: several channels (canonical names, no duplicates)
    if jsonb_typeof(p_patch -> 'channels') = 'array' then
      v_chs := public.channels_from_text((select string_agg(x, ', ') from jsonb_array_elements_text(p_patch -> 'channels') x));
    elsif jsonb_typeof(p_patch -> 'channels') <> 'null' then
      raise exception 'Channels must be a list.' using errcode = '22023';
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
      channels             = case when p_patch ? 'channels'             then v_chs                                         else t.channels end,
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
            or (p_patch ? 'batches'              and t.batches              is distinct from v_bat)
            or (p_patch ? 'channels'             and t.channels             is distinct from v_chs));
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

-- ── 8. the channel picker: single channels only ──────────────────────────────────────────────────
delete from public.ref_channel where value in ('Student App and Whatsapp', 'Parent App and Whatsapp', 'Parent WhatsApp');
