-- 0060 conceal_university — a "concealed" flag on universities; Test University concealed.
--
-- Concealed = gone for EVERY signed-in user (full admins, read-only admins, staff) and the public key:
-- the university and everything under it — posts, My posts, reminders, proofs (rows + image files),
-- events, report reminders, staff links, Teams setup + cards, tickets, announcements, escalation
-- contacts, reminder settings, History entries about it, and therefore every picker, filter, count,
-- export and its board /u/<code>. Signed-in users can't change anything under it either.
-- Done with RESTRICTIVE row rules (the same mechanism that hides archived posts, 0051), so every page,
-- view (all are security_invoker) and query follows. SECURITY DEFINER functions that bypass the rules
-- get an explicit filter. Nothing is deleted by concealing; the service role (sheet / event syncs,
-- senders) still sees everything so nothing gets out of step.
--
-- Staff records (boas) are NOT hidden: Karthikeya, Pranai and Catherine's staff record stay visible
-- to admins (no university shown) and to themselves; only their link to Test University is hidden.
-- Catherine's admin access is unchanged.
--
-- Only the database owner (Claude Code's direct connection) can switch the flag — a guard refuses it
-- for signed-in users (full admins included), the public key and the service role. No button.
--   conceal: update public.universities set concealed = true  where code = '<code>';
--   reveal:  update public.universities set concealed = false where code = '<code>';
--
-- Also (user, 8 Dec): Test University's 14 PENDING junk copies inside groups shared with other
-- universities (made by "All universities" in + New) are deleted with their reminders; any with a
-- status or proof would be kept (none). Its 2 other posts stay, concealed. Its Teams stays OFF
-- (webhook kept) and can't be switched on while concealed.
-- Rollback: PingBoard-backups/rollback-0060.sql (+ snapshot-0060-before.json).

-- ── 1. the flag + who may switch it ─────────────────────────────────────────────────────────────
alter table public.universities add column concealed boolean not null default false;

create or replace function public.universities_concealed_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.concealed)
     or (tg_op = 'UPDATE' and new.concealed is distinct from old.concealed) then
    if auth.uid() is not null or current_user in ('authenticated', 'anon', 'service_role') then
      raise exception 'Only the database owner can conceal or reveal a university.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger universities_concealed_guard_trg before insert or update on public.universities
  for each row execute function public.universities_concealed_guard();

-- ── 2. helpers (ids only; bypass the rules so the rules can use them) ───────────────────────────
create or replace function public.concealed_university_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from universities where concealed
$$;
create or replace function public.concealed_task_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select t.id from tasks t where t.university_id in (select id from universities where concealed)
$$;
create or replace function public.concealed_event_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.id from events e where e.university_id in (select id from universities where concealed)
$$;
-- History entries about a concealed university: about it, its posts / events — including posts since
-- deleted (known from their "deleted" entry naming it, or from the conceal entry's list) — a deleted post or
-- a staff link naming it (name or alias), or a group action whose universities are all concealed.
create or replace function public.concealed_audit_ids() returns setof bigint
language sql stable security definer set search_path = public as $$
  with cu as (select id, name, aliases from universities where concealed),
       names as (select name n from cu union select unnest(aliases) from cu),
       gone as (select d.entity_id id from audit_log d
                 where d.entity = 'task' and d.action = 'delete' and (d.changes -> 'deleted' ->> 'university') in (select n from names)
                union
                select (x.v)::uuid from audit_log c, jsonb_array_elements_text(c.changes -> 'university' -> 'deleted_junk_posts') x(v)
                 where c.entity = 'university' and c.action = 'conceal' and c.entity_id in (select id from cu))
  select a.id from audit_log a
   where exists (select 1 from cu)
     and (   a.entity_id in (select id from cu)
          or a.entity_id in (select t.id from tasks t where t.university_id in (select id from cu))
          or a.entity_id in (select e.id from events e where e.university_id in (select id from cu))
          or a.entity_id in (select id from gone)
          or (a.changes -> 'deleted' ->> 'university') in (select n from names)
          or (a.changes -> 'staff_link' ->> 'university') in (select n from names)
          or (a.changes ? 'post_group'
              and jsonb_array_length(coalesce(a.changes -> 'post_group' -> 'university_ids', '[]')) > 0
              and not exists (select 1 from jsonb_array_elements_text(a.changes -> 'post_group' -> 'university_ids') x
                               where x::uuid not in (select id from cu))))
$$;
revoke all on function public.concealed_university_ids(), public.concealed_task_ids(), public.concealed_event_ids(),
  public.concealed_audit_ids() from public, anon;
grant execute on function public.concealed_university_ids(), public.concealed_task_ids(), public.concealed_event_ids(),
  public.concealed_audit_ids() to authenticated;

-- ── 3. restrictive rules: read AND write, every signed-in user ──────────────────────────────────
create policy universities_hide_concealed on public.universities as restrictive for all to authenticated
  using (not concealed) with check (not concealed);

do $$
declare t text;
begin
  foreach t in array array['tasks', 'events', 'post_proofs', 'teams_cards', 'tickets', 'announcements',
                           'escalation_contacts', 'reminder_prefs', 'university_boas', 'university_teams'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated
         using (university_id is null or university_id not in (select public.concealed_university_ids()))
         with check (university_id is null or university_id not in (select public.concealed_university_ids()))',
      t || '_hide_concealed', t);
  end loop;
end $$;

create policy reminder_jobs_hide_concealed on public.reminder_jobs as restrictive for all to authenticated
  using (task_id not in (select public.concealed_task_ids())) with check (task_id not in (select public.concealed_task_ids()));
create policy archived_tasks_hide_concealed on public.archived_tasks as restrictive for all to authenticated
  using (task_id not in (select public.concealed_task_ids())) with check (task_id not in (select public.concealed_task_ids()));
create policy event_nudges_hide_concealed on public.event_nudges as restrictive for all to authenticated
  using (event_id not in (select public.concealed_event_ids())) with check (event_id not in (select public.concealed_event_ids()));
create policy archived_events_hide_concealed on public.archived_events as restrictive for all to authenticated
  using (event_id not in (select public.concealed_event_ids())) with check (event_id not in (select public.concealed_event_ids()));
create policy audit_log_hide_concealed on public.audit_log as restrictive for all to authenticated
  using (id not in (select public.concealed_audit_ids())) with check (true);
-- proof image files: "<university>/<post>/<file>.jpg"
create policy post_proofs_objects_hide_concealed on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'post-proofs' or public.path_uuid(name, 1) is null or public.path_uuid(name, 1) not in (select public.concealed_university_ids()))
  with check (bucket_id <> 'post-proofs' or public.path_uuid(name, 1) is null or public.path_uuid(name, 1) not in (select public.concealed_university_ids()));

-- ── 4. Teams can't be switched on for a concealed university ────────────────────────────────────
create or replace function public.university_teams_concealed_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.enabled and exists (select 1 from universities u where u.id = new.university_id and u.concealed) then
    raise exception 'Teams can''t be switched on for a concealed university.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger university_teams_concealed_guard_trg before insert or update on public.university_teams
  for each row execute function public.university_teams_concealed_guard();

-- ── 5. SECURITY DEFINER functions (they bypass the rules): explicit filters ─────────────────────
create or replace function public.archive_events(p_university uuid default null, p_month text default null, p_q text default null, p_limit integer default 100, p_offset integer default 0)
 returns table(rec jsonb, university text, university_code text, day date, total bigint)
 language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not has_admin_read() then raise exception 'Only admins can open the archive.' using errcode = '42501'; end if;
  return query
  select to_jsonb(e), u.name, u.code, event_day(e.event_date, e.event_date_text, e.created_at) d, count(*) over ()
  from archived_events a
  join events e on e.id = a.event_id
  left join universities u on u.id = e.university_id
  where (p_university is null or e.university_id = p_university)
    and (e.university_id is null or e.university_id not in (select concealed_university_ids()))   -- 0060
    and (p_month is null or to_char(event_day(e.event_date, e.event_date_text, e.created_at), 'YYYY-MM') = p_month)
    and (p_q is null or e.title ilike '%' || p_q || '%')
  order by d desc, e.id
  limit greatest(1, least(p_limit, 50000)) offset greatest(0, p_offset);
end $function$;

create or replace function public.archive_posts(p_university uuid default null, p_month text default null, p_status text default null, p_q text default null, p_limit integer default 100, p_offset integer default 0)
 returns table(rec jsonb, university text, university_code text, day date, total bigint)
 language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not has_admin_read() then raise exception 'Only admins can open the archive.' using errcode = '42501'; end if;
  return query
  select to_jsonb(t), u.name, u.code, post_day(t.publish_at, t.entry_date, t.created_at) d, count(*) over ()
  from archived_tasks a
  join tasks t on t.id = a.task_id
  left join universities u on u.id = t.university_id
  where (p_university is null or t.university_id = p_university)
    and (t.university_id is null or t.university_id not in (select concealed_university_ids()))   -- 0060
    and (p_month is null or to_char(post_day(t.publish_at, t.entry_date, t.created_at), 'YYYY-MM') = p_month)
    and (p_status is null or t.execution_status::text = p_status)
    and (p_q is null or t.message_content ilike '%' || p_q || '%' or t.channel ilike '%' || p_q || '%' or t.content_type ilike '%' || p_q || '%')
  order by d desc, t.publish_at desc nulls last, t.id
  limit greatest(1, least(p_limit, 50000)) offset greatest(0, p_offset);
end $function$;

create or replace function public.batch_usage(p_value text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not has_admin_read() then raise exception 'Only admins can see this.' using errcode = '42501'; end if;
  return jsonb_build_object(   -- 0060: concealed universities' posts / events not counted
    'posts',           (select count(*) from tasks where p_value = any(batches) and (university_id is null or university_id not in (select concealed_university_ids()))),
    'posts_archived',  (select count(*) from tasks t join archived_tasks a on a.task_id = t.id where p_value = any(t.batches) and (t.university_id is null or t.university_id not in (select concealed_university_ids()))),
    'events',          (select count(*) from events where p_value = any(batches) and (university_id is null or university_id not in (select concealed_university_ids()))),
    'events_archived', (select count(*) from events e join archived_events a on a.event_id = e.id where p_value = any(e.batches) and (e.university_id is null or e.university_id not in (select concealed_university_ids())))
  );
end $function$;

create or replace function public.university_usage(p_id uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not has_admin_read() then raise exception 'Only admins can see this.' using errcode = '42501'; end if;
  if p_id in (select concealed_university_ids()) then raise exception 'University not found.' using errcode = 'P0002'; end if;   -- 0060
  return jsonb_build_object(
    'posts',            (select count(*) from tasks where university_id = p_id),
    'posts_archived',   (select count(*) from tasks t join archived_tasks a on a.task_id = t.id where t.university_id = p_id),
    'events',           (select count(*) from events where university_id = p_id),
    'events_archived',  (select count(*) from events e join archived_events a on a.event_id = e.id where e.university_id = p_id),
    'staff_links',      (select count(*) from university_boas where university_id = p_id),
    'teams',            (select count(*) from university_teams where university_id = p_id),
    'webhook',          (select count(*) from university_teams where university_id = p_id and webhook_hint is not null),
    'teams_cards',      (select count(*) from teams_cards where university_id = p_id),
    'announcements',    (select count(*) from announcements where university_id = p_id),
    'tickets',          (select count(*) from tickets where university_id = p_id),
    'escalation_contacts', (select count(*) from escalation_contacts where university_id = p_id),
    'reminder_prefs',   (select count(*) from reminder_prefs where university_id = p_id)
  );
end $function$;

create or replace function public.task_label(p_task_id uuid)
 returns table(channel text, content_type text, university_name text, university_code text)
 language sql stable security definer set search_path to 'public'
as $function$
  select t.channel, t.content_type, u.name, u.code
  from tasks t left join universities u on u.id = t.university_id
  where t.id = p_task_id and has_admin_read()
    and (t.university_id is null or t.university_id not in (select concealed_university_ids()))   -- 0060
$function$;

create or replace function public.rename_university(p_id uuid, p_name text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare u universities; v text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'); clash text;
begin
  if not is_admin() then raise exception 'Only full admins can rename a university.' using errcode = '42501'; end if;
  select * into u from universities where id = p_id for update;
  if not found or u.concealed then raise exception 'University not found.' using errcode = 'P0002'; end if;   -- 0060
  if length(v) < 2 or length(v) > 80 then raise exception 'Enter a name of 2–80 characters.' using errcode = '22023'; end if;
  if v = u.name then return jsonb_build_object('from', u.name, 'to', v, 'changed', false); end if;
  -- No other university may already answer to that name (name, code or alias).
  select x.name into clash from universities x
   where x.id <> p_id and (list_key(x.name) = list_key(v) or list_key(x.code) = list_key(v)
         or exists (select 1 from unnest(x.aliases) a where list_key(a) = list_key(v)))
   limit 1;
  if clash is not null then
    raise exception '“%” is already used by %.', v, clash using errcode = '23505';
  end if;
  update universities
     set name = v,
         aliases = case when exists (select 1 from unnest(aliases) a where list_key(a) = list_key(u.name))
                        then aliases else array_append(aliases, u.name) end
   where id = p_id;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university', p_id, 'rename',
          jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', u.name, 'to', v, 'code', u.code)));
  return jsonb_build_object('from', u.name, 'to', v, 'changed', true);
end $function$;

create or replace function public.set_university_hidden(p_id uuid, p_hidden boolean)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare u universities;
begin
  if not is_admin() then raise exception 'Only full admins can hide or show a university.' using errcode = '42501'; end if;
  select * into u from universities where id = p_id for update;
  if not found or u.concealed then raise exception 'University not found.' using errcode = 'P0002'; end if;   -- 0060
  if u.hidden = p_hidden then return; end if;
  update universities set hidden = p_hidden where id = p_id;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university', p_id, case when p_hidden then 'hide' else 'unhide' end,
          jsonb_build_object('university', jsonb_build_object('change', case when p_hidden then 'hidden' else 'shown' end, 'name', u.name, 'code', u.code)));
end $function$;

create or replace function public.delete_university(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare u universities; used jsonb; busy text;
begin
  if not is_admin() then raise exception 'Only full admins can delete a university.' using errcode = '42501'; end if;
  select * into u from universities where id = p_id for update;
  if not found or u.concealed then raise exception 'University not found.' using errcode = 'P0002'; end if;   -- 0060
  used := university_usage(p_id);
  -- In use = posts / events (archived included), staff links, a saved Teams webhook, Teams
  -- cards, announcements, tickets, escalation contacts. A Teams row without a webhook and the
  -- reminder-prefs row every university gets on creation (unused since 0044) are not "use" —
  -- they are deleted with it (FK cascade).
  select string_agg(replace(k, '_', ' ') || ' ' || v, ', ' order by k) into busy
    from jsonb_each_text(used) e(k, v)
   where k in ('posts', 'events', 'staff_links', 'webhook', 'teams_cards', 'announcements', 'tickets', 'escalation_contacts')
     and v::int > 0;
  if busy is not null then
    raise exception '% is still in use (%). Hide it instead.', u.name, busy using errcode = '23503';
  end if;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university', p_id, 'delete',
          jsonb_build_object('university', jsonb_build_object('change', 'deleted', 'name', u.name, 'code', u.code, 'aliases', u.aliases)));
  delete from universities where id = p_id;
end $function$;

-- group Edit all / Delete (0062): posts of a concealed university are skipped — left exactly as they are
CREATE OR REPLACE FUNCTION public.edit_post_group(p_group uuid, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.delete_post_group(p_group uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
       and (t.university_id is null or t.university_id not in (select concealed_university_ids()))   -- 0060: concealed posts are left as they are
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
end $function$
;

-- event field suggestions: concealed universities' events not counted
CREATE OR REPLACE FUNCTION public.event_option_values()
 RETURNS TABLE(field text, value text, n integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.field, o.value, o.n from (
SELECT 'conducted_by'::text AS field,
    btrim(events.conducted_by) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.conducted_by), ''::text) IS NOT NULL
  GROUP BY (btrim(events.conducted_by))
UNION ALL
 SELECT 'cma_assigned'::text AS field,
    btrim(events.cma_assigned) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.cma_assigned), ''::text) IS NOT NULL
  GROUP BY (btrim(events.cma_assigned))
UNION ALL
 SELECT 'category'::text AS field,
    btrim(events.category) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.category), ''::text) IS NOT NULL
  GROUP BY (btrim(events.category))
UNION ALL
 SELECT 'subcategory'::text AS field,
    btrim(events.subcategory) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.subcategory), ''::text) IS NOT NULL
  GROUP BY (btrim(events.subcategory))
UNION ALL
 SELECT 'coverage'::text AS field,
    btrim(events.coverage) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.coverage), ''::text) IS NOT NULL
  GROUP BY (btrim(events.coverage))
UNION ALL
 SELECT 'mode'::text AS field,
    btrim(events.mode) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.mode), ''::text) IS NOT NULL
  GROUP BY (btrim(events.mode))
UNION ALL
 SELECT 'zoho_status'::text AS field,
    btrim(events.zoho_status) AS value,
    count(*)::integer AS n
   FROM events
  WHERE (events.university_id IS NULL OR events.university_id NOT IN (SELECT concealed_university_ids())) AND NULLIF(btrim(events.zoho_status), ''::text) IS NOT NULL
  GROUP BY (btrim(events.zoho_status))
  ) o
  where has_admin_read()
$function$
;

-- ── 6. data: Test University ────────────────────────────────────────────────────────────────────
do $$
declare
  tu constant uuid := 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b';
  junk constant uuid[] := array[
    '85e9b861-abe1-4eab-a4a6-04b94db8b438', '52321e4f-c9ee-45d6-bb9f-ce3f027ff603', '76e8e18d-adfb-42ae-971d-c9cd3821c3a2',
    '01b6ebad-9d7e-4bca-820b-8c99df20b746', '64c100fc-1ccf-42eb-a279-89c7d0edd5d1', 'dd3a3ec2-9d5d-4f42-a8c8-5f04339f391c',
    'dfd6442e-18ca-4e2e-83f6-a8fbb4ceeaa3', '17fa727a-b2eb-4160-86f7-2a733dc2d1a1', '641ca1dd-3bc8-4435-8730-5c00ffb3aa7f',
    '4cba33fc-363c-4e96-b2f1-cd7502e95987', 'bfaec6e1-84b1-4d71-82aa-948e0d7da998', '80bcc6bf-e768-44fb-b0b5-67baa7bed459',
    'f9ec7206-3a25-471a-8ac3-e58ee46f21fe', '509fa4a3-e0e9-4a53-9032-8f1dece0db47']::uuid[];
  del_ids uuid[];
  n_rem int;
begin
  if not exists (select 1 from universities where id = tu and code = 'test-university') then
    raise exception '0060 stopped: Test University is not there.';
  end if;
  -- Junk copies = Test University posts in a group shared with other universities, still PENDING,
  -- no proof, not archived. Anything with a status or proof is kept (concealed).
  select array_agg(t.id order by t.id) into del_ids
    from tasks t
   where t.university_id = tu and t.id = any(junk)
     and t.execution_status = 'pending'
     and not exists (select 1 from post_proofs p where p.task_id = t.id)
     and not exists (select 1 from archived_tasks a where a.task_id = t.id)
     and exists (select 1 from tasks o where o.post_group_id = t.post_group_id and o.university_id <> tu);
  select count(*) into n_rem from reminder_jobs where task_id = any(coalesce(del_ids, '{}'));
  -- one internal History entry (hidden with the university), no per-post entries
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (null, 'university', tu, 'conceal', jsonb_build_object('university', jsonb_build_object(
    'change', 'concealed', 'name', 'Test University', 'code', 'test-university',
    'deleted_junk_posts', coalesce(to_jsonb(del_ids), '[]'), 'deleted_reminders', n_rem)));
  perform set_config('pingboard.group_action', 'on', true);   -- suppress per-post delete History (0062)
  delete from tasks where id = any(coalesce(del_ids, '{}'));   -- reminders go with them (FK cascade); Teams cards keep, post link cleared
  perform set_config('pingboard.group_action', '', true);
end $$;

-- Teams stays OFF (webhook kept)
update public.university_teams set enabled = false where university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b' and enabled;

-- ── 7. conceal ──────────────────────────────────────────────────────────────────────────────────
update public.universities set concealed = true where id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b';
