-- 0069 university_groups — saved, named sets of universities (e.g. "GRIT") for the Universities box of
-- + New (posts) and New event (user, 2026-12-10).
--
-- • university_groups (name unique ignoring case / spaces, 2–60 characters) + university_group_members.
-- • Groups only pre-tick universities in the form; posts and events never reference a group, so editing or
--   deleting a group never changes anything already created.
-- • Hidden or concealed universities can't be added (trigger, for everyone). A university hidden AFTER it
--   joined stays a member (showing it again restores it) — the app leaves it out of the count / selection.
--   A concealed member is invisible to every login (restrictive rule, as 0060) and edits never touch it.
-- • A deleted university drops out of every group (FK cascade).
-- • Read: full + read-only admins. Write: only through create_ / update_ / delete_university_group()
--   (SECURITY DEFINER, full admins only); no direct table writes for any login.
-- • History: one audit_log row per action (entity 'university_group', action create / update / delete,
--   changes.university_group). No groups are created here; no existing row changes.
--
-- Rollback: PingBoard-backups/rollback-0069.sql (deploy the pre-0069 app first; groups are lost, their History
-- entries stay).

-- ── 1. tables ────────────────────────────────────────────────────────────────────────────────────
create table public.university_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_by  uuid references public.app_users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_by  uuid references public.app_users(id) on delete set null,
  updated_at  timestamptz not null default now(),
  constraint university_groups_name_len  check (char_length(name) between 2 and 60),
  constraint university_groups_name_tidy check (name = regexp_replace(btrim(name), '\s+', ' ', 'g'))
);
create unique index university_groups_name_key on public.university_groups (lower(name));

create table public.university_group_members (
  group_id      uuid not null references public.university_groups(id) on delete cascade,
  university_id uuid not null references public.universities(id) on delete cascade,
  added_at      timestamptz not null default now(),
  primary key (group_id, university_id)
);
create index university_group_members_university_idx on public.university_group_members (university_id);

-- ── 2. hidden / concealed universities can't be added (for everyone) ──────────────────────────────
create function public.university_group_members_check()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare u universities;
begin
  select * into u from universities where id = new.university_id;
  if not found or u.concealed then
    raise exception 'Some selected universities no longer exist. Reload the page and pick again.' using errcode = 'P0002';
  end if;
  if u.hidden then
    raise exception '% is hidden and can''t be added to a group.', u.name using errcode = '22023';
  end if;
  return new;
end $$;

create trigger university_group_members_check_trg
  before insert or update on public.university_group_members
  for each row execute function public.university_group_members_check();

-- ── 3. row rules: admins read; nobody writes directly ─────────────────────────────────────────────
alter table public.university_groups enable row level security;
alter table public.university_group_members enable row level security;

create policy university_groups_admin_read on public.university_groups for select to authenticated
  using ((select is_admin()) or (select has_admin_read()));
create policy university_group_members_admin_read on public.university_group_members for select to authenticated
  using ((select is_admin()) or (select has_admin_read()));
create policy university_group_members_hide_concealed on public.university_group_members as restrictive for all to authenticated
  using (university_id not in (select public.concealed_university_ids()))
  with check (university_id not in (select public.concealed_university_ids()));

revoke all on public.university_groups, public.university_group_members from anon;
revoke insert, update, delete, truncate, references, trigger on public.university_groups, public.university_group_members from authenticated;
grant select on public.university_groups, public.university_group_members to authenticated;

-- ── 4. write functions (full admins only) ─────────────────────────────────────────────────────────
-- Checks every university id: must exist and not be concealed; hidden ones only if already a member (p_keep).
create function public.university_group_ids_check(p_ids uuid[], p_keep uuid[])
returns void language plpgsql stable security definer set search_path to 'public' as $$
declare bad text;
begin
  if exists (select 1 from unnest(p_ids) x(id)
              where not exists (select 1 from universities u where u.id = x.id and not u.concealed)) then
    raise exception 'Some selected universities no longer exist. Reload the page and pick again.' using errcode = 'P0002';
  end if;
  select string_agg(u.name, ', ' order by u.name) into bad
    from universities u
   where u.id = any(p_ids) and u.hidden and not (u.id = any(coalesce(p_keep, '{}')));
  if bad is not null then
    raise exception '% is hidden and can''t be added to a group.', bad using errcode = '22023';
  end if;
end $$;

create function public.create_university_group(p_name text, p_university_ids uuid[])
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v    text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  ids  uuid[] := array(select distinct x from unnest(coalesce(p_university_ids, '{}')) x where x is not null);
  gid  uuid;
  names jsonb;
begin
  if not is_admin() then raise exception 'Only full admins can create a university group.' using errcode = '42501'; end if;
  if char_length(v) < 2 or char_length(v) > 60 then raise exception 'Enter a group name of 2–60 characters.' using errcode = '22023'; end if;
  if exists (select 1 from university_groups where lower(name) = lower(v)) then
    raise exception 'A group called “%” already exists.', v using errcode = '23505';
  end if;
  if cardinality(ids) = 0 then raise exception 'Tick at least one university.' using errcode = '22023'; end if;
  perform university_group_ids_check(ids, '{}');

  insert into university_groups (name, created_by, updated_by) values (v, auth.uid(), auth.uid()) returning id into gid;
  insert into university_group_members (group_id, university_id) select gid, x from unnest(ids) x;

  select jsonb_agg(u.name order by u.name) into names from universities u where u.id = any(ids);
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university_group', gid, 'create',
          jsonb_build_object('university_group', jsonb_build_object('change', 'created', 'name', v,
            'count', cardinality(ids), 'universities', names)));
  return gid;
end $$;

-- Rename and / or set the members in one save. p_university_ids = the full new list of members the admin
-- can see; concealed members are kept as they are. Nothing changed → no History entry.
create function public.update_university_group(p_id uuid, p_name text, p_university_ids uuid[])
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  g        university_groups;
  v        text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  ids      uuid[] := array(select distinct x from unnest(coalesce(p_university_ids, '{}')) x where x is not null);
  cur      uuid[];
  add_ids  uuid[];
  rem_ids  uuid[];
  added    jsonb;
  removed  jsonb;
  renamed  boolean;
  total    int;
begin
  if not is_admin() then raise exception 'Only full admins can edit a university group.' using errcode = '42501'; end if;
  select * into g from university_groups where id = p_id for update;
  if not found then raise exception 'Group not found.' using errcode = 'P0002'; end if;
  if char_length(v) < 2 or char_length(v) > 60 then raise exception 'Enter a group name of 2–60 characters.' using errcode = '22023'; end if;
  if exists (select 1 from university_groups where lower(name) = lower(v) and id <> p_id) then
    raise exception 'A group called “%” already exists.', v using errcode = '23505';
  end if;
  if cardinality(ids) = 0 then raise exception 'Tick at least one university.' using errcode = '22023'; end if;

  -- current members the admin can see (concealed ones are left untouched)
  cur := array(select m.university_id from university_group_members m join universities u on u.id = m.university_id
                where m.group_id = p_id and not u.concealed);
  perform university_group_ids_check(ids, cur);   -- a hidden university may stay, but not be added

  add_ids := array(select x from unnest(ids) x where not (x = any(cur)));
  rem_ids := array(select x from unnest(cur) x where not (x = any(ids)));
  renamed := v <> g.name;
  if not renamed and cardinality(add_ids) = 0 and cardinality(rem_ids) = 0 then
    return jsonb_build_object('changed', false);
  end if;

  delete from university_group_members where group_id = p_id and university_id = any(rem_ids);
  insert into university_group_members (group_id, university_id) select p_id, x from unnest(add_ids) x;
  update university_groups set name = v, updated_by = auth.uid(), updated_at = now() where id = p_id;

  select coalesce(jsonb_agg(u.name order by u.name), '[]') into added   from universities u where u.id = any(add_ids);
  select coalesce(jsonb_agg(u.name order by u.name), '[]') into removed from universities u where u.id = any(rem_ids);
  total := cardinality(ids);
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university_group', p_id, 'update',
          jsonb_build_object('university_group', jsonb_build_object('change', 'edited', 'name', v,
            'from', case when renamed then g.name end, 'to', case when renamed then v end,
            'added', added, 'removed', removed, 'count', total)));
  return jsonb_build_object('changed', true, 'renamed', renamed, 'added', added, 'removed', removed, 'count', total);
end $$;

create function public.delete_university_group(p_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare g university_groups; names jsonb; n int;
begin
  if not is_admin() then raise exception 'Only full admins can delete a university group.' using errcode = '42501'; end if;
  select * into g from university_groups where id = p_id for update;
  if not found then raise exception 'Group not found.' using errcode = 'P0002'; end if;
  select coalesce(jsonb_agg(u.name order by u.name), '[]'), count(*) into names, n
    from university_group_members m join universities u on u.id = m.university_id
   where m.group_id = p_id and not u.concealed;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'university_group', p_id, 'delete',
          jsonb_build_object('university_group', jsonb_build_object('change', 'deleted', 'name', g.name,
            'count', n, 'universities', names)));
  delete from university_groups where id = p_id;   -- members go with it (cascade)
end $$;

revoke all on function public.university_group_members_check(), public.university_group_ids_check(uuid[], uuid[]),
  public.create_university_group(text, uuid[]), public.update_university_group(uuid, text, uuid[]),
  public.delete_university_group(uuid) from public, anon, authenticated;
grant execute on function public.create_university_group(text, uuid[]), public.update_university_group(uuid, text, uuid[]),
  public.delete_university_group(uuid) to authenticated;
