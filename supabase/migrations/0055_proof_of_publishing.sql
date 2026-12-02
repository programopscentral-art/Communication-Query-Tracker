-- ============================================================================
-- 0055_proof_of_publishing.sql — proof of publishing for university staff.
-- (Replaces the earlier, never-applied draft of 0055.)
--
-- Staff (BOA / PMA) on a post:
--  • Published only FROM the publish time (no publish time → any time) and only
--    with at least ONE proof image (max 3). Blocked / Restricted: any time, no proof.
--  • Full admins: any status, any time; proof optional.
--  • Staff may change only the outcome fields of a post (status, issue / blocker,
--    actual publish time) — row security used to let them change ANY field through
--    the API, e.g. move the publish time earlier to get around the rule.
-- Proof images:
--  • Private Storage bucket `post-proofs`, path <university id>/<post id>/<file>;
--    ≤ 2 MB, JPEG / PNG / WebP (the browser compresses before upload). Shown through
--    short-lived signed links. Upload: that university's staff + full admins (post
--    pending, not archived). View: that university's staff + full / read-only admins.
--  • post_proofs: one row per image (max 3 per post, enforced here).
--  • Removing: staff only their own image while the post is pending; FULL ADMINS
--    any image, any time (wrong image / personal data). Recorded in History.
--  • A post that has proof images can't be deleted ("Delete its proof images
--    first") — no orphaned proofs. Images are otherwise kept permanently.
--  • tasks.proof_count (kept by the database) drives the Tasks "Proof" column/filter.
--  • History: "📷 Proof uploaded (n images)" when a post is marked Published with
--    proof; "Proof image removed" (who, when, which post) on every removal.
-- Apply BEFORE deploying the code (the current code doesn't use any of it; staff
-- marking Published without proof will be refused by the database until then).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0055.sql
-- ============================================================================

-- ── Storage bucket (private) ────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-proofs', 'post-proofs', false, 2097152, array['image/jpeg', 'image/png', 'image/webp']);

-- "<uuid>/…" → that uuid; anything malformed → null (policies then simply refuse).
create function public.path_uuid(p_name text, p_part int)
returns uuid language plpgsql immutable set search_path to 'public' as $$
begin
  return split_part(p_name, '/', p_part)::uuid;
exception when others then
  return null;
end $$;

-- ── Proof rows ──────────────────────────────────────────────────────────────
alter table public.tasks add column proof_count int not null default 0;

create table public.post_proofs (
  id            uuid primary key default gen_random_uuid(),
  task_id       uuid not null references public.tasks(id) on delete restrict,  -- no orphans (7)
  university_id uuid not null references public.universities(id),
  storage_path  text not null unique,
  size_bytes    int,
  mime          text,
  uploaded_by   uuid references public.app_users(id) on delete set null,
  uploaded_at   timestamptz not null default now(),
  check (storage_path like university_id::text || '/' || task_id::text || '/%')
);
create index post_proofs_task_idx on public.post_proofs (task_id);

alter table public.post_proofs enable row level security;
revoke all on public.post_proofs from anon, authenticated;
grant select, insert, delete on public.post_proofs to authenticated;
grant all on public.post_proofs to service_role;

-- View: that university's staff + full / read-only admins.
create policy post_proofs_read on public.post_proofs for select to authenticated
  using ((select has_admin_read()) or university_id in (select my_university_ids()));
-- Add: that university's staff + full admins, as themselves (the trigger checks the post).
create policy post_proofs_insert on public.post_proofs for insert to authenticated
  with check (uploaded_by = (select auth.uid())
              and ((select is_admin()) or university_id in (select my_university_ids())));
-- Remove: full admins any time; staff only their own image while the post is pending.
create policy post_proofs_delete on public.post_proofs for delete to authenticated
  using ((select is_admin())
         or (uploaded_by = (select auth.uid())
             and university_id in (select my_university_ids())
             and exists (select 1 from tasks t where t.id = post_proofs.task_id and t.execution_status = 'pending')));

-- Checks on every new proof row (any path): right post, max 3, post pending + live.
create function public.post_proofs_check()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare t tasks; n int;
begin
  select * into t from tasks where id = new.task_id for update;  -- serialises uploads per post
  if not found then raise exception 'Post not found.' using errcode = 'P0002'; end if;
  if t.university_id is distinct from new.university_id then
    raise exception 'The proof must belong to the post''s university.' using errcode = '23514';
  end if;
  if exists (select 1 from archived_tasks a where a.task_id = new.task_id) then
    raise exception 'This post is archived (before go-live) — no proof needed.' using errcode = '42501';
  end if;
  if t.execution_status <> 'pending' and not is_admin() then
    raise exception 'Proof can only be added while the post is pending.' using errcode = '42501';
  end if;
  select count(*) into n from post_proofs where task_id = new.task_id;
  if n >= 3 then
    raise exception 'A post can have at most 3 proof images.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger post_proofs_check_trg before insert on public.post_proofs
  for each row execute function public.post_proofs_check();

-- Keep tasks.proof_count right, and record removals in History.
create function public.post_proofs_after()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    update tasks set proof_count = (select count(*) from post_proofs where task_id = new.task_id) where id = new.task_id;
    return null;
  end if;
  update tasks set proof_count = (select count(*) from post_proofs where task_id = old.task_id) where id = old.task_id;
  insert into audit_log (actor_id, entity, entity_id, action, changes)
  values (auth.uid(), 'task', old.task_id, 'proof_removed',
          jsonb_build_object('proof', jsonb_build_object('change', 'removed', 'file', split_part(old.storage_path, '/', 3),
                                                          'by_admin', is_admin(), 'uploaded_at', old.uploaded_at)));
  return null;
end $$;
create trigger post_proofs_after_trg after insert or delete on public.post_proofs
  for each row execute function public.post_proofs_after();

-- A post with proof images can't be deleted (clear message; the FK also refuses).
create function public.tasks_keep_proofs()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from post_proofs where task_id = old.id) then
    raise exception 'This post has proof images. Delete its proof images first.' using errcode = '23503';
  end if;
  return old;
end $$;
create trigger tasks_keep_proofs_trg before delete on public.tasks
  for each row execute function public.tasks_keep_proofs();

-- History: "📷 Proof uploaded (n images)" when a post becomes Published with proof.
create function public.tasks_proof_history()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.execution_status = 'published' and old.execution_status is distinct from 'published' and new.proof_count > 0 then
    insert into audit_log (actor_id, entity, entity_id, action, changes)
    values (auth.uid(), 'task', new.id, 'proof', jsonb_build_object('proof', jsonb_build_object('change', 'uploaded', 'count', new.proof_count)));
  end if;
  return null;
end $$;
create trigger tasks_proof_history_trg after update of execution_status on public.tasks
  for each row execute function public.tasks_proof_history();

-- ── Status rules for staff (0034's function + the publish-time / proof rules) ─
create or replace function public.tasks_status_lock()
 returns trigger
 language plpgsql
as $function$
declare
  is_staff boolean := current_user in ('authenticated', 'anon') and not is_admin();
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
  end if;

  return new;
end $function$;

-- Staff may change only the outcome fields of a post (any column, any path).
-- (proof_count is kept by the database through a SECURITY DEFINER trigger, not by staff.)
create function public.tasks_staff_columns_guard()
 returns trigger
 language plpgsql
as $function$
declare
  is_staff boolean := current_user in ('authenticated', 'anon') and not is_admin();
  allowed  text[]  := array['execution_status', 'issue_blocker', 'actual_publish_date', 'updated_by', 'updated_at'];
begin
  if is_staff and (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception 'University staff can only update the status and issue / blocker of a post.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $function$;
create trigger tasks_staff_columns_guard_trg before update on public.tasks
  for each row execute function public.tasks_staff_columns_guard();

-- ── Storage access (bucket post-proofs only) ────────────────────────────────
create policy post_proofs_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'post-proofs'
         and ((select public.has_admin_read()) or public.path_uuid(name, 1) in (select public.my_university_ids())));
create policy post_proofs_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'post-proofs'
              and ((select public.is_admin()) or public.path_uuid(name, 1) in (select public.my_university_ids()))
              and exists (select 1 from public.tasks t
                           where t.id = public.path_uuid(name, 2)
                             and t.university_id = public.path_uuid(name, 1)
                             and (t.execution_status = 'pending' or (select public.is_admin()))
                             and not exists (select 1 from public.archived_tasks a where a.task_id = t.id)));
-- No update / delete policies: files are removed only by the server (service role)
-- after the proof row was removed under the rules above.

revoke all on function public.path_uuid(text, int) from public, anon;
grant execute on function public.path_uuid(text, int) to authenticated, service_role;
revoke all on function public.post_proofs_check(), public.post_proofs_after(), public.tasks_keep_proofs(),
  public.tasks_proof_history() from public, anon, authenticated;
