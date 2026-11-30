-- ============================================================================
-- 0047_rebuild_on_tagging_fields.sql — rebuild reminders when ANY staff field that
-- decides tagging changes (BUG FIX).
--
-- Bug (2026-11-30, Test University): Catherine was added with her Test University
-- link, then her designation was changed to COS on the Staff page. The staff
-- trigger only rebuilt reminders when "active" changed, so her Escalation reminder
-- was never created and no Escalation card went out at 11:10 IST.
--
-- What decides who a step tags (step_recipients, 0044):
--   boas.active · boas.designation (→ role) ·
--   university_boas: the link itself, receive_reminders, team_scope, effective dates
-- university_boas already rebuilds on every insert / update / delete (0017).
-- boas rebuilt only on `active`; now also on `designation` and `email`.
-- (The email doesn't change which reminder rows exist — the sender reads it when
-- it posts — but rebuilding keeps the rule simple: any tagging field → rebuild.)
--
-- Rebuilds only touch pending posts up to 13 h after publish (0044); sent
-- reminders are never re-sent. Rollback: PingBoard-backups\rollback-0047.sql
-- ============================================================================

-- CREATE OR REPLACE drops SECURITY DEFINER unless restated — restated here.
create or replace function public.boas_regen()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r record;
begin
  if new.active      is distinct from old.active
  or new.designation is distinct from old.designation
  or new.email       is distinct from old.email then
    for r in select distinct university_id from university_boas where boa_id = new.id loop
      perform regen_reminders_for_university(r.university_id);
    end loop;
  end if;
  return new;
end $function$;

drop trigger if exists boas_regen_trg on public.boas;
create trigger boas_regen_trg
  after update of active, designation, email on public.boas
  for each row execute function public.boas_regen();
