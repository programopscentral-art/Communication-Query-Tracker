-- 0061 post_groups — "My posts", part 1
--
-- Who created a post and when were already recorded: tasks.created_source_by (set by + New since 0013)
-- and tasks.created_at (default now()). Sheet posts have no creator and stay out of "My posts".
-- This adds:
--   1. tasks.post_group_id — the posts one + New created together (one per university) share it.
--      + New fills it from now on (one id per submission, generated on the server).
--   2. Backfill for existing + New posts: same creator, same message, same publish time, created within
--      60 seconds of the previous post of the group → one group (on 2026-12-08: 24 groups, 713 posts; every
--      group was saved in one statement, so its posts share the exact same created_at).
--      Done with the "last updated" and History triggers switched off: no post's updated_at changes,
--      nothing is added to History, no reminders are rebuilt (post_group_id is not a reminder column).
--   3. Guard tasks_keep_creation: for signed-in users (and the public key) created_at, created_source_by and
--      post_group_id can't be changed afterwards — a change is silently kept at the old value, not refused,
--      so a normal edit never fails because of it. On insert, created_at = now() and a creator, if given, is
--      the signed-in user (nobody can create a post "as" someone else). The service role (sheet sync, cron)
--      and database maintenance are not affected.
-- Rollback: PingBoard-backups/rollback-0061.sql (+ snapshot-0061-before.json). Deploy the pre-0061 code first
-- (+ New writes post_group_id).

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'tasks' and column_name = 'post_group_id') then
    raise exception '0061 stopped: tasks.post_group_id already exists (already applied?).';
  end if;
end $$;

-- ── 1. column + indexes ──────────────────────────────────────────────────────────────────────────
alter table public.tasks add column post_group_id uuid;
comment on column public.tasks.post_group_id is
  'Posts created together by one + New (one per university) share this id. NULL = sheet post or created before 0061 without a group.';

create index tasks_post_group_idx on public.tasks (post_group_id) where post_group_id is not null;
create index tasks_creator_publish_idx on public.tasks (created_source_by, publish_at) where created_source_by is not null;

-- ── 2. backfill existing + New posts (no updated_at / History / reminder side effects) ──────────
alter table public.tasks disable trigger tasks_set_updated_at;
alter table public.tasks disable trigger audit_task_change_trg;

with x as (
  select id, created_source_by, md5(coalesce(message_content, '')) mh, publish_at, created_at
    from public.tasks
   where created_source_by is not null and post_group_id is null),
y as (
  select x.*,
         case when lag(created_at) over w is null
                or created_at - lag(created_at) over w > interval '60 seconds' then 1 else 0 end brk
    from x window w as (partition by created_source_by, mh, publish_at order by created_at, id)),
z as (
  select y.*, sum(brk) over (partition by created_source_by, mh, publish_at order by created_at, id) g from y),
grp as (
  select created_source_by, mh, publish_at, g, gen_random_uuid() gid
    from z group by created_source_by, mh, publish_at, g)
update public.tasks t
   set post_group_id = grp.gid
  from z join grp using (created_source_by, mh, publish_at, g)
 where t.id = z.id;

alter table public.tasks enable trigger tasks_set_updated_at;
alter table public.tasks enable trigger audit_task_change_trg;

-- ── 3. guard: creation facts can't be rewritten by signed-in users ──────────────────────────────
create function public.tasks_keep_creation()
 returns trigger
 language plpgsql
as $function$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;                       -- service role (sheet sync, cron) / maintenance: unchanged behaviour
  end if;
  if tg_op = 'INSERT' then
    new.created_at := now();
    if new.created_source_by is not null then
      new.created_source_by := auth.uid();
    end if;
  else
    new.created_at        := old.created_at;
    new.created_source_by := old.created_source_by;
    new.post_group_id     := old.post_group_id;
  end if;
  return new;
end $function$;

-- Fires before tasks_set_updated_at / tasks_staff_columns_guard_trg (BEFORE triggers run in name order),
-- so the staff guard sees the kept values and never refuses a request because of them.
create trigger tasks_keep_creation_trg before insert or update on public.tasks
  for each row execute function public.tasks_keep_creation();

revoke all on function public.tasks_keep_creation() from public, anon, authenticated;
