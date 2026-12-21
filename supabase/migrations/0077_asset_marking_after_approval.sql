-- 0077 asset_marking_after_approval — students on an Assets dispatch can be marked Given / Not given only once a full
-- admin has APPROVED the university's acknowledgement (0076 allowed it from the first submit: submitted / sent back /
-- approved). Only asset_mark_students changes; its rights stay (create or replace keeps grants). Marks already saved
-- are kept. Nothing else changes.
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0077.sql (restores the 0076 function).

-- ── Mark students (a ticked receiver, only once the SE team has approved what arrived) ──
-- p_status: 'given' | 'not_given' | null (undo). p_bulk: write a History line (single marks don't).
create or replace function public.asset_mark_students(p_id uuid, p_ids uuid[], p_status text, p_remarks text default null, p_bulk boolean default false)
returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_boa uuid := current_boa_id();
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_ids, '{}')) x where x is not null);
  n int;
begin
  if is_admin() then
    raise exception 'The university team marks students. Admins can watch progress.' using errcode = '42501';
  end if;
  if v_boa is null then
    raise exception 'Only the university staff ticked on this dispatch can mark students.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for share;
  if not found or d.university_id in (select concealed_university_ids())
     or d.university_id not in (select my_university_ids())
     or not exists (select 1 from asset_dispatch_receivers r where r.dispatch_id = p_id and r.boa_id = v_boa) then
    raise exception 'Only the university staff ticked on this dispatch can mark students.' using errcode = '42501';
  end if;
  if d.status = 'cancelled' then
    raise exception 'This dispatch was cancelled.' using errcode = 'PB041';
  end if;
  if d.status <> 'approved' then
    raise exception 'Students can be marked once the SE team approves what arrived.' using errcode = 'PB041';
  end if;
  if p_status is not null and p_status not in ('given', 'not_given') then
    raise exception 'Unknown status.' using errcode = '22023';
  end if;
  if cardinality(v_ids) = 0 then
    raise exception 'Pick at least one student.' using errcode = 'PB040';
  end if;
  if p_status = 'not_given' and v_remarks is null then
    raise exception 'Write why it wasn''t given.' using errcode = 'PB040';
  end if;
  if char_length(coalesce(v_remarks, '')) > 1000 then
    raise exception 'Remarks can be at most 1000 characters.' using errcode = 'PB040';
  end if;
  if (select count(*) from asset_students s where s.dispatch_id = p_id and s.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Some students aren''t on this dispatch''s list any more. Reload the page.' using errcode = 'PB040';
  end if;

  update asset_students s
     set status = p_status,
         remarks = case when p_status = 'not_given' then v_remarks end,
         marked_by = case when p_status is null then null else auth.uid() end,
         marked_at = case when p_status is null then null else now() end
   where s.dispatch_id = p_id and s.id = any (v_ids);
  get diagnostics n = row_count;
  if p_bulk then
    perform asset_log(p_id, case when p_status is null then 'Cleared the mark on ' else 'Marked ' end
      || n || ' student' || case when n = 1 then '' else 's' end
      || case p_status when 'given' then ' as Given' when 'not_given' then ' as Not given' else '' end || '.');
  end if;
  return jsonb_build_object('count', n);
end $$;
