-- 0067 link_fields_check — PB-10: link fields must hold a link (user, 2026-12-09)
--
-- Fields: tasks.poster_drive_link (+ New) and the event report links events.photos_link,
-- registration_form_link, feedback_form_link, recording_link.
-- Accepted: empty / NULL, "NA" or "N/A" (any case, spaces around ignored), or a value starting with http:// or
-- https:// with no spaces after trimming. Anything else is refused (SQLSTATE PB032):
-- "<field>: Enter a link starting with http:// or https://".
-- Checked only for NEW values: on insert, and on update only when that field's value changed. Values already
-- stored (e.g. "CP session4.jpeg", "Diwali event photos" from the sheets) are left as they are and never block
-- saving other fields.
-- Only signed-in users (authenticated / anon) are checked. The service role (scheduled sheet syncs, both
-- "Sync now" buttons) and database owner functions are not (user's decision, 2026-12-09).
-- No data changes. Same rule in the app: web/src/lib/links.ts (isLinkOrNA).
--
-- Rollback: PingBoard-backups/rollback-0067.sql (drops the two triggers and the three functions).

create or replace function public.link_value_ok(v text)
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $function$
  select v is null
      or btrim(v) = ''
      or upper(btrim(v)) in ('NA', 'N/A')
      or btrim(v) ~* '^https?://[^[:space:]]+$';
$function$;

-- ── posts: the poster link ────────────────────────────────────────────────────────────────────────
create or replace function public.tasks_link_check()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- service role (sheet sync) / owner functions: not checked
  end if;
  if (tg_op = 'INSERT' or new.poster_drive_link is distinct from old.poster_drive_link)
     and not link_value_ok(new.poster_drive_link) then
    raise exception 'Poster Drive link: Enter a link starting with http:// or https://' using errcode = 'PB032';
  end if;
  return new;
end;
$function$;

drop trigger if exists tasks_link_check_trg on public.tasks;
create trigger tasks_link_check_trg
  before insert or update of poster_drive_link on public.tasks
  for each row execute function public.tasks_link_check();

-- ── events: the four report links ────────────────────────────────────────────────────────────────
create or replace function public.events_link_check()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  ins boolean := tg_op = 'INSERT';
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- service role (event sheet sync, Sync now) / owner functions: not checked
  end if;
  if (ins or new.photos_link is distinct from old.photos_link) and not link_value_ok(new.photos_link) then
    raise exception 'Event photos link: Enter a link starting with http:// or https://' using errcode = 'PB032';
  end if;
  if (ins or new.registration_form_link is distinct from old.registration_form_link) and not link_value_ok(new.registration_form_link) then
    raise exception 'Registration form link: Enter a link starting with http:// or https://' using errcode = 'PB032';
  end if;
  if (ins or new.feedback_form_link is distinct from old.feedback_form_link) and not link_value_ok(new.feedback_form_link) then
    raise exception 'Feedback form link: Enter a link starting with http:// or https://' using errcode = 'PB032';
  end if;
  if (ins or new.recording_link is distinct from old.recording_link) and not link_value_ok(new.recording_link) then
    raise exception 'Event recording link: Enter a link starting with http:// or https://' using errcode = 'PB032';
  end if;
  return new;
end;
$function$;

drop trigger if exists events_link_check_trg on public.events;
create trigger events_link_check_trg
  before insert or update of photos_link, registration_form_link, feedback_form_link, recording_link on public.events
  for each row execute function public.events_link_check();
