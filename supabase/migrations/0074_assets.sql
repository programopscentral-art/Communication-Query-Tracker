-- 0074 assets — the Assets tab: materials the Student Engagement team sends to universities (cameras, trophies,
-- banners, parcels); the ticked university staff confirm what arrived (per-item photos); any full admin approves
-- or sends it back. Same shape as event report approval (0072).
--
--   open ──Submit (receiver)──▶ submitted ("Awaiting approval") ──Approve──▶ approved
--     │                             ▲                            └─Send back (remarks)──▶ sentback
--     │                             └──────────────Resubmit (receiver)───────────────────────┘
--     └─Cancel (reason, only while open)──▶ cancelled
--
--   • Writes ONLY through the functions below (one transaction each): asset_create, asset_update, asset_submit,
--     asset_review, asset_cancel, asset_remind_now. No table has an insert / update / delete rule for any login.
--   • Create / edit / cancel / approve / send back / remind: full admins (is_admin()). Edit and cancel only while
--     open; approve / send back only while submitted. Submit: a ticked receiver (their staff record, linked to the
--     university and active) while open or sentback. No delete.
--   • Read: full + read-only admins everything; staff only dispatches they are a ticked receiver of, not cancelled.
--     Concealed universities (0060) hide their dispatches from everyone.
--   • clock_start = the day reminders count from: expected delivery on create; reset to the new expected delivery
--     when an edit changes it; the send-back day (IST) on send back. The shown status (Not submitted / Due /
--     Overdue) is computed by the app from it.
--   • Teams cards go through the queue asset_cards (one row per card); the every-minute Teams job sends them
--     (quiet hours: held until 08:00; expire 24 h after queuing). Teams off for the university → the row is stored
--     as skipped with the reason and the function says so.
--   • Daily 10:00 IST (same job as event reports): queue_asset_reminders() — 1 day after clock_start a reminder to
--     the receivers, 2 days after an escalation to the receivers + the university's PM and COS. De-duplicated by
--     asset_reminder_log (dispatch, clock_start, step), so each step fires once per round and again after a send
--     back or an expected-date change.
--   • Photos: private bucket post-proofs, folder assets/ — SE photos assets/se/<random>.jpg (full admins), staff
--     photos assets/<dispatch id>/<random>.jpg (receivers of an open / sent-back dispatch). Functions accept only
--     paths in the right folder that exist.
-- Apply BEFORE deploying the code (the current code doesn't touch any of this).
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0074.sql

-- ── Tables ──────────────────────────────────────────────────────────────────
create sequence public.asset_dispatch_code_seq;

create table public.asset_dispatches (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,
  created_by        uuid not null,
  university_id     uuid not null references public.universities(id) on delete restrict,
  event_name        text check (char_length(event_name) <= 200),
  origin            text not null default 'Hyderabad' check (btrim(origin) <> '' and char_length(origin) <= 100),
  dispatch_date     date not null default ((now() at time zone 'Asia/Kolkata')::date),
  courier           text not null check (btrim(courier) <> '' and char_length(courier) <= 100),
  tracking_id       text check (char_length(tracking_id) <= 100),
  tracking_url      text check (tracking_url ~ '^https?://\S+$' and char_length(tracking_url) <= 1000),
  expected_delivery date not null,
  note              text check (char_length(note) <= 2000),
  packed_photos     text[] not null default '{}' check (cardinality(packed_photos) <= 3),
  receipt_photos    text[] not null default '{}' check (cardinality(receipt_photos) <= 3),
  status            text not null default 'open' check (status in ('open', 'submitted', 'sentback', 'approved', 'cancelled')),
  rounds            int  not null default 0,
  clock_start       date not null,
  ack_note          text,
  ack_by            uuid,
  ack_at            timestamptz,
  review_remark     text,
  reviewed_by       uuid,
  reviewed_at       timestamptz,
  cancel_reason     text,
  cancelled_by      uuid,
  cancelled_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index asset_dispatches_university_idx on public.asset_dispatches (university_id);
create index asset_dispatches_open_idx on public.asset_dispatches (clock_start) where status in ('open', 'sentback');

create table public.asset_dispatch_receivers (
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  boa_id      uuid not null references public.boas(id) on delete cascade,
  primary key (dispatch_id, boa_id)
);
create index asset_dispatch_receivers_boa_idx on public.asset_dispatch_receivers (boa_id);

create table public.asset_items (
  id          uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  position    int  not null,
  name        text not null check (btrim(name) <> '' and char_length(name) <= 200),
  category    text not null check (btrim(category) <> '' and char_length(category) <= 100),
  asset_tag   text check (char_length(asset_tag) <= 100),
  serial      text check (char_length(serial) <= 100),
  qty         int  not null check (qty >= 1 and qty <= 100000),
  condition   text not null default 'New' check (condition in ('New', 'Good', 'Used')),
  remarks     text check (char_length(remarks) <= 1000),
  unique (dispatch_id, position)
);

create table public.asset_item_acks (
  item_id      uuid not null unique references public.asset_items(id) on delete cascade,
  dispatch_id  uuid not null references public.asset_dispatches(id) on delete cascade,
  outcome      text not null check (outcome in ('received', 'damaged', 'missing')),
  qty_received int  not null,
  photos       text[] not null default '{}',
  check ((outcome = 'missing' and qty_received = 0 and cardinality(photos) = 0)
      or (outcome <> 'missing' and qty_received >= 1 and cardinality(photos) between 1 and 3))
);
create index asset_item_acks_dispatch_idx on public.asset_item_acks (dispatch_id);

create table public.asset_dispatch_log (
  id          bigserial primary key,
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  at          timestamptz not null default now(),
  actor       text not null,
  text        text not null
);
create index asset_dispatch_log_dispatch_idx on public.asset_dispatch_log (dispatch_id, at);

create table public.asset_reminder_log (
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  clock_start date not null,
  step        text not null check (step in ('reminder', 'escalation')),
  sent_at     timestamptz not null default now(),
  unique (dispatch_id, clock_start, step)
);

-- One row per Teams card (the queue + its log).
create table public.asset_cards (
  id          bigserial primary key,
  dispatch_id uuid not null references public.asset_dispatches(id) on delete cascade,
  kind        text not null check (kind in ('created', 'added', 'reminder', 'escalation', 'manual', 'sent_back', 'cancelled')),
  boa_ids     uuid[] not null,
  remarks     text,
  status      text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts    int not null default 0,
  claimed_at  timestamptz,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  sent_at     timestamptz,
  http_status int,
  mentioned   int,
  not_tagged  int,
  error       text
);
create index asset_cards_queued_idx on public.asset_cards (created_at) where status in ('queued', 'sending');
create index asset_cards_dispatch_idx on public.asset_cards (dispatch_id);

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function public.asset_today() returns date
language sql stable set search_path to 'public' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

create function public.asset_code(n bigint) returns text
language sql immutable set search_path to 'public' as $$
  select 'PD-' || case when n < 1000 then lpad(n::text, 3, '0') else n::text end
$$;

-- The dispatches the signed-in staff member is a ticked receiver of (any status). SECURITY DEFINER so the row
-- rules below don't refer to each other.
create function public.my_asset_dispatch_ids() returns setof uuid
language sql stable security definer set search_path to 'public' as $$
  select r.dispatch_id
    from asset_dispatch_receivers r
    join asset_dispatches d on d.id = r.dispatch_id
   where r.boa_id = current_boa_id()
     and d.university_id in (select my_university_ids())
$$;

-- …of those, the ones waiting for them (open / sent back): where they may upload photos.
create function public.my_open_asset_dispatch_ids() returns setof uuid
language sql stable security definer set search_path to 'public' as $$
  select d.id
    from asset_dispatches d
   where d.id in (select my_asset_dispatch_ids())
     and d.status in ('open', 'sentback')
     and d.university_id not in (select concealed_university_ids())
$$;

create function public.asset_actor_name(p_uid uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select coalesce(nullif(btrim(au.full_name), ''), nullif(btrim(b.name), ''), au.email)
       from app_users au left join boas b on b.id = au.boa_id where au.id = p_uid),
    'System')
$$;

create function public.asset_log(p_dispatch uuid, p_text text) returns void
language sql security definer set search_path to 'public' as $$
  insert into asset_dispatch_log (dispatch_id, actor, text) values (p_dispatch, asset_actor_name(auth.uid()), p_text)
$$;

create function public.asset_teams_on(p_university uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from app_settings s where s.id = 1 and s.teams_enabled)
     and exists (select 1 from university_teams t where t.university_id = p_university and t.enabled and t.webhook_saved_at is not null)
$$;

-- Queue one Teams card. Returns {card: queued | teams_off | no_recipients, card_id}.
-- Teams off → the row is kept as skipped (with the reason) so the dispatch's card log shows it.
create function public.asset_queue_card(p_dispatch uuid, p_kind text, p_boa_ids uuid[], p_remarks text default null)
returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_uni uuid;
  v_name text;
  v_id bigint;
begin
  if coalesce(cardinality(p_boa_ids), 0) = 0 then
    return jsonb_build_object('card', 'no_recipients');
  end if;
  select d.university_id, u.name into v_uni, v_name
    from asset_dispatches d join universities u on u.id = d.university_id where d.id = p_dispatch;
  if asset_teams_on(v_uni) then
    insert into asset_cards (dispatch_id, kind, boa_ids, remarks, created_by)
    values (p_dispatch, p_kind, p_boa_ids, p_remarks, auth.uid()) returning id into v_id;
    return jsonb_build_object('card', 'queued', 'card_id', v_id);
  end if;
  insert into asset_cards (dispatch_id, kind, boa_ids, remarks, created_by, status, error)
  values (p_dispatch, p_kind, p_boa_ids, p_remarks, auth.uid(), 'skipped', 'Teams reminders are off for ' || v_name);
  return jsonb_build_object('card', 'teams_off');
end $$;

-- Photo paths: at most 3, no repeats, each "<prefix><uuid>.jpg" and already uploaded.
create function public.asset_check_photos(p_paths text[], p_prefix text, p_what text) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare
  p text;
  v text[] := coalesce(p_paths, '{}');
begin
  if cardinality(v) > 3 then
    raise exception '% can have at most 3 photos.', p_what using errcode = 'PB040';
  end if;
  if cardinality(v) <> (select count(distinct x) from unnest(v) x) then
    raise exception '% has the same photo twice.', p_what using errcode = 'PB040';
  end if;
  foreach p in array v loop
    if left(p, char_length(p_prefix)) <> p_prefix
       or substr(p, char_length(p_prefix) + 1) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'post-proofs' and o.name = p) then
      raise exception '%: a photo didn''t finish uploading. Remove it and add it again.', p_what using errcode = 'PB040';
    end if;
  end loop;
  return v;
end $$;

-- Validates a create / edit payload; returns the cleaned items (blank lines dropped) as a jsonb array.
create function public.asset_clean_payload(p jsonb, p_university uuid) returns jsonb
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
      'qty', v_qty, 'condition', v_cond, 'remarks', nullif(btrim(it->>'remarks'), '')));
  end loop;
  if jsonb_array_length(items) = 0 then
    raise exception 'Add at least one product.' using errcode = 'PB040';
  end if;
  return items;
end $$;

create function public.asset_items_summary(p_dispatch uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(string_agg(i.qty || ' × ' || i.name, ', ' order by i.position), '')
    from asset_items i where i.dispatch_id = p_dispatch
$$;

create function public.asset_names(p_ids uuid[]) returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(string_agg(b.name, ', ' order by b.name), '') from boas b where b.id = any (p_ids)
$$;

-- tracking URL: only http(s), anything else dropped
create function public.asset_clean_url(p text) returns text
language sql immutable set search_path to 'public' as $$
  select case when btrim(coalesce(p, '')) ~ '^https?://\S+$' and char_length(btrim(p)) <= 1000 then btrim(p) end
$$;

-- ── Create ──────────────────────────────────────────────────────────────────
create function public.asset_create(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_uni uuid;
  v_items jsonb;
  v_id uuid;
  v_code text;
  v_recv uuid[];
  v_card jsonb;
  v_exp date;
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
  v_exp := (p->>'expected_delivery')::date;
  select array_agg(distinct (x)::uuid) into v_recv from jsonb_array_elements_text(p->'receivers') x;
  v_code := asset_code(nextval('asset_dispatch_code_seq'));

  insert into asset_dispatches (code, created_by, university_id, event_name, origin, dispatch_date, courier, tracking_id,
                                tracking_url, expected_delivery, note, packed_photos, receipt_photos, clock_start)
  values (v_code, auth.uid(), v_uni, nullif(btrim(p->>'event_name'), ''),
          coalesce(nullif(btrim(p->>'origin'), ''), 'Hyderabad'), (p->>'dispatch_date')::date, btrim(p->>'courier'),
          nullif(btrim(p->>'tracking_id'), ''), asset_clean_url(p->>'tracking_url'), v_exp, nullif(btrim(p->>'note'), ''),
          asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'packed_photos', '[]'::jsonb))), 'assets/se/', 'Packed box photo'),
          asset_check_photos(array(select jsonb_array_elements_text(coalesce(p->'receipt_photos', '[]'::jsonb))), 'assets/se/', 'Courier receipt photo'),
          v_exp)
  returning id into v_id;

  insert into asset_dispatch_receivers (dispatch_id, boa_id) select v_id, unnest(v_recv);
  insert into asset_items (dispatch_id, position, name, category, asset_tag, serial, qty, condition, remarks)
  select v_id, o.n, x->>'name', x->>'category', x->>'asset_tag', x->>'serial', (x->>'qty')::int, x->>'condition', x->>'remarks'
    from jsonb_array_elements(v_items) with ordinality o(x, n);

  perform asset_log(v_id, 'Dispatched ' || v_code || ' to ' || (select name from universities where id = v_uni)
    || ': ' || asset_items_summary(v_id) || ' via ' || btrim(p->>'courier') || '. Receivers: ' || asset_names(v_recv) || '.');
  v_card := asset_queue_card(v_id, 'created', v_recv);
  return jsonb_build_object('id', v_id, 'code', v_code, 'names', asset_names(v_recv)) || v_card;
end $$;

-- ── Edit (only while open) ──────────────────────────────────────────────────
create function public.asset_update(p_id uuid, p jsonb) returns jsonb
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

  if cardinality(v_changes) = 0 then
    return jsonb_build_object('code', d.code, 'changed', false);
  end if;
  perform asset_log(p_id, 'Edited: ' || array_to_string(v_changes, '; ') || '.');
  if cardinality(v_added) > 0 then
    v_card := asset_queue_card(p_id, 'added', v_added);
  end if;
  return jsonb_build_object('code', d.code, 'changed', true, 'added_names', asset_names(v_added)) || v_card;
end $$;

-- ── Submit / Resubmit (a ticked receiver) ───────────────────────────────────
-- p_acks: [{item_id, outcome: received|damaged|missing, qty_received, photos: [paths]}] — one per item.
create function public.asset_submit(p_id uuid, p_acks jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_boa uuid := current_boa_id();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  a jsonb;
  i asset_items%rowtype;
  v_out text;
  v_qty int;
  v_photos text[];
  v_seen uuid[] := '{}';
  v_counts jsonb;
  v_was text;
begin
  if v_boa is null then
    raise exception 'Only the university staff ticked on this dispatch can confirm it.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids())
     or d.university_id not in (select my_university_ids())
     or not exists (select 1 from asset_dispatch_receivers r where r.dispatch_id = p_id and r.boa_id = v_boa) then
    raise exception 'Only the university staff ticked on this dispatch can confirm it.' using errcode = '42501';
  end if;
  if d.status not in ('open', 'sentback') then
    raise exception 'This dispatch isn''t waiting for your confirmation any more. Reload the page.' using errcode = 'PB041';
  end if;
  if v_note is null then
    raise exception 'Add your remarks.' using errcode = 'PB040';
  end if;
  if char_length(v_note) > 2000 then
    raise exception 'Remarks can be at most 2000 characters.' using errcode = 'PB040';
  end if;

  delete from asset_item_acks where dispatch_id = p_id;
  for i in select * from asset_items where dispatch_id = p_id order by position loop
    select x into a from jsonb_array_elements(coalesce(p_acks, '[]'::jsonb)) x where x->>'item_id' = i.id::text limit 1;
    if a is null then
      raise exception 'Choose Received, Damaged or Not received for %.', i.name using errcode = 'PB040';
    end if;
    v_out := a->>'outcome';
    if v_out is null or v_out not in ('received', 'damaged', 'missing') then
      raise exception 'Choose Received, Damaged or Not received for %.', i.name using errcode = 'PB040';
    end if;
    if v_out = 'missing' then
      v_qty := 0;
      v_photos := '{}';
    else
      begin
        v_qty := (a->>'qty_received')::int;
      exception when others then
        v_qty := null;
      end;
      if v_qty is null or v_qty < 1 or v_qty > i.qty then
        raise exception 'Qty received for % must be 1 to %.', i.name, i.qty using errcode = 'PB040';
      end if;
      v_photos := asset_check_photos(array(select jsonb_array_elements_text(coalesce(a->'photos', '[]'::jsonb))),
                                     'assets/' || p_id || '/', 'Photos for ' || i.name);
      if cardinality(v_photos) = 0 then
        raise exception 'Add at least one photo of %.', i.name using errcode = 'PB040';
      end if;
    end if;
    insert into asset_item_acks (item_id, dispatch_id, outcome, qty_received, photos) values (i.id, p_id, v_out, v_qty, v_photos);
    v_seen := v_seen || i.id;
    a := null;
  end loop;

  v_was := d.status;
  update asset_dispatches
     set status = 'submitted', ack_note = v_note, ack_by = auth.uid(), ack_at = now(), updated_at = now()
   where id = p_id;

  select jsonb_build_object(
           'received', count(*) filter (where k.outcome = 'received'),
           'damaged', count(*) filter (where k.outcome = 'damaged'),
           'missing', count(*) filter (where k.outcome = 'missing'),
           'short', count(*) filter (where k.outcome <> 'missing' and k.qty_received < it.qty))
    into v_counts
    from asset_item_acks k join asset_items it on it.id = k.item_id where k.dispatch_id = p_id;
  perform asset_log(p_id, case when v_was = 'sentback' then 'Resubmitted' else 'Submitted' end || ': '
    || (v_counts->>'received') || ' received, ' || (v_counts->>'damaged') || ' damaged, '
    || (v_counts->>'missing') || ' not received'
    || case when (v_counts->>'short')::int > 0 then ', ' || (v_counts->>'short') || ' short' else '' end || '.');
  return jsonb_build_object('status', 'submitted', 'resubmitted', v_was = 'sentback');
end $$;

-- ── Approve / Send back (any full admin, only while submitted) ──────────────
create function public.asset_review(p_id uuid, p_decision text, p_remarks text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_recv uuid[];
  v_card jsonb := '{}'::jsonb;
begin
  if not is_admin() then
    raise exception 'Only full admins can approve or send back.' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'send_back') then
    raise exception 'Unknown decision.' using errcode = '22023';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status <> 'submitted' then
    raise exception 'This dispatch isn''t awaiting approval any more. Reload the page.' using errcode = 'PB041';
  end if;
  if p_decision = 'send_back' and v_remarks is null then
    raise exception 'Write remarks so the university knows what to fix.' using errcode = 'PB040';
  end if;
  if char_length(coalesce(v_remarks, '')) > 1000 then
    raise exception 'Remarks can be at most 1000 characters.' using errcode = 'PB040';
  end if;

  if p_decision = 'approve' then
    update asset_dispatches
       set status = 'approved', review_remark = v_remarks, reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
     where id = p_id;
    perform asset_log(p_id, 'Approved' || coalesce(': ' || v_remarks, '') || '.');
  else
    update asset_dispatches
       set status = 'sentback', rounds = rounds + 1, clock_start = asset_today(),
           review_remark = v_remarks, reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
     where id = p_id;
    select coalesce(array_agg(boa_id), '{}') into v_recv from asset_dispatch_receivers where dispatch_id = p_id;
    v_card := asset_queue_card(p_id, 'sent_back', v_recv, v_remarks);
    perform asset_log(p_id, 'Sent back (time ' || (d.rounds + 1) || '): ' || v_remarks
      || case v_card->>'card' when 'teams_off' then ' · no Teams card (Teams is off)' when 'queued' then ' · Teams card to ' || asset_names(v_recv) else '' end);
  end if;
  return jsonb_build_object('status', case when p_decision = 'approve' then 'approved' else 'sentback' end) || v_card;
end $$;

-- ── Cancel (any full admin, only while open) ────────────────────────────────
create function public.asset_cancel(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_recv uuid[];
  v_card jsonb;
begin
  if not is_admin() then
    raise exception 'Only full admins can cancel dispatches.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id for update;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status <> 'open' then
    raise exception 'Only a dispatch the university hasn''t submitted yet can be cancelled.' using errcode = 'PB041';
  end if;
  if v_reason is null then
    raise exception 'Write why it is cancelled.' using errcode = 'PB040';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'The reason can be at most 1000 characters.' using errcode = 'PB040';
  end if;
  update asset_dispatches
     set status = 'cancelled', cancel_reason = v_reason, cancelled_by = auth.uid(), cancelled_at = now(), updated_at = now()
   where id = p_id;
  select coalesce(array_agg(boa_id), '{}') into v_recv from asset_dispatch_receivers where dispatch_id = p_id;
  v_card := asset_queue_card(p_id, 'cancelled', v_recv, v_reason);
  perform asset_log(p_id, 'Cancelled: ' || v_reason || '.');
  return jsonb_build_object('status', 'cancelled') || v_card;
end $$;

-- ── Send reminder now (any full admin, open / sent back; doesn't touch the scheduled steps) ──
create function public.asset_remind_now(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d asset_dispatches%rowtype;
  v_recv uuid[];
  v_card jsonb;
begin
  if not is_admin() then
    raise exception 'Only full admins can send reminders.' using errcode = '42501';
  end if;
  select * into d from asset_dispatches where id = p_id;
  if not found or d.university_id in (select concealed_university_ids()) then
    raise exception 'Dispatch not found.' using errcode = 'P0002';
  end if;
  if d.status not in ('open', 'sentback') then
    raise exception 'This dispatch isn''t waiting for the university any more. Reload the page.' using errcode = 'PB041';
  end if;
  select coalesce(array_agg(boa_id), '{}') into v_recv from asset_dispatch_receivers where dispatch_id = p_id;
  v_card := asset_queue_card(p_id, 'manual', v_recv);
  perform asset_log(p_id, case v_card->>'card'
    when 'queued' then 'Reminder sent now to ' || asset_names(v_recv) || '.'
    when 'teams_off' then 'Reminder not sent: Teams is off for this university.'
    else 'Reminder not sent: nobody to remind.' end);
  return v_card || jsonb_build_object('names', asset_names(v_recv));
end $$;

-- ── Daily reminders (service role; called by the 10:00 IST event-report job) ──
create function public.queue_asset_reminders(p_lookback int default 45) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  d record;
  v_today date := asset_today();
  v_step text;
  v_ids uuid[];
  v_card jsonb;
  v_rem int := 0;
  v_esc int := 0;
  v_off int := 0;
begin
  for d in
    select x.* from asset_dispatches x
     where x.status in ('open', 'sentback')
       and x.clock_start >= v_today - p_lookback
       and v_today - x.clock_start >= 1
       and x.university_id not in (select concealed_university_ids())
     order by x.clock_start, x.code
  loop
    v_step := case when v_today - d.clock_start >= 2 then 'escalation' else 'reminder' end;
    insert into asset_reminder_log (dispatch_id, clock_start, step) values (d.id, d.clock_start, v_step)
    on conflict do nothing;
    if not found then
      continue;   -- this step already fired for this round
    end if;
    select coalesce(array_agg(r.boa_id), '{}') into v_ids
      from asset_dispatch_receivers r join boas b on b.id = r.boa_id where r.dispatch_id = d.id and b.active;
    if v_step = 'escalation' then
      v_ids := array(select distinct x from unnest(v_ids || array(
        select b.id from university_boas ub join boas b on b.id = ub.boa_id
         where ub.university_id = d.university_id and b.active and staff_role(b.designation) in ('PM', 'COS'))) x);
    end if;
    v_card := asset_queue_card(d.id, v_step, v_ids);
    insert into asset_dispatch_log (dispatch_id, actor, text)
    values (d.id, 'System', case v_step when 'reminder' then 'Teams reminder (1 day after ' else 'Escalation to PM and COS (2 days after ' end
      || case when d.rounds > 0 and d.status = 'sentback' then 'the send-back' else 'the expected date' end || ')'
      || case v_card->>'card' when 'teams_off' then ': not sent, Teams is off.' when 'no_recipients' then ': nobody to tag.' else '.' end);
    if v_card->>'card' = 'teams_off' then v_off := v_off + 1;
    elsif v_step = 'reminder' then v_rem := v_rem + 1;
    else v_esc := v_esc + 1; end if;
  end loop;
  return jsonb_build_object('reminders', v_rem, 'escalations', v_esc, 'teams_off', v_off);
end $$;

-- ── Teams sender claim (service role) ───────────────────────────────────────
create function public.claim_asset_cards(p_limit int default 20, p_max_age_hours int default 24, p_ids bigint[] default null)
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

-- ── Row rules ───────────────────────────────────────────────────────────────
alter table public.asset_dispatches enable row level security;
alter table public.asset_dispatch_receivers enable row level security;
alter table public.asset_items enable row level security;
alter table public.asset_item_acks enable row level security;
alter table public.asset_dispatch_log enable row level security;
alter table public.asset_reminder_log enable row level security;
alter table public.asset_cards enable row level security;

create policy asset_dispatches_read on public.asset_dispatches for select to authenticated
  using ((select public.has_admin_read())
         or (status <> 'cancelled' and id in (select public.my_asset_dispatch_ids())));
create policy asset_dispatches_hide_concealed on public.asset_dispatches as restrictive for select to authenticated
  using (not (university_id in (select public.concealed_university_ids())));

create policy asset_receivers_read on public.asset_dispatch_receivers for select to authenticated
  using (exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
create policy asset_items_read on public.asset_items for select to authenticated
  using (exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
create policy asset_item_acks_read on public.asset_item_acks for select to authenticated
  using (exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
create policy asset_dispatch_log_read on public.asset_dispatch_log for select to authenticated
  using (exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
create policy asset_reminder_log_read on public.asset_reminder_log for select to authenticated
  using ((select public.has_admin_read()) and exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));
create policy asset_cards_read on public.asset_cards for select to authenticated
  using ((select public.has_admin_read()) and exists (select 1 from public.asset_dispatches d where d.id = dispatch_id));

revoke all on public.asset_dispatches, public.asset_dispatch_receivers, public.asset_items, public.asset_item_acks,
  public.asset_dispatch_log, public.asset_reminder_log, public.asset_cards from anon;
revoke insert, update, delete, truncate on public.asset_dispatches, public.asset_dispatch_receivers, public.asset_items,
  public.asset_item_acks, public.asset_dispatch_log, public.asset_reminder_log, public.asset_cards from authenticated;
revoke all on sequence public.asset_dispatch_code_seq from anon, authenticated;

-- ── Photo files (bucket post-proofs, folder assets/) ────────────────────────
create policy asset_photos_insert_se on storage.objects for insert to authenticated
  with check (bucket_id = 'post-proofs' and split_part(name, '/', 1) = 'assets' and split_part(name, '/', 2) = 'se'
              and (select public.is_admin()));
create policy asset_photos_insert_staff on storage.objects for insert to authenticated
  with check (bucket_id = 'post-proofs' and split_part(name, '/', 1) = 'assets'
              and public.path_uuid(name, 2) in (select public.my_open_asset_dispatch_ids()));
-- Staff may read their own dispatch's folder (admins already read the whole bucket, 0055). Pages show photos
-- through 10-minute signed links made by the server after the page's own row-rule read.
create policy asset_photos_read_staff on storage.objects for select to authenticated
  using (bucket_id = 'post-proofs' and split_part(name, '/', 1) = 'assets'
         and public.path_uuid(name, 2) in (select public.my_asset_dispatch_ids()));

-- ── Function rights ─────────────────────────────────────────────────────────
revoke all on function public.asset_today(), public.asset_code(bigint), public.my_asset_dispatch_ids(),
  public.my_open_asset_dispatch_ids(), public.asset_actor_name(uuid), public.asset_log(uuid, text),
  public.asset_teams_on(uuid), public.asset_queue_card(uuid, text, uuid[], text),
  public.asset_check_photos(text[], text, text), public.asset_clean_payload(jsonb, uuid),
  public.asset_items_summary(uuid), public.asset_names(uuid[]), public.asset_clean_url(text),
  public.asset_create(jsonb), public.asset_update(uuid, jsonb), public.asset_submit(uuid, jsonb, text),
  public.asset_review(uuid, text, text), public.asset_cancel(uuid, text), public.asset_remind_now(uuid),
  public.queue_asset_reminders(int), public.claim_asset_cards(int, int, bigint[])
  from public, anon, authenticated;
-- used inside row rules; plain date / code helpers
grant execute on function public.my_asset_dispatch_ids(), public.my_open_asset_dispatch_ids(),
  public.asset_today(), public.asset_code(bigint) to authenticated, service_role;
-- the actions
grant execute on function public.asset_create(jsonb), public.asset_update(uuid, jsonb), public.asset_submit(uuid, jsonb, text),
  public.asset_review(uuid, text, text), public.asset_cancel(uuid, text), public.asset_remind_now(uuid) to authenticated;
grant execute on function public.queue_asset_reminders(int), public.claim_asset_cards(int, int, bigint[]) to service_role;

-- ── Wake the Teams sender for queued asset cards too ────────────────────────
select cron.unschedule(jobid) from cron.job where jobname = 'pingboard-teams-send';
select cron.schedule(
  'pingboard-teams-send',
  '* * * * *',
  $cron$
  select net.http_get(
    url := 'https://communication-query-tracker.vercel.app/api/cron/send-teams',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'pingboard_cron_secret'
      )
    ),
    timeout_milliseconds := 60000
  )
  where exists (select 1 from app_settings where id = 1 and teams_enabled)
    and (
      exists (select 1 from reminder_jobs where status = 'pending' and fire_at <= now())
      or exists (select 1 from reminder_jobs where status = 'sending' and claimed_at < now() - interval '5 minutes')
      or exists (select 1 from event_nudges where status = 'queued')
      or exists (select 1 from event_nudges where status = 'sending' and claimed_at < now() - interval '5 minutes')
      or exists (select 1 from asset_cards where status = 'queued')
      or exists (select 1 from asset_cards where status = 'sending' and claimed_at < now() - interval '5 minutes')
    );
  $cron$
);
