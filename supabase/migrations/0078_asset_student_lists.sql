-- 0078 asset_student_lists — Assets students come from SAVED STUDENT LISTS instead of a CSV per dispatch, and are
-- tracked PER PRODUCT; "Cancel dispatch" is replaced by "Delete dispatch".
--
--   • student_lists (name unique ignoring case, ≤ 100; file name; uploaded by / at) + student_list_rows (one row per
--     student per product: NIAT ID, name, batch, university, product; unique per list by NIAT ID + product, any case).
--     Read: full + read-only admins. Written only by student_list_create / student_list_delete (full admins). Lists
--     can't be edited. Deleting a list deletes its rows; dispatches keep their copied students and marks
--     (student_list_id → null, student_list_name stays).
--   • asset_dispatches: student_list_id (→ student_lists, ON DELETE SET NULL), student_list_name (copied when picked);
--     student_list_by / _at / no_students stay from 0076. student_list_file (0076) is no longer used — kept only so
--     the code that is live until the deploy keeps loading; nothing writes it.
--   • asset_items: student_product (the list product this line is matched to; null = no students for this line) and
--     student_only_new (only students not already on an earlier dispatch).
--   • asset_students (0076, empty on 2026-12-21) rebuilt per product: dispatch_id + item_id (cascade), NIAT ID, name,
--     batch, status / remarks / marked by + at. Unique per item by NIAT ID (any case). Copied in the database from
--     student_list_rows (the dispatch's university + the line's product) inside asset_create / asset_update — never
--     sent from the browser. Edit (only while open) rebuilds them; no marks can exist while open.
--   • asset_mark_students(dispatch, item, ids[], status, remarks, bulk) — a ticked receiver (not a full admin), only
--     once the SE team has approved (0077's rule). History line on bulk: "Marked 12 students as Given (Winner trophies)."
--   • asset_delete(dispatch) — full admins, only while open. Queues a "withdrawn" Teams card to the receivers (same
--     Teams on / off and quiet-hours rules; Teams off → no card), then deletes the dispatch with its items, receivers,
--     students, history, reminder log and other cards. Returns the photo paths so the app removes the files.
--     asset_cards.dispatch_id becomes nullable with ON DELETE SET NULL, and a withdrawn card carries a snapshot
--     (code, university, items, courier, receivers) so it can still be sent after the dispatch is gone.
--   • Removed (0076 per-dispatch CSV): asset_replace_student_list, asset_remove_student_list, asset_set_students,
--     asset_clean_students, asset_clean_file, asset_students_label.
--   • Student details never go to Teams or History: History holds list names, product names and counts only.
-- Apply BEFORE deploying the code.
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0078.sql

-- ── Drop the 0076 per-dispatch CSV pieces ───────────────────────────────────
drop function public.asset_replace_student_list(uuid, text, jsonb);
drop function public.asset_remove_student_list(uuid);
drop function public.asset_set_students(uuid, text, jsonb);
drop function public.asset_clean_students(jsonb);
drop function public.asset_clean_file(text);
drop function public.asset_students_label(int, text);
drop function public.asset_mark_students(uuid, uuid[], text, text, boolean);
drop view public.asset_student_counts;
drop table public.asset_students;

-- ── Saved student lists ─────────────────────────────────────────────────────
create table public.student_lists (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> '' and name = btrim(name) and char_length(name) <= 100),
  file_name   text check (char_length(file_name) <= 255),
  uploaded_by uuid,
  uploaded_at timestamptz not null default now()
);
create unique index student_lists_name_key on public.student_lists (lower(name));

create table public.student_list_rows (
  list_id       uuid not null references public.student_lists(id) on delete cascade,
  position      int  not null,
  niat_id       text not null check (btrim(niat_id) <> '' and char_length(niat_id) <= 100),
  name          text not null check (btrim(name) <> '' and char_length(name) <= 200),
  batch         text check (char_length(batch) <= 100),
  university_id uuid not null references public.universities(id) on delete cascade,
  product       text not null check (btrim(product) <> '' and char_length(product) <= 200),
  primary key (list_id, position)
);
create unique index student_list_rows_key on public.student_list_rows (list_id, upper(niat_id), lower(product));
create index student_list_rows_pick_idx on public.student_list_rows (list_id, university_id, lower(product));

alter table public.student_lists enable row level security;
alter table public.student_list_rows enable row level security;
create policy student_lists_read on public.student_lists for select to authenticated
  using ((select public.has_admin_read()));
create policy student_list_rows_read on public.student_list_rows for select to authenticated
  using ((select public.has_admin_read()));
create policy student_list_rows_hide_concealed on public.student_list_rows as restrictive for select to authenticated
  using (not (university_id in (select public.concealed_university_ids())));
revoke all on public.student_lists, public.student_list_rows from anon;
revoke insert, update, delete, truncate on public.student_lists, public.student_list_rows from authenticated;

-- Rows per list × university × product (lists table, list picker). Row rules of student_list_rows apply.
create view public.student_list_product_counts with (security_invoker = on) as
  select r.list_id, r.university_id, r.product, count(*)::int as students
    from public.student_list_rows r
   group by r.list_id, r.university_id, r.product;
revoke all on public.student_list_product_counts from anon;
grant select on public.student_list_product_counts to authenticated;

-- ── Dispatch / item columns ─────────────────────────────────────────────────
alter table public.asset_dispatches
  add column student_list_id   uuid references public.student_lists(id) on delete set null,
  add column student_list_name text check (char_length(student_list_name) <= 100);
create index asset_dispatches_student_list_idx on public.asset_dispatches (student_list_id) where student_list_id is not null;

alter table public.asset_items
  add column student_product  text check (btrim(student_product) <> '' and char_length(student_product) <= 200),
  add column student_only_new boolean not null default false;

-- ── Students on a dispatch, per product line ────────────────────────────────
create table public.asset_students (
  id          uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  item_id     uuid not null references public.asset_items(id) on delete cascade,
  position    int  not null,
  niat_id     text not null check (btrim(niat_id) <> '' and char_length(niat_id) <= 100),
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
create unique index asset_students_item_niat_key on public.asset_students (item_id, upper(niat_id));
create index asset_students_dispatch_idx on public.asset_students (dispatch_id, item_id, position);
create index asset_students_niat_idx on public.asset_students (upper(niat_id));

alter table public.asset_students enable row level security;
create policy asset_students_read on public.asset_students for select to authenticated
  using (exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
revoke all on public.asset_students from anon;
revoke insert, update, delete, truncate on public.asset_students from authenticated;

-- Counts per dispatch (same name and columns as 0076) and per product line. Row rules of asset_students apply.
create view public.asset_student_counts with (security_invoker = on) as
  select s.dispatch_id,
         count(*)::int                                        as total,
         count(*) filter (where s.status = 'given')::int      as given,
         count(*) filter (where s.status = 'not_given')::int  as not_given
    from public.asset_students s
   group by s.dispatch_id;
create view public.asset_student_item_counts with (security_invoker = on) as
  select s.dispatch_id, s.item_id,
         count(*)::int                                        as total,
         count(*) filter (where s.status = 'given')::int      as given,
         count(*) filter (where s.status = 'not_given')::int  as not_given
    from public.asset_students s
   group by s.dispatch_id, s.item_id;
revoke all on public.asset_student_counts, public.asset_student_item_counts from anon;
grant select on public.asset_student_counts, public.asset_student_item_counts to authenticated;

-- ── Teams cards that outlive their dispatch (withdrawn) ─────────────────────
alter table public.asset_cards drop constraint asset_cards_dispatch_id_fkey;
alter table public.asset_cards alter column dispatch_id drop not null;
alter table public.asset_cards
  add constraint asset_cards_dispatch_id_fkey foreign key (dispatch_id) references public.asset_dispatches(id) on delete set null;
alter table public.asset_cards add column snapshot jsonb;
alter table public.asset_cards drop constraint asset_cards_kind_check;
alter table public.asset_cards add constraint asset_cards_kind_check
  check (kind in ('created', 'added', 'reminder', 'escalation', 'manual', 'sent_back', 'cancelled', 'withdrawn'));
alter table public.asset_cards add constraint asset_cards_withdrawn_snapshot_check
  check ((kind = 'withdrawn') = (snapshot is not null));

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- University text as written in a CSV → its id: name first, then the short code; ignoring case and extra spaces;
-- concealed universities never match.
create function public.student_list_university(p text) returns uuid
language sql stable security definer set search_path to 'public' as $$
  with k as (select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')) v)
  select coalesce(
    (select u.id from universities u, k where not u.concealed and lower(regexp_replace(btrim(u.name), '\s+', ' ', 'g')) = k.v limit 1),
    (select u.id from universities u, k where not u.concealed and lower(btrim(u.code)) = k.v limit 1))
$$;

-- "Winner trophies 10, GRIT T-shirt 30": copied students per product line of a dispatch (null = none).
create function public.asset_students_summary(p_dispatch uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select string_agg(i.name || ' ' || x.n, ', ' order by i.position)
    from asset_items i
    join (select item_id, count(*) n from asset_students where dispatch_id = p_dispatch group by item_id) x on x.item_id = i.id
   where i.dispatch_id = p_dispatch
$$;

-- "Already on an earlier dispatch" = the same student (NIAT ID, any case) is on another dispatch (not this one, not
-- cancelled) to the same university, from the same list, for the same product. Written inline as NOT EXISTS in each
-- query below (not as a per-row function), so Postgres can do one hash anti-join: 20,000 rows in well under a second.

-- Checks a payload's student matches BEFORE anything is written (so a refused Send never uses up a dispatch code).
-- p_items = the cleaned items (asset_clean_payload). Returns the items with each product in the list's spelling.
create function public.asset_check_students(p_dispatch uuid, p_university uuid, p_list uuid, p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_uni_name text;
  it jsonb;
  v_out jsonb := '[]'::jsonb;
  v_prod text;
  v_canon text;
  v_seen text[] := '{}';
  v_matched int := 0;
begin
  select name into v_uni_name from universities where id = p_university;
  if p_list is null or not exists (select 1 from student_lists l where l.id = p_list) then
    raise exception 'Pick a student list, or tick "No students for this dispatch".' using errcode = 'PB040';
  end if;
  if not exists (select 1 from student_list_rows r where r.list_id = p_list and r.university_id = p_university) then
    raise exception 'That student list has no % students. Pick another list, or tick "No students for this dispatch".', v_uni_name using errcode = 'PB040';
  end if;
  for it in select x from jsonb_array_elements(p_items) x loop
    if not coalesce((it->>'student_set')::boolean, false) then
      raise exception 'Choose students for %: a product from the list, or "No students for this product".', it->>'name' using errcode = 'PB040';
    end if;
    v_prod := it->>'student_product';
    if v_prod is null then
      v_out := v_out || jsonb_build_array(it);   -- "No students for this product"
      continue;
    end if;
    select min(r.product) into v_canon
      from student_list_rows r
     where r.list_id = p_list and r.university_id = p_university and lower(r.product) = lower(v_prod);
    if v_canon is null then
      raise exception '"%" isn''t a % product in this list any more. Reload the page and choose again.', v_prod, v_uni_name using errcode = 'PB040';
    end if;
    if lower(v_canon) = any (v_seen) then
      raise exception 'Two product lines are matched to "%". Match each list product once.', v_canon using errcode = 'PB040';
    end if;
    v_seen := v_seen || lower(v_canon);
    if coalesce((it->>'only_new')::boolean, true) and not exists (
         select 1 from student_list_rows r
          where r.list_id = p_list and r.university_id = p_university and lower(r.product) = lower(v_canon)
            and not exists (
              select 1 from asset_students s
                join asset_items ii on ii.id = s.item_id
                join asset_dispatches dd on dd.id = s.dispatch_id
               where dd.id is distinct from p_dispatch and dd.university_id = p_university and dd.student_list_id = p_list
                 and dd.status <> 'cancelled' and lower(ii.student_product) = lower(v_canon)
                 and upper(s.niat_id) = upper(r.niat_id))) then
      raise exception 'All % students for "%" are already on an earlier dispatch. Choose "all students", or "No students for this product".', v_uni_name, v_canon using errcode = 'PB040';
    end if;
    v_matched := v_matched + 1;
    v_out := v_out || jsonb_build_array(it || jsonb_build_object('student_product', v_canon));
  end loop;
  if v_matched = 0 then
    raise exception 'No product is matched to the list. Match one, or tick "No students for this dispatch".' using errcode = 'PB040';
  end if;
  return v_out;
end $$;

-- Copies the students from the list onto a dispatch (caller: asset_create / asset_update, after the items are
-- inserted and asset_check_students passed; the dispatch's previous students are already gone). p_items = the
-- checked items in position order. Returns {summary, total}.
create function public.asset_copy_students(p_dispatch uuid, p_list uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_uni uuid;
  it jsonb;
  v_pos int := 0;
  v_item_id uuid;
  v_only boolean;
  n int;
  v_total int := 0;
begin
  select university_id into v_uni from asset_dispatches where id = p_dispatch;
  for it in select x from jsonb_array_elements(p_items) x loop
    v_pos := v_pos + 1;
    continue when it->>'student_product' is null;
    v_only := coalesce((it->>'only_new')::boolean, true);
    update asset_items set student_product = it->>'student_product', student_only_new = v_only
     where dispatch_id = p_dispatch and position = v_pos
    returning id into v_item_id;
    -- Two plain statements on purpose: a NOT EXISTS inside an OR ("not v_only or not exists …") can't become a
    -- hash anti-join and runs once per row (50 s for 10,000 rows against 10,000 earlier students).
    if v_only then
      insert into asset_students (dispatch_id, item_id, position, niat_id, name, batch)
      select p_dispatch, v_item_id, r.position, r.niat_id, r.name, r.batch
        from student_list_rows r
       where r.list_id = p_list and r.university_id = v_uni and lower(r.product) = lower(it->>'student_product')
         and not exists (
               select 1 from asset_students s
                 join asset_items ii on ii.id = s.item_id
                 join asset_dispatches dd on dd.id = s.dispatch_id
                where dd.id <> p_dispatch and dd.university_id = v_uni and dd.student_list_id = p_list
                  and dd.status <> 'cancelled' and lower(ii.student_product) = lower(r.product)
                  and upper(s.niat_id) = upper(r.niat_id));
    else
      insert into asset_students (dispatch_id, item_id, position, niat_id, name, batch)
      select p_dispatch, v_item_id, r.position, r.niat_id, r.name, r.batch
        from student_list_rows r
       where r.list_id = p_list and r.university_id = v_uni and lower(r.product) = lower(it->>'student_product');
    end if;
    get diagnostics n = row_count;
    v_total := v_total + n;
  end loop;
  return jsonb_build_object('summary', asset_students_summary(p_dispatch), 'total', v_total);
end $$;

-- ── Validate a create / edit payload (0074 + each item's student match) ─────
-- Items also carry: student_set (the student_product key was sent: a product, or null = "No students for this
-- product"), student_product, only_new (default true).
create or replace function public.asset_clean_payload(p jsonb, p_university uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  it jsonb;
  items jsonb := '[]'::jsonb;
  v_name text;
  v_cat text;
  v_qty int;
  v_cond text;
  r uuid;
begin
  if p_university is null or not exists (select 1 from universities u where u.id = p_university and not u.concealed) then
    raise exception 'Choose the university.' using errcode = 'PB040';
  end if;
  if coalesce(jsonb_array_length(p->'receivers'), 0) = 0 then
    raise exception 'Tick at least one person to receive it.' using errcode = 'PB040';
  end if;
  for r in select (x)::uuid from jsonb_array_elements_text(p->'receivers') x loop
    if not exists (select 1 from university_boas ub join boas b on b.id = ub.boa_id
                    where ub.university_id = p_university and ub.boa_id = r and b.active) then
      raise exception 'Someone ticked to receive it is no longer active staff of this university. Reload the page and tick again.' using errcode = 'PB040';
    end if;
  end loop;
  if nullif(btrim(p->>'courier'), '') is null then
    raise exception 'Add the courier.' using errcode = 'PB040';
  end if;
  if nullif(p->>'expected_delivery', '') is null then
    raise exception 'Add the expected delivery date.' using errcode = 'PB040';
  end if;
  if nullif(p->>'dispatch_date', '') is null then
    raise exception 'Add the dispatch date.' using errcode = 'PB040';
  end if;
  for it in select x from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) x loop
    v_name := nullif(btrim(it->>'name'), '');
    v_cat := nullif(btrim(it->>'category'), '');
    if v_name is null then
      if v_cat is null and nullif(btrim(it->>'asset_tag'), '') is null and nullif(btrim(it->>'serial'), '') is null
         and nullif(btrim(it->>'remarks'), '') is null then
        continue;   -- blank line: ignored
      end if;
      raise exception 'Add a product name for every product line.' using errcode = 'PB040';
    end if;
    if v_cat is null then
      raise exception 'Add a category for %.', v_name using errcode = 'PB040';
    end if;
    begin
      v_qty := (it->>'qty')::int;
    exception when others then
      v_qty := null;
    end;
    if v_qty is null or v_qty < 1 then
      raise exception 'Quantity for % must be 1 or more.', v_name using errcode = 'PB040';
    end if;
    v_cond := coalesce(nullif(it->>'condition', ''), 'New');
    if v_cond not in ('New', 'Good', 'Used') then
      raise exception 'Condition for % must be New, Good or Used.', v_name using errcode = 'PB040';
    end if;
    items := items || jsonb_build_array(jsonb_build_object(
      'name', v_name, 'category', v_cat,
      'asset_tag', nullif(btrim(it->>'asset_tag'), ''), 'serial', nullif(btrim(it->>'serial'), ''),
      'qty', v_qty, 'condition', v_cond, 'remarks', nullif(btrim(it->>'remarks'), ''),
      'student_set', it ? 'student_product',
      'student_product', case when jsonb_typeof(it->'student_product') = 'string' then nullif(btrim(it->>'student_product'), '') end,
      'only_new', case when jsonb_typeof(it->'only_new') = 'boolean' then (it->'only_new')::boolean else true end));
  end loop;
  if jsonb_array_length(items) = 0 then
    raise exception 'Add at least one product.' using errcode = 'PB040';
  end if;
  return items;
end $$;

-- student_list_id from a payload ('' / missing / not a uuid → null).
create function public.asset_payload_list(p jsonb) returns uuid
language plpgsql immutable set search_path to 'public' as $$
begin
  return nullif(p->>'student_list_id', '')::uuid;
exception when others then
  return null;
end $$;

-- ── Create ──────────────────────────────────────────────────────────────────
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
  v_none boolean := coalesce(p->>'no_students', '') = 'true';
  v_list uuid := asset_payload_list(p);
  v_list_name text;
  v_copy jsonb;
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
  if not v_none and v_list is null then
    raise exception 'Pick a student list, or tick "No students for this dispatch".' using errcode = 'PB040';
  end if;
  if v_none then
    v_list := null;
  else
    select name into v_list_name from student_lists where id = v_list;
    if v_list_name is null then
      raise exception 'That student list was deleted. Pick another list.' using errcode = 'PB040';
    end if;
    v_items := asset_check_students(null, v_uni, v_list, v_items);
  end if;
  v_exp := (p->>'expected_delivery')::date;
  select array_agg(distinct (x)::uuid) into v_recv from jsonb_array_elements_text(p->'receivers') x;
  v_code := asset_code(nextval('asset_dispatch_code_seq'));

  insert into asset_dispatches (code, created_by, university_id, event_name, origin, dispatch_date, courier, tracking_id,
                                tracking_url, expected_delivery, note, packed_photos, receipt_photos, clock_start, no_students,
                                student_list_id, student_list_name, student_list_by, student_list_at)
  values (v_code, auth.uid(), v_uni, nullif(btrim(p->>'event_name'), ''),
          coalesce(nullif(btrim(p->>'origin'), ''), 'Hyderabad'), (p->>'dispatch_date')::date, btrim(p->>'courier'),
          nullif(btrim(p->>'tracking_id'), ''), asset_clean_url(p->>'tracking_url'), v_exp, nullif(btrim(p->>'note'), ''),
          asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'packed_photos', '[]'::jsonb))), 'assets/se/', 'Packed box photo'),
          asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'receipt_photos', '[]'::jsonb))), 'assets/se/', 'Courier receipt photo'),
          v_exp, v_none, v_list, v_list_name,
          case when v_list is not null then auth.uid() end, case when v_list is not null then now() end)
  returning id into v_id;

  insert into asset_dispatch_receivers (dispatch_id, boa_id) select v_id, unnest(v_recv);
  insert into asset_items (dispatch_id, position, name, category, asset_tag, serial, qty, condition, remarks)
  select v_id, o.n, x->>'name', x->>'category', x->>'asset_tag', x->>'serial', (x->>'qty')::int, x->>'condition', x->>'remarks'
    from jsonb_array_elements(v_items) with ordinality o(x, n);
  if v_list is not null then
    v_copy := asset_copy_students(v_id, v_list, v_items);
  end if;

  perform asset_log(v_id, 'Dispatched ' || v_code || ' to ' || (select name from universities where id = v_uni)
    || ': ' || asset_items_summary(v_id) || ' via ' || btrim(p->>'courier') || '. Receivers: ' || asset_names(v_recv) || '.');
  if v_copy is not null then
    perform asset_log(v_id, 'Student list picked: ' || v_list_name || ' (' || (v_copy->>'summary') || ').');
  end if;
  v_card := asset_queue_card(v_id, 'created', v_recv);
  return jsonb_build_object('id', v_id, 'code', v_code, 'names', asset_names(v_recv),
                            'students', coalesce((v_copy->>'total')::int, 0)) || v_card;
end $$;

-- ── Edit (only while open) ──────────────────────────────────────────────────
-- The students are rebuilt from the list every time (no marks can exist while open).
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
  v_none boolean := coalesce(p->>'no_students', '') = 'true';
  v_list uuid := asset_payload_list(p);
  v_list_name text;
  v_old_summary text;
  v_copy jsonb;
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
    raise exception 'The university can''t be changed. Delete this dispatch and create a new one.' using errcode = 'PB040';
  end if;
  v_items := asset_clean_payload(p, d.university_id);
  if not v_none and v_list is null then
    raise exception 'Pick a student list, or tick "No students for this dispatch".' using errcode = 'PB040';
  end if;
  if v_none then
    v_list := null;
  else
    select name into v_list_name from student_lists where id = v_list;
    if v_list_name is null then
      raise exception 'That student list was deleted. Pick another list.' using errcode = 'PB040';
    end if;
    v_items := asset_check_students(p_id, d.university_id, v_list, v_items);
  end if;
  v_old_summary := asset_students_summary(p_id);
  v_exp := (p->>'expected_delivery')::date;
  select array_agg(distinct (x)::uuid) into v_recv from jsonb_array_elements_text(p->'receivers') x;
  select coalesce(array_agg(boa_id), '{}') into v_old_recv from asset_dispatch_receivers where dispatch_id = p_id;
  v_added := array(select unnest(v_recv) except select unnest(v_old_recv));
  v_removed := array(select unnest(v_old_recv) except select unnest(v_recv));
  v_packed := asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'packed_photos', '[]'::jsonb))), 'assets/se/', 'Packed box photo');
  v_receipt := asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'receipt_photos', '[]'::jsonb))), 'assets/se/', 'Courier receipt photo');

  select coalesce(string_agg(concat_ws('|', name, category, asset_tag, serial, qty, condition, remarks), '¦' order by position), '')
    into v_old_items from asset_items where dispatch_id = p_id;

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
         no_students = v_none,
         student_list_id = v_list,
         student_list_name = case when v_list is null then null else v_list_name end,
         student_list_by = case when v_list is null then null
                                when v_list is not distinct from d.student_list_id then coalesce(d.student_list_by, auth.uid())
                                else auth.uid() end,
         student_list_at = case when v_list is null then null
                                when v_list is not distinct from d.student_list_id then coalesce(d.student_list_at, now())
                                else now() end,
         updated_at = now()
   where id = p_id
  returning * into v_new;

  delete from asset_items where dispatch_id = p_id;     -- its students go with it (cascade)
  insert into asset_items (dispatch_id, position, name, category, asset_tag, serial, qty, condition, remarks)
  select p_id, o.n, x->>'name', x->>'category', x->>'asset_tag', x->>'serial', (x->>'qty')::int, x->>'condition', x->>'remarks'
    from jsonb_array_elements(v_items) with ordinality o(x, n);
  if v_list is not null then
    v_copy := asset_copy_students(p_id, v_list, v_items);
  end if;
  delete from asset_dispatch_receivers where dispatch_id = p_id and boa_id = any (v_removed);
  insert into asset_dispatch_receivers (dispatch_id, boa_id) select p_id, unnest(v_added);

  if v_copy is not null and (d.student_list_id is null and v_old_summary is null) then
    v_list_text := 'Student list picked: ' || v_list_name || ' (' || (v_copy->>'summary') || ').';
  elsif v_copy is not null and (v_list is distinct from d.student_list_id or v_old_summary is distinct from v_copy->>'summary') then
    v_list_text := 'Student list changed to ' || v_list_name || ' (' || (v_copy->>'summary') || ').';
  elsif v_copy is null and (d.student_list_id is not null or v_old_summary is not null) then
    v_list_text := 'Student list removed.';
  end if;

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

-- ── Saved lists: create (full admins) ───────────────────────────────────────
-- p_rows: [[niat_id, name, batch, university (as written), product], …]. Cleaned like the browser does: trimmed;
-- rows missing a name / NIAT ID / university / product skipped; duplicates (NIAT ID + product, any case) keep the
-- first; a product's spelling = its first spelling; at most 20,000 rows. Every university must match PingBoard.
create function public.student_list_create(p_name text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_file text := left(nullif(btrim(coalesce(p_file, '')), ''), 255);
  v_id uuid;
  v_bad text;
  n int;
begin
  if not is_admin() then
    raise exception 'Only full admins can upload student lists.' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'Give the list a name.' using errcode = 'PB040';
  end if;
  if char_length(v_name) > 100 then
    raise exception 'A list name can be at most 100 characters.' using errcode = 'PB040';
  end if;
  if exists (select 1 from student_lists l where lower(l.name) = lower(v_name)) then
    raise exception 'A list called "%" already exists. Use a new name, e.g. "% v2".', v_name, v_name using errcode = 'PB040';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'The list isn''t valid. Choose the CSV again.' using errcode = 'PB040';
  end if;
  if jsonb_array_length(p_rows) > 40000 then
    raise exception 'That''s more than 20,000 rows.' using errcode = 'PB040';
  end if;

  create temp table _sl on commit drop as
  select o.n::int pos,
         nullif(btrim(e->>0), '') niat_id,
         nullif(regexp_replace(btrim(coalesce(e->>1, '')), '\s+', ' ', 'g'), '') nm,
         nullif(btrim(e->>2), '') batch,
         nullif(btrim(e->>3), '') uni_text,
         nullif(regexp_replace(btrim(coalesce(e->>4, '')), '\s+', ' ', 'g'), '') product
    from jsonb_array_elements(p_rows) with ordinality o(e, n)
   where jsonb_typeof(e) = 'array';
  delete from _sl where niat_id is null or nm is null or uni_text is null or product is null;
  delete from _sl a using _sl b
   where upper(a.niat_id) = upper(b.niat_id) and lower(a.product) = lower(b.product) and b.pos < a.pos;
  select count(*) into n from _sl;
  if n = 0 then
    raise exception 'No valid rows found.' using errcode = 'PB040';
  end if;
  if n > 20000 then
    raise exception 'That''s more than 20,000 rows.' using errcode = 'PB040';
  end if;
  if exists (select 1 from _sl where char_length(niat_id) > 100 or char_length(nm) > 200
                                  or char_length(batch) > 100 or char_length(product) > 200) then
    raise exception 'A NIAT ID, name, batch or product in the CSV is too long (ID 100, name 200, batch 100, product 200 characters).' using errcode = 'PB040';
  end if;
  -- each spelling matched once
  create temp table _slu on commit drop as
  select t.uni_text, student_list_university(t.uni_text) uni, t.c
    from (select uni_text, count(*)::int c from _sl group by uni_text) t;
  select string_agg('"' || uni_text || '" (' || c || ' row' || case when c = 1 then '' else 's' end || ')', ', ' order by uni_text)
    into v_bad from _slu where uni is null;
  if v_bad is not null then
    raise exception 'Fix the CSV first. These universities don''t match PingBoard: %', v_bad using errcode = 'PB040';
  end if;

  insert into student_lists (name, file_name, uploaded_by) values (v_name, v_file, auth.uid()) returning id into v_id;
  insert into student_list_rows (list_id, position, niat_id, name, batch, university_id, product)
  select v_id, row_number() over (order by s.pos), s.niat_id, s.nm, s.batch, m.uni,
         first_value(s.product) over (partition by lower(s.product) order by s.pos)
    from _sl s join _slu m on m.uni_text = s.uni_text;
  drop table _slu;
  drop table _sl;
  return jsonb_build_object('id', v_id, 'name', v_name, 'rows', n);
end $$;

-- ── Saved lists: delete (full admins) ───────────────────────────────────────
create function public.student_list_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_name text;
  v_used int;
begin
  if not is_admin() then
    raise exception 'Only full admins can delete student lists.' using errcode = '42501';
  end if;
  select name into v_name from student_lists where id = p_id for update;
  if not found then
    raise exception 'That list was already deleted. Reload the page.' using errcode = 'P0002';
  end if;
  select count(*) into v_used from asset_dispatches where student_list_id = p_id;
  delete from student_lists where id = p_id;   -- rows cascade; dispatches keep their students (list id → null)
  return jsonb_build_object('name', v_name, 'used_by', v_used);
end $$;

-- ── The form's product choices for a list + university ─────────────────────
-- Per product: students in the list for that university, how many are already on another dispatch (not this one,
-- not cancelled) to the same university from the same list for the same product, and those dispatches' codes.
create function public.student_list_matches(p_list uuid, p_university uuid, p_dispatch uuid default null) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  with prev as (   -- students already on another dispatch of this list + university (set-based: one pass)
    select distinct lower(ii.student_product) p, upper(s.niat_id) n, dd.code
      from asset_students s
      join asset_items ii on ii.id = s.item_id
      join asset_dispatches dd on dd.id = s.dispatch_id
     where dd.student_list_id = p_list and dd.university_id = p_university and dd.status <> 'cancelled'
       and dd.id is distinct from p_dispatch
  ), prev_keys as (
    select distinct p, n from prev
  ), prev_codes as (
    select p, jsonb_agg(distinct code order by code) codes from prev group by p
  ), x as (
    select r.product, count(*)::int students, min(r.position) first_pos, count(k.n)::int earlier
      from student_list_rows r
      left join prev_keys k on k.p = lower(r.product) and k.n = upper(r.niat_id)
     where r.list_id = p_list and r.university_id = p_university
       and p_university not in (select concealed_university_ids())
     group by r.product
  )
  select case when not (select has_admin_read()) then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('product', x.product, 'students', x.students, 'earlier', x.earlier,
                                        'codes', coalesce(pc.codes, '[]'::jsonb)) order by x.first_pos)
      from x left join prev_codes pc on pc.p = lower(x.product)), '[]'::jsonb) end
$$;

-- ── Mark students (a ticked receiver, only once the SE team has approved — 0077) ──
-- p_item: the product line. p_status: 'given' | 'not_given' | null (undo). p_bulk: write a History line.
create function public.asset_mark_students(p_id uuid, p_item uuid, p_ids uuid[], p_status text, p_remarks text default null, p_bulk boolean default false)
returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_boa uuid := current_boa_id();
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_ids, '{}')) x where x is not null);
  v_item text;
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
  select name into v_item from asset_items where id = p_item and dispatch_id = p_id;
  if v_item is null then
    raise exception 'That product isn''t on this dispatch any more. Reload the page.' using errcode = 'PB040';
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
  if (select count(*) from asset_students s where s.dispatch_id = p_id and s.item_id = p_item and s.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Some students aren''t on this product''s list any more. Reload the page.' using errcode = 'PB040';
  end if;

  update asset_students s
     set status = p_status,
         remarks = case when p_status = 'not_given' then v_remarks end,
         marked_by = case when p_status is null then null else auth.uid() end,
         marked_at = case when p_status is null then null else now() end
   where s.dispatch_id = p_id and s.item_id = p_item and s.id = any (v_ids);
  get diagnostics n = row_count;
  if p_bulk then
    perform asset_log(p_id, case when p_status is null then 'Cleared the mark on ' else 'Marked ' end
      || n || ' student' || case when n = 1 then '' else 's' end
      || case p_status when 'given' then ' as Given' when 'not_given' then ' as Not given' else '' end
      || ' (' || v_item || ').');
  end if;
  return jsonb_build_object('count', n);
end $$;

-- ── Delete a dispatch (full admins, only while open) ────────────────────────
-- Queues a "withdrawn" card to the receivers first (Teams on for the university; otherwise none), then deletes
-- everything. Returns {code, card, card_id, names, photos[]}; the app removes the photo files.
create function public.asset_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  u universities%rowtype;
  v_recv uuid[];
  v_card_id bigint;
  v_card text;
  v_photos text[];
begin
  if not is_admin() then
    raise exception 'Only full admins can delete dispatches.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status <> 'open' then
    raise exception 'Only a dispatch the university hasn''t confirmed yet can be deleted.' using errcode = 'PB041';
  end if;
  select * into u from universities where id = d.university_id;
  select coalesce(array_agg(boa_id), '{}') into v_recv from asset_dispatch_receivers where dispatch_id = p_id;
  v_photos := d.packed_photos || d.receipt_photos
              || coalesce((select array_agg(x) from asset_item_acks a, unnest(a.photos) x where a.dispatch_id = p_id), '{}');

  if cardinality(v_recv) = 0 then
    v_card := 'no_recipients';
  elsif asset_teams_on(d.university_id) then
    insert into asset_cards (dispatch_id, kind, boa_ids, created_by, snapshot)
    values (p_id, 'withdrawn', v_recv, auth.uid(), jsonb_build_object(
      'code', d.code, 'university_id', u.id, 'university', u.name, 'university_code', u.code,
      'items', asset_items_summary(p_id), 'courier', d.courier, 'tracking_id', d.tracking_id,
      'expected_delivery', d.expected_delivery, 'event_name', d.event_name, 'receivers', asset_names(v_recv)))
    returning id into v_card_id;
    v_card := 'queued';
  else
    v_card := 'teams_off';
  end if;

  delete from asset_cards where dispatch_id = p_id and id is distinct from v_card_id;
  delete from asset_dispatches where id = p_id;   -- items, receivers, students, acks, history, reminder log cascade
  return jsonb_build_object('code', d.code, 'card', v_card, 'card_id', v_card_id, 'names', asset_names(v_recv),
                            'photos', to_jsonb(v_photos));
end $$;

-- ── Teams sender claim (0074, unchanged — re-created so it returns the new card columns) ──
create or replace function public.claim_asset_cards(p_limit int default 20, p_max_age_hours int default 24, p_ids bigint[] default null)
returns setof public.asset_cards
language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from app_settings where id = 1 and teams_enabled) then
    return;
  end if;
  update asset_cards set status = 'queued', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '5 minutes';
  update asset_cards
     set status = 'skipped', error = 'Expired — not sent within ' || p_max_age_hours || ' h of being queued', claimed_at = null
   where status = 'queued' and created_at < now() - make_interval(hours => p_max_age_hours);
  return query
  update asset_cards c
     set status = 'sending', attempts = c.attempts + 1, claimed_at = now()
    from (select q.id from asset_cards q
           where q.status = 'queued' and (p_ids is null or q.id = any (p_ids))
           order by q.created_at
           limit p_limit
           for update skip locked) due
   where c.id = due.id
  returning c.*;
end $$;

-- ── Function rights ─────────────────────────────────────────────────────────
revoke all on function public.student_list_university(text), public.asset_students_summary(uuid),
  public.asset_check_students(uuid, uuid, uuid, jsonb),
  public.asset_copy_students(uuid, uuid, jsonb), public.asset_payload_list(jsonb),
  public.student_list_create(text, text, jsonb), public.student_list_delete(uuid),
  public.student_list_matches(uuid, uuid, uuid),
  public.asset_mark_students(uuid, uuid, uuid[], text, text, boolean), public.asset_delete(uuid)
  from public, anon, authenticated;
grant execute on function public.student_list_create(text, text, jsonb), public.student_list_delete(uuid),
  public.student_list_matches(uuid, uuid, uuid),
  public.asset_mark_students(uuid, uuid, uuid[], text, text, boolean), public.asset_delete(uuid) to authenticated;
-- asset_create / asset_update / asset_clean_payload / claim_asset_cards keep their rights (create or replace keeps grants).
