-- ============================================================================
-- 0054_lists_admin.sql — Admin → Lists: rename / hide / delete universities and
-- batches (full admins; read-only admins view). Every change is in History.
--
-- Universities
--  • Rename = new display name; the OLD name is kept as an alias, so the post and
--    event sheet syncs (which match name / code / aliases) still recognise it. The
--    board code (/u/<code>) never changes. Posts, events, staff links, Teams
--    settings and reports point to the university by id, so they follow at once.
--  • Delete only when nothing uses it (posts or events incl. archived, staff links,
--    a saved Teams webhook, Teams cards, announcements, tickets, escalation contacts);
--    a webhook-less Teams row and the unused reminder-prefs row go with it. Otherwise
--    "hide": hidden from the pickers (new records), boards / syncs / data unaffected.
-- Batches (ref_batch)
--  • Rename updates the list and every post's and event's batches (archived
--    included) plus the sheet memory, and keeps the OLD name as an alias the syncs
--    translate. "All" can't be renamed or deleted.
--  • Delete only when no post or event uses it; otherwise "hide".
-- All changes go through SECURITY DEFINER functions (they must reach archived rows,
-- which 0051 hides from signed-in reads) that check is_admin() and write History.
-- Apply BEFORE deploying the code (backward-compatible: new columns have defaults).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0054.sql
-- ============================================================================

alter table public.universities add column hidden boolean not null default false;
alter table public.ref_batch add column aliases text[] not null default '{}';
alter table public.ref_batch add column hidden boolean not null default false;

-- "Chalapathy (Guntur)" → "chalapathyguntur": how names, codes and aliases are compared.
create function public.list_key(p text) returns text
language sql immutable set search_path to 'public' as $$
  select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '', 'g')
$$;

-- ── Universities ────────────────────────────────────────────────────────────
create function public.university_usage(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not has_admin_read() then raise exception 'Only admins can see this.' using errcode = '42501'; end if;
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
end $$;

create function public.rename_university(p_id uuid, p_name text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u universities; v text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'); clash text;
begin
  if not is_admin() then raise exception 'Only full admins can rename a university.' using errcode = '42501'; end if;
  select * into u from universities where id = p_id for update;
  if not found then raise exception 'University not found.' using errcode = 'P0002'; end if;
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
end $$;

create function public.set_university_hidden(p_id uuid, p_hidden boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
declare u universities;
begin
  if not is_admin() then raise exception 'Only full admins can hide or show a university.' using errcode = '42501'; end if;
  select * into u from universities where id = p_id for update;
  if not found then raise exception 'University not found.' using errcode = 'P0002'; end if;
  if u.hidden = p_hidden then return; end if;
  update universities set hidden = p_hidden where id = p_id;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university', p_id, case when p_hidden then 'hide' else 'unhide' end,
          jsonb_build_object('university', jsonb_build_object('change', case when p_hidden then 'hidden' else 'shown' end, 'name', u.name, 'code', u.code)));
end $$;

create function public.delete_university(p_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare u universities; used jsonb; busy text;
begin
  if not is_admin() then raise exception 'Only full admins can delete a university.' using errcode = '42501'; end if;
  select * into u from universities where id = p_id for update;
  if not found then raise exception 'University not found.' using errcode = 'P0002'; end if;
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
end $$;

-- ── Batches ─────────────────────────────────────────────────────────────────
create function public.batch_usage(p_value text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not has_admin_read() then raise exception 'Only admins can see this.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'posts',           (select count(*) from tasks where p_value = any(batches)),
    'posts_archived',  (select count(*) from tasks t join archived_tasks a on a.task_id = t.id where p_value = any(t.batches)),
    'events',          (select count(*) from events where p_value = any(batches)),
    'events_archived', (select count(*) from events e join archived_events a on a.event_id = e.id where p_value = any(e.batches))
  );
end $$;

-- "2025,2026" (the events' sheet memory) with one name replaced, kept sorted.
create function public.replace_in_list(p_list text, p_old text, p_new text) returns text
language sql immutable set search_path to 'public' as $$
  select string_agg(x, ',' order by x) from (
    select distinct case when btrim(t) = p_old then p_new else btrim(t) end x
    from unnest(string_to_array(p_list, ',')) t where btrim(t) <> '') s
$$;

create function public.rename_batch(p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b ref_batch; v text := btrim(coalesce(p_new, '')); n_posts int; n_events int;
begin
  if not is_admin() then raise exception 'Only full admins can rename a batch.' using errcode = '42501'; end if;
  if p_old = 'All' then raise exception '“All” can''t be renamed.' using errcode = '22023'; end if;
  select * into b from ref_batch where value = p_old for update;
  if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if length(v) < 1 or length(v) > 40 or v ~ '[,;/&\n]' then
    raise exception 'Enter a batch name of 1–40 characters without , ; / or &.' using errcode = '22023';
  end if;
  if lower(v) in ('all', 'all batches') then raise exception '“All” is reserved.' using errcode = '22023'; end if;
  if v = p_old then return jsonb_build_object('from', p_old, 'to', v, 'changed', false); end if;
  if exists (select 1 from ref_batch x where x.value <> p_old and (lower(x.value) = lower(v) or exists (select 1 from unnest(x.aliases) a where lower(a) = lower(v)))) then
    raise exception 'A batch called “%” already exists.', v using errcode = '23505';
  end if;

  update ref_batch set value = v,
         aliases = case when p_old = any(aliases) then aliases else array_append(aliases, p_old) end
   where value = p_old;
  -- Every post and event (archived included) + the syncs' memory of the sheet.
  update tasks set batches = (select array_agg(distinct case when x = p_old then v else x end) from unnest(batches) x)
   where p_old = any(batches);
  get diagnostics n_posts = row_count;
  update task_sheet_state set batches = (select array_agg(distinct case when x = p_old then v else x end) from unnest(batches) x)
   where p_old = any(batches);
  update events set batches = (select array_agg(distinct case when x = p_old then v else x end) from unnest(batches) x)
   where p_old = any(batches);
  get diagnostics n_events = row_count;
  update events set sheet_seen = jsonb_set(sheet_seen, '{batches}', to_jsonb(replace_in_list(sheet_seen->>'batches', p_old, v)))
   where sheet_seen ? 'batches' and p_old = any(string_to_array(sheet_seen->>'batches', ','));

  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'batch', null, 'rename',
          jsonb_build_object('batch', jsonb_build_object('change', 'renamed', 'from', p_old, 'to', v, 'posts', n_posts, 'events', n_events)));
  return jsonb_build_object('from', p_old, 'to', v, 'changed', true, 'posts', n_posts, 'events', n_events);
end $$;

create function public.set_batch_hidden(p_value text, p_hidden boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
declare b ref_batch;
begin
  if not is_admin() then raise exception 'Only full admins can hide or show a batch.' using errcode = '42501'; end if;
  select * into b from ref_batch where value = p_value for update;
  if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  if b.hidden = p_hidden then return; end if;
  update ref_batch set hidden = p_hidden where value = p_value;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'batch', null, case when p_hidden then 'hide' else 'unhide' end,
          jsonb_build_object('batch', jsonb_build_object('change', case when p_hidden then 'hidden' else 'shown' end, 'name', p_value)));
end $$;

create function public.delete_batch(p_value text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare b ref_batch; used jsonb;
begin
  if not is_admin() then raise exception 'Only full admins can delete a batch.' using errcode = '42501'; end if;
  if p_value = 'All' then raise exception '“All” can''t be deleted.' using errcode = '22023'; end if;
  select * into b from ref_batch where value = p_value for update;
  if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
  used := batch_usage(p_value);
  if (used->>'posts')::int > 0 or (used->>'events')::int > 0 then
    raise exception 'Batch % is still used by % posts and % events (archived included). Hide it instead.',
      p_value, used->>'posts', used->>'events' using errcode = '23503';
  end if;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'batch', null, 'delete',
          jsonb_build_object('batch', jsonb_build_object('change', 'deleted', 'name', p_value, 'aliases', b.aliases)));
  delete from ref_batch where value = p_value;
end $$;

-- ── Rights ──────────────────────────────────────────────────────────────────
revoke all on function public.university_usage(uuid), public.rename_university(uuid, text), public.set_university_hidden(uuid, boolean),
  public.delete_university(uuid), public.batch_usage(text), public.rename_batch(text, text), public.set_batch_hidden(text, boolean),
  public.delete_batch(text) from public, anon;
grant execute on function public.university_usage(uuid), public.rename_university(uuid, text), public.set_university_hidden(uuid, boolean),
  public.delete_university(uuid), public.batch_usage(text), public.rename_batch(text, text), public.set_batch_hidden(text, boolean),
  public.delete_batch(text) to authenticated, service_role;
