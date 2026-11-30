-- ============================================================================
-- 0048_data_source_admins.sql — only an allow-list may switch the data source
-- (Admin → Source: Google Sheet ↔ This app). Enforced in the DATABASE, so a
-- direct API call by any other full admin is refused too.
--
--  • data_source_admins: email + display name (shown in "Only … can change the
--    data source."). Seeded: Pravalika Sabbavarapu, Catherine Joanna Mathews.
--    Only people on the list add/remove names; only full admins can be added;
--    the list can never be empty.
--  • app_settings: changing data_source_mode is refused for any signed-in user
--    not on the list (errcode 42501). Calls without a user (service role, DB
--    maintenance) stay allowed. Every other app_settings column is unaffected.
--  • History (audit_log): every mode switch (who, when, from → to) and every
--    allow-list addition/removal.
-- Apply BEFORE deploying the code (backward-compatible: the current code still
-- works for listed people; others get a database error until the new page ships).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0048.sql
-- ============================================================================

-- ── The allow-list ──────────────────────────────────────────────────────────
create table public.data_source_admins (
  email        text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  added_by     uuid references public.app_users(id) on delete set null,
  added_at     timestamptz not null default now()
);

-- Names are listed oldest first; these two are seeded in the order the user gave.
insert into public.data_source_admins (email, display_name, added_at) values
  ('pravalika.s@nxtwave.co.in', 'Pravalika Sabbavarapu', now() - interval '1 second'),
  ('catherine.joannamathews@nxtwave.co.in', 'Catherine Joanna Mathews', now());

-- "Pravalika Sabbavarapu and Catherine Joanna Mathews" (oldest first).
create function public.data_source_admin_names()
returns text
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare n text[];
begin
  select array_agg(btrim(display_name) order by added_at, display_name) into n from data_source_admins;
  if n is null then return 'the data-source admins'; end if;
  if cardinality(n) = 1 then return n[1]; end if;
  return array_to_string(n[1:cardinality(n) - 1], ', ') || ' and ' || n[cardinality(n)];
end $$;

-- True only for a signed-in FULL admin whose email is on the list.
create function public.can_change_data_source()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1
    from app_users a
    join data_source_admins d on d.email = lower(btrim(a.email))
    where a.id = auth.uid() and a.role = 'admin'
  )
$$;

revoke all on function public.data_source_admin_names() from public, anon;
revoke all on function public.can_change_data_source() from public, anon;
grant execute on function public.data_source_admin_names() to authenticated, service_role;
grant execute on function public.can_change_data_source() to authenticated, service_role;

alter table public.data_source_admins enable row level security;
revoke all on public.data_source_admins from anon, authenticated;
grant select, insert, delete on public.data_source_admins to authenticated;
grant all on public.data_source_admins to service_role;

-- Full and read-only admins can see who is on the list.
create policy dsa_admin_read on public.data_source_admins
  for select using ((select has_admin_read()));
-- Only people on the list add names, and only full admins can be added.
create policy dsa_listed_insert on public.data_source_admins
  for insert with check (
    (select can_change_data_source())
    and exists (select 1 from app_users a
                where lower(btrim(a.email)) = data_source_admins.email and a.role = 'admin')
  );
-- Only people on the list remove names (the trigger below keeps at least one).
create policy dsa_listed_delete on public.data_source_admins
  for delete using ((select can_change_data_source()));

-- The list can never become empty.
create function public.data_source_admins_not_empty()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not exists (select 1 from data_source_admins) then
    raise exception 'The list of people who can change the data source can never be empty — add someone else first.'
      using errcode = '23514';
  end if;
  return null;
end $$;

create trigger data_source_admins_not_empty_trg
  after delete on public.data_source_admins
  for each statement execute function public.data_source_admins_not_empty();

-- History: additions and removals.
create function public.data_source_admins_log()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare r data_source_admins;
begin
  if tg_op = 'INSERT' then r := new; else r := old; end if;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'data_source_admin', null, case when tg_op = 'INSERT' then 'insert' else 'delete' end,
          jsonb_build_object('data_source_admin',
            jsonb_build_object('change', case when tg_op = 'INSERT' then 'added' else 'removed' end,
                               'email', r.email, 'name', r.display_name)));
  return null;
end $$;

create trigger data_source_admins_log_trg
  after insert or delete on public.data_source_admins
  for each row execute function public.data_source_admins_log();

-- ── Guard + History on the mode itself ──────────────────────────────────────
create function public.app_settings_mode_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.data_source_mode is distinct from old.data_source_mode
     and auth.uid() is not null
     and not can_change_data_source() then
    raise exception 'Only % can change the data source.', data_source_admin_names()
      using errcode = '42501';
  end if;
  return new;
end $$;

create trigger app_settings_mode_guard_trg
  before update of data_source_mode on public.app_settings
  for each row execute function public.app_settings_mode_guard();

create function public.app_settings_mode_log()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.data_source_mode is distinct from old.data_source_mode then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'data_source', null, 'update',
            jsonb_build_object('data_source_mode',
              jsonb_build_object('from', old.data_source_mode, 'to', new.data_source_mode)));
  end if;
  return null;
end $$;

create trigger app_settings_mode_log_trg
  after update of data_source_mode on public.app_settings
  for each row execute function public.app_settings_mode_log();

-- Trigger functions are never called directly.
revoke all on function public.data_source_admins_not_empty() from public, anon, authenticated;
revoke all on function public.data_source_admins_log() from public, anon, authenticated;
revoke all on function public.app_settings_mode_guard() from public, anon, authenticated;
revoke all on function public.app_settings_mode_log() from public, anon, authenticated;
