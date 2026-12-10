-- 0070 split_combined_channels — "Student Whatsapp and app" → two channels (user, 2026-12-10)
--
-- Found 10 Dec: 129 + New posts (3 entries × 43 universities, 9–10 Dec, all by one admin) have the single channel
-- "Student Whatsapp and app" — a value added to the channel picker with "＋ Add channel" after 0065. 0065 only
-- split "Student App and Whatsapp" / "Parent App and Whatsapp", so these posts match neither Student Whatsapp
-- nor Student App in the channel filters.
--
-- 1. Those posts → channels {Student Whatsapp, Student App} (channel text "Student Whatsapp, Student App"), done
--    with the user triggers off like 0065: no History, no "Edited", no updated_at change, reminders untouched.
--    The channel checklist stays OFF for them (user, 10 Dec — same as the 466 posts 0065 mapped).
-- 2. "Student Whatsapp and app" removed from the picker list (ref_channel).
-- 3. channels_from_text() also splits "A and B" / "A & B" made of known channels ("Student Whatsapp and app",
--    "Parent WhatsApp & App", …), so a sheet or app value written that way gets two channels.
-- 4. The picker list refuses a combined channel name (" and ", "&", "+", ","), for everyone:
--    "Add one channel at a time — tick several channels instead."
--
-- Rollback: PingBoard-backups/rollback-0070.sql (generated at apply time with the converted post ids).

-- ── 3. split "A and B" / "A & B" of known channels ───────────────────────────────────────────────
create or replace function public.channels_from_text(p_text text)
 returns text[]
 language plpgsql
 immutable
 set search_path to 'public'
as $function$
declare
  part   text;
  k      text;
  add    text[];
  res    text[] := '{}';
  i      int;
  pieces text[];
  piece  text;
  aud    text;
  canon  text;
  ok     boolean;
begin
  if p_text is null or btrim(p_text) = '' then
    return null;
  end if;
  foreach part in array regexp_split_to_array(p_text, '\s*[,+]\s*') loop
    part := btrim(regexp_replace(part, '\s+', ' ', 'g'));
    continue when part = '';
    k := lower(part);
    add := case k
      when 'student app and whatsapp' then array['Student App', 'Student Whatsapp']
      when 'parent app and whatsapp'  then array['Parent App', 'Parent Whatsapp']
      when 'student whatsapp'         then array['Student Whatsapp']
      when 'parent whatsapp'          then array['Parent Whatsapp']
      when 'student app'              then array['Student App']
      when 'parent app'               then array['Parent App']
      else null
    end;
    -- 0070: "A and B" / "A & B" where every piece is a known channel; a bare "app" / "whatsapp" takes the
    -- audience of the first piece ("Student Whatsapp and app" → Student Whatsapp + Student App).
    if add is null and k ~ '(\mand\M|&)' then
      pieces := regexp_split_to_array(k, '\s*(\mand\M|&)\s*');
      aud := substring(btrim(pieces[1]) from '^(student|parent)\M');
      ok := cardinality(pieces) >= 2;
      add := '{}';
      foreach piece in array pieces loop
        piece := btrim(piece);
        if piece in ('app', 'whatsapp') and aud is not null then piece := aud || ' ' || piece; end if;
        canon := case piece
          when 'student whatsapp' then 'Student Whatsapp'
          when 'parent whatsapp'  then 'Parent Whatsapp'
          when 'student app'      then 'Student App'
          when 'parent app'       then 'Parent App'
        end;
        if canon is null then ok := false; exit; end if;
        add := add || canon;
      end loop;
      if not ok then add := null; end if;
    end if;
    add := coalesce(add, array[part]);
    for i in 1 .. cardinality(add) loop
      if not (add[i] = any(res)) then
        res := res || add[i];
      end if;
    end loop;
  end loop;
  return nullif(res, '{}');
end $function$;

-- ── 4. the picker list refuses combined names ────────────────────────────────────────────────────
create function public.ref_channel_single_check()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if new.value ~* '(\mand\M|&|\+|,)' then
    raise exception 'Add one channel at a time — tick several channels instead.' using errcode = '23514';
  end if;
  return new;
end $$;

-- ── 1. + 2. the 129 posts and the picker entry ──────────────────────────────────────────────────
-- (before the list trigger exists, so the delete below is plain)
delete from public.ref_channel where value = 'Student Whatsapp and app';

alter table public.tasks disable trigger user;
update public.tasks
   set channels = array['Student Whatsapp', 'Student App'],
       channel  = 'Student Whatsapp, Student App'
 where channels = array['Student Whatsapp and app'];
alter table public.tasks enable trigger user;

create trigger ref_channel_single_check_trg
  before insert or update on public.ref_channel
  for each row execute function public.ref_channel_single_check();
