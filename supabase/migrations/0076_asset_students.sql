-- 0076 asset_students — student-level distribution for Assets (0074): the SE team attaches the list of students who
-- should receive a dispatch's items (CSV read in the browser; only Student ID, Name and Batch are stored), and after
-- the university has confirmed what arrived the ticked receivers mark each student Given / Not given (remarks).
--
--   • asset_students: one row per student per dispatch (dispatch_id cascade, position = order in the CSV, student_id,
--     name, batch, status null | given | not_given, remarks (required for not_given, otherwise null), marked_by / at).
--     Student IDs are unique per dispatch ignoring case. Linked to the dispatch, so to its university, event and items.
--   • asset_dispatches: no_students ("No students for this dispatch", e.g. cameras that come back), student_list_file,
--     student_list_by, student_list_at.
--   • Read: full + read-only admins every list; staff only lists of dispatches they can read (a ticked receiver, not
--     cancelled — the 0074 dispatch rules). Counts per dispatch: view asset_student_counts (security_invoker).
--   • Writes only through functions (each all-or-nothing):
--       asset_create / asset_update (0074, replaced) — also take students[], student_file, no_students. A dispatch
--         needs a list OR "No students" (checked when the payload carries no_students; the app always sends it, so
--         the code still live before the deploy keeps working). Edit: students absent = keep, [] = remove, list = replace.
--       asset_replace_student_list(dispatch, file, students[]) — full admins, any status but cancelled; students whose
--         ID (any case) is in the new file keep their status / remarks / marked by + at; the rest are removed.
--       asset_remove_student_list(dispatch) — full admins, only while open.
--       asset_mark_students(dispatch, ids[], status, remarks, bulk) — only a ticked receiver (not a full admin), only
--         after the university has submitted at least once (submitted / sentback / approved), never when cancelled.
--   • History (asset_dispatch_log): list attached / replaced / removed (count + file name) and bulk marks (count only).
--     No student details are written anywhere else; no Teams cards.
-- Apply BEFORE deploying the code.
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0076.sql

-- ── Tables ──────────────────────────────────────────────────────────────────
alter table public.asset_dispatches
  add column no_students       boolean not null default false,
  add column student_list_file text check (char_length(student_list_file) <= 255),
  add column student_list_by   uuid,
  add column student_list_at   timestamptz;

create table public.asset_students (
  id          uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  position    int  not null,
  student_id  text not null check (btrim(student_id) <> '' and char_length(student_id) <= 100),
  name        text not null check (btrim(name) <> '' and char_length(name) <= 200),
  batch       text check (char_length(batch) <= 100),
  status      text check (status in ('given', 'not_given')),
  remarks     text check (char_length(remarks) <= 1000),
  marked_by   uuid,
  marked_at   timestamptz,
  constraint asset_students_mark_check check (
       (status is null and remarks is null and marked_by is null and marked_at is null)
    or (status = 'given' and remarks is null and marked_at is not null)
    or (status = 'not_given' and btrim(coalesce(remarks, '')) <> '' and marked_at is not null))
);
create unique index asset_students_dispatch_sid_key on public.asset_students (dispatch_id, upper(student_id));
create index asset_students_dispatch_pos_idx on public.asset_students (dispatch_id, position);

alter table public.asset_students enable row level security;
create policy asset_students_read on public.asset_students for select to authenticated
  using (exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
revoke all on public.asset_students from anon;
revoke insert, update, delete, truncate on public.asset_students from authenticated;

-- Counts for the lists (row rules of asset_students apply).
create view public.asset_student_counts with (security_invoker = on) as
  select s.dispatch_id,
         count(*)::int                                        as total,
         count(*) filter (where s.status = 'given')::int      as given,
         count(*) filter (where s.status = 'not_given')::int  as not_given
    from public.asset_students s
   group by s.dispatch_id;
revoke all on public.asset_student_counts from anon;
grant select on public.asset_student_counts to authenticated;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Cleans a student array: trims; rows without a Student ID or a name dropped; duplicate IDs (any case) keep the
-- first; at most 5,000. Returns [{student_id, name, batch}] in file order.
create function public.asset_clean_students(p jsonb) returns jsonb
language plpgsql immutable set search_path to 'public' as $$
declare
  v jsonb;
  n int;
begin
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'The student list isn''t valid. Upload the CSV again.' using errcode = 'PB040';
  end if;
  if jsonb_array_length(p) > 20000 then
    raise exception 'That''s more than 5,000 students.' using errcode = 'PB040';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('student_id', t.sid, 'name', t.nm, 'batch', t.bt) order by t.n), '[]'::jsonb)
    into v
    from (select distinct on (upper(s.sid)) s.sid, s.nm, s.bt, s.n
            from (select nullif(btrim(e->>'student_id'), '') sid, nullif(btrim(e->>'name'), '') nm,
                         nullif(btrim(e->>'batch'), '') bt, o.n
                    from jsonb_array_elements(p) with ordinality o(e, n)
                   where jsonb_typeof(e) = 'object') s
           where s.sid is not null and s.nm is not null
           order by upper(s.sid), s.n) t;
  n := jsonb_array_length(v);
  if n = 0 then
    raise exception 'No valid student rows found.' using errcode = 'PB040';
  end if;
  if n > 5000 then
    raise exception 'That''s more than 5,000 students.' using errcode = 'PB040';
  end if;
  if exists (select 1 from jsonb_array_elements(v) e where char_length(e->>'student_id') > 100) then
    raise exception 'A Student ID can be at most 100 characters.' using errcode = 'PB040';
  end if;
  if exists (select 1 from jsonb_array_elements(v) e where char_length(e->>'name') > 200) then
    raise exception 'A student name can be at most 200 characters.' using errcode = 'PB040';
  end if;
  if exists (select 1 from jsonb_array_elements(v) e where char_length(e->>'batch') > 100) then
    raise exception 'A batch can be at most 100 characters.' using errcode = 'PB040';
  end if;
  return v;
end $$;

create function public.asset_clean_file(p text) returns text
language sql immutable set search_path to 'public' as $$
  select left(nullif(btrim(coalesce(p, '')), ''), 255)
$$;

-- "60 students (kkh.csv)"
create function public.asset_students_label(p_count int, p_file text) returns text
language sql immutable set search_path to 'public' as $$
  select p_count || ' student' || case when p_count = 1 then '' else 's' end || coalesce(' (' || p_file || ')', '')
$$;

-- Puts a cleaned list on a dispatch (caller has checked who / status and locked the dispatch). Students whose ID
-- (any case) is already there keep their mark; the rest are removed; new ones added unmarked.
create function public.asset_set_students(p_dispatch uuid, p_file text, p_clean jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_removed int;
  v_kept int;
  v_kept_marked int;
  v_added int;
begin
  with gone as (
    delete from asset_students s
     where s.dispatch_id = p_dispatch
       and upper(s.student_id) not in (select upper(e->>'student_id') from jsonb_array_elements(p_clean) e)
    returning 1)
  select count(*) into v_removed from gone;
  select count(*), count(*) filter (where s.status is not null) into v_kept, v_kept_marked
    from asset_students s where s.dispatch_id = p_dispatch;
  update asset_students s
     set student_id = x.sid, name = x.nm, batch = x.bt, position = x.n
    from (select e->>'student_id' sid, e->>'name' nm, e->>'batch' bt, o.n::int n
            from jsonb_array_elements(p_clean) with ordinality o(e, n)) x
   where s.dispatch_id = p_dispatch and upper(s.student_id) = upper(x.sid);
  insert into asset_students (dispatch_id, position, student_id, name, batch)
  select p_dispatch, o.n, e->>'student_id', e->>'name', e->>'batch'
    from jsonb_array_elements(p_clean) with ordinality o(e, n)
   where not exists (select 1 from asset_students s where s.dispatch_id = p_dispatch and upper(s.student_id) = upper(e->>'student_id'));
  get diagnostics v_added = row_count;
  update asset_dispatches
     set student_list_file = p_file, student_list_by = auth.uid(), student_list_at = now(), no_students = false, updated_at = now()
   where id = p_dispatch;
  return jsonb_build_object('count', jsonb_array_length(p_clean), 'kept', v_kept, 'kept_marked', v_kept_marked,
                            'removed', v_removed, 'added', v_added);
end $$;

-- ── Create (0074 + students) ────────────────────────────────────────────────
create or replace function public.asset_create(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_uni uuid;
  v_items jsonb;
  v_id uuid;
  v_code text;
  v_recv uuid[];
  v_card jsonb;
  v_exp date;
  v_students jsonb := '[]'::jsonb;
  v_file text := asset_clean_file(p->>'student_file');
  v_none boolean := coalesce(p->>'no_students', '') = 'true';
begin
  if not is_admin() then
    raise exception 'Only full admins can create dispatches.' using errcode = '42501';
  end if;
  begin
    v_uni := nullif(p->>'university_id', '')::uuid;
  exception when others then
    v_uni := null;
  end;
  if v_uni is not null and exists (select 1 from universities u where u.id = v_uni and u.hidden) then
    raise exception 'Choose the university.' using errcode = 'PB040';
  end if;
  v_items := asset_clean_payload(p, v_uni);
  if jsonb_typeof(p->'students') = 'array' and jsonb_array_length(p->'students') > 0 then
    v_students := asset_clean_students(p->'students');
  elsif p ? 'no_students' and not v_none then
    raise exception 'Upload the student CSV, or tick "No students for this dispatch".' using errcode = 'PB040';
  end if;
  v_exp := (p->>'expected_delivery')::date;
  select array_agg(distinct (x)::uuid) into v_recv from jsonb_array_elements_text(p->'receivers') x;
  v_code := asset_code(nextval('asset_dispatch_code_seq'));

  insert into asset_dispatches (code, created_by, university_id, event_name, origin, dispatch_date, courier, tracking_id,
                                tracking_url, expected_delivery, note, packed_photos, receipt_photos, clock_start, no_students)
  values (v_code, auth.uid(), v_uni, nullif(btrim(p->>'event_name'), ''),
          coalesce(nullif(btrim(p->>'origin'), ''), 'Hyderabad'), (p->>'dispatch_date')::date, btrim(p->>'courier'),
          nullif(btrim(p->>'tracking_id'), ''), asset_clean_url(p->>'tracking_url'), v_exp, nullif(btrim(p->>'note'), ''),
          asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'packed_photos', '[]'::jsonb))), 'assets/se/', 'Packed box photo'),
          asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'receipt_photos', '[]'::jsonb))), 'assets/se/', 'Courier receipt photo'),
          v_exp, jsonb_array_length(v_students) = 0 and v_none)
  returning id into v_id;

  insert into asset_dispatch_receivers (dispatch_id, boa_id) select v_id, unnest(v_recv);
  insert into asset_items (dispatch_id, position, name, category, asset_tag, serial, qty, condition, remarks)
  select v_id, o.n, x->>'name', x->>'category', x->>'asset_tag', x->>'serial', (x->>'qty')::int, x->>'condition', x->>'remarks'
    from jsonb_array_elements(v_items) with ordinality o(x, n);

  perform asset_log(v_id, 'Dispatched ' || v_code || ' to ' || (select name from universities where id = v_uni)
    || ': ' || asset_items_summary(v_id) || ' via ' || btrim(p->>'courier') || '. Receivers: ' || asset_names(v_recv) || '.');
  if jsonb_array_length(v_students) > 0 then
    perform asset_set_students(v_id, v_file, v_students);
    perform asset_log(v_id, 'Student list attached: ' || asset_students_label(jsonb_array_length(v_students), v_file) || '.');
  end if;
  v_card := asset_queue_card(v_id, 'created', v_recv);
  return jsonb_build_object('id', v_id, 'code', v_code, 'names', asset_names(v_recv), 'students', jsonb_array_length(v_students)) || v_card;
end $$;

-- ── Edit (only while open; 0074 + students) ─────────────────────────────────
-- students: absent / null = keep the list; [] = remove it; a list = replace it (same rules as Replace).
create or replace function public.asset_update(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_items jsonb;
  v_old_items text;
  v_recv uuid[];
  v_old_recv uuid[];
  v_added uuid[];
  v_removed uuid[];
  v_exp date;
  v_changes text[] := '{}';
  v_card jsonb := '{}'::jsonb;
  v_packed text[];
  v_receipt text[];
  v_new asset_dispatches%rowtype;
  v_had_list boolean;
  v_students jsonb;
  v_file text := asset_clean_file(p->>'student_file');
  v_none boolean;
  v_list_text text;
begin
  if not is_admin() then
    raise exception 'Only full admins can edit dispatches.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status = 'cancelled' then
    raise exception 'This dispatch was cancelled, so it can no longer be edited.' using errcode = 'PB041';
  end if;
  if d.status <> 'open' then
    raise exception 'The university has already submitted, so this can no longer be edited.' using errcode = 'PB041';
  end if;
  if nullif(p->>'university_id', '') is not null and (p->>'university_id') <> d.university_id::text then
    raise exception 'The university can''t be changed. Cancel this dispatch and create a new one.' using errcode = 'PB040';
  end if;
  v_items := asset_clean_payload(p, d.university_id);
  v_had_list := exists (select 1 from asset_students s where s.dispatch_id = p_id);
  if jsonb_typeof(p->'students') = 'array' and jsonb_array_length(p->'students') > 0 then
    v_students := asset_clean_students(p->'students');
  elsif jsonb_typeof(p->'students') = 'array' then
    v_students := '[]'::jsonb;    -- remove the list
  end if;
  v_none := case when p ? 'no_students' then coalesce(p->>'no_students', '') = 'true' else d.no_students end;
  if p ? 'no_students' and not v_none
     and (case when v_students is null then not v_had_list else jsonb_array_length(v_students) = 0 end) then
    raise exception 'Upload the student CSV, or tick "No students for this dispatch".' using errcode = 'PB040';
  end if;
  v_exp := (p->>'expected_delivery')::date;
  select array_agg(distinct (x)::uuid) into v_recv from jsonb_array_elements_text(p->'receivers') x;
  select coalesce(array_agg(boa_id), '{}') into v_old_recv from asset_dispatch_receivers where dispatch_id = p_id;
  v_added := array(select unnest(v_recv) except select unnest(v_old_recv));
  v_removed := array(select unnest(v_old_recv) except select unnest(v_recv));
  v_packed := asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'packed_photos', '[]'::jsonb))), 'assets/se/', 'Packed box photo');
  v_receipt := asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'receipt_photos', '[]'::jsonb))), 'assets/se/', 'Courier receipt photo');

  select coalesce(string_agg(concat_ws('|', name, category, asset_tag, serial, qty, condition, remarks), '¦' order by position), '')
    into v_old_items from asset_items where dispatch_id = p_id;

  -- the list first (asset_set_students stamps updated_at / list fields; the update below keeps them)
  if v_students is not null and jsonb_array_length(v_students) > 0 then
    perform asset_set_students(p_id, v_file, v_students);
    v_list_text := case when v_had_list then 'Student list replaced: ' else 'Student list attached: ' end
                   || asset_students_label(jsonb_array_length(v_students), v_file) || '.';
  elsif v_students is not null and v_had_list then
    delete from asset_students where dispatch_id = p_id;
    update asset_dispatches set student_list_file = null, student_list_by = null, student_list_at = null where id = p_id;
    v_list_text := 'Student list removed' || coalesce(' (' || d.student_list_file || ')', '') || '.';
  end if;

  update asset_dispatches
     set event_name = nullif(btrim(p->>'event_name'), ''),
         origin = coalesce(nullif(btrim(p->>'origin'), ''), 'Hyderabad'),
         dispatch_date = (p->>'dispatch_date')::date,
         courier = btrim(p->>'courier'),
         tracking_id = nullif(btrim(p->>'tracking_id'), ''),
         tracking_url = asset_clean_url(p->>'tracking_url'),
         expected_delivery = v_exp,
         clock_start = case when v_exp is distinct from d.expected_delivery then v_exp else d.clock_start end,
         note = nullif(btrim(p->>'note'), ''),
         packed_photos = v_packed,
         receipt_photos = v_receipt,
         no_students = v_none and not exists (select 1 from asset_students s where s.dispatch_id = p_id),
         updated_at = now()
   where id = p_id
  returning * into v_new;

  delete from asset_items where dispatch_id = p_id;
  insert into asset_items (dispatch_id, position, name, category, asset_tag, serial, qty, condition, remarks)
  select p_id, o.n, x->>'name', x->>'category', x->>'asset_tag', x->>'serial', (x->>'qty')::int, x->>'condition', x->>'remarks'
    from jsonb_array_elements(v_items) with ordinality o(x, n);
  delete from asset_dispatch_receivers where dispatch_id = p_id and boa_id = any (v_removed);
  insert into asset_dispatch_receivers (dispatch_id, boa_id) select p_id, unnest(v_added);

  if v_new.event_name is distinct from d.event_name then v_changes := v_changes || 'event'::text; end if;
  if v_new.origin is distinct from d.origin then v_changes := v_changes || 'dispatch location'::text; end if;
  if v_new.dispatch_date is distinct from d.dispatch_date then
    v_changes := v_changes || ('dispatch date ' || to_char(d.dispatch_date, 'DD Mon') || ' → ' || to_char(v_new.dispatch_date, 'DD Mon')); end if;
  if v_new.courier is distinct from d.courier then v_changes := v_changes || ('courier ' || d.courier || ' → ' || v_new.courier); end if;
  if v_new.tracking_id is distinct from d.tracking_id or v_new.tracking_url is distinct from d.tracking_url then
    v_changes := v_changes || 'tracking'::text; end if;
  if v_new.expected_delivery is distinct from d.expected_delivery then
    v_changes := v_changes || ('expected delivery ' || to_char(d.expected_delivery, 'DD Mon') || ' → ' || to_char(v_new.expected_delivery, 'DD Mon')); end if;
  if v_new.note is distinct from d.note then v_changes := v_changes || 'note'::text; end if;
  if v_new.packed_photos is distinct from d.packed_photos or v_new.receipt_photos is distinct from d.receipt_photos then
    v_changes := v_changes || 'photos'::text; end if;
  if (select coalesce(string_agg(concat_ws('|', name, category, asset_tag, serial, qty, condition, remarks), '¦' order by position), '')
        from asset_items where dispatch_id = p_id) is distinct from v_old_items then
    v_changes := v_changes || ('products (' || asset_items_summary(p_id) || ')'); end if;
  if cardinality(v_added) > 0 then v_changes := v_changes || ('added ' || asset_names(v_added)); end if;
  if cardinality(v_removed) > 0 then v_changes := v_changes || ('removed ' || asset_names(v_removed)); end if;
  if v_list_text is null and v_new.no_students is distinct from d.no_students then
    v_changes := v_changes || case when v_new.no_students then 'ticked "No students for this dispatch"' else 'unticked "No students for this dispatch"' end;
  end if;

  if cardinality(v_changes) = 0 and v_list_text is null then
    return jsonb_build_object('code', d.code, 'changed', false);
  end if;
  if cardinality(v_changes) > 0 then
    perform asset_log(p_id, 'Edited: ' || array_to_string(v_changes, '; ') || '.');
  end if;
  if v_list_text is not null then
    perform asset_log(p_id, v_list_text);
  end if;
  if cardinality(v_added) > 0 then
    v_card := asset_queue_card(p_id, 'added', v_added);
  end if;
  return jsonb_build_object('code', d.code, 'changed', true, 'added_names', asset_names(v_added)) || v_card;
end $$;

-- ── Replace / upload the list (full admins, any status but cancelled) ───────
create function public.asset_replace_student_list(p_id uuid, p_file text, p_students jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_clean jsonb;
  v_had boolean;
  v_file text := asset_clean_file(p_file);
  r jsonb;
begin
  if not is_admin() then
    raise exception 'Only full admins can change the student list.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status = 'cancelled' then
    raise exception 'This dispatch was cancelled, so its student list can''t be changed.' using errcode = 'PB041';
  end if;
  v_clean := asset_clean_students(p_students);
  v_had := exists (select 1 from asset_students s where s.dispatch_id = p_id);
  r := asset_set_students(p_id, v_file, v_clean);
  perform asset_log(p_id, case when v_had then 'Student list replaced: ' else 'Student list attached: ' end
    || asset_students_label(jsonb_array_length(v_clean), v_file) || '.');
  return r || jsonb_build_object('replaced', v_had);
end $$;

-- ── Remove the list (full admins, only while open) ──────────────────────────
create function public.asset_remove_student_list(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  n int;
begin
  if not is_admin() then
    raise exception 'Only full admins can change the student list.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status <> 'open' then
    raise exception 'The student list can only be removed before the university confirms what arrived.' using errcode = 'PB041';
  end if;
  delete from asset_students where dispatch_id = p_id;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'There is no student list to remove.' using errcode = 'PB041';
  end if;
  update asset_dispatches set student_list_file = null, student_list_by = null, student_list_at = null, updated_at = now() where id = p_id;
  perform asset_log(p_id, 'Student list removed' || coalesce(' (' || d.student_list_file || ')', '') || '.');
  return jsonb_build_object('removed', n);
end $$;

-- ── Mark students (a ticked receiver, after the university confirmed what arrived) ──
-- p_status: 'given' | 'not_given' | null (undo). p_bulk: write a History line (single marks don't).
create function public.asset_mark_students(p_id uuid, p_ids uuid[], p_status text, p_remarks text default null, p_bulk boolean default false)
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
  if d.status = 'open' then
    raise exception 'Confirm what arrived first. Then you can mark students.' using errcode = 'PB041';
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

-- ── Function rights ─────────────────────────────────────────────────────────
revoke all on function public.asset_clean_students(jsonb), public.asset_clean_file(text), public.asset_students_label(int, text),
  public.asset_set_students(uuid, text, jsonb), public.asset_replace_student_list(uuid, text, jsonb),
  public.asset_remove_student_list(uuid), public.asset_mark_students(uuid, uuid[], text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.asset_replace_student_list(uuid, text, jsonb), public.asset_remove_student_list(uuid),
  public.asset_mark_students(uuid, uuid[], text, text, boolean) to authenticated;
-- asset_create / asset_update keep their 0074 rights (create or replace keeps grants).
