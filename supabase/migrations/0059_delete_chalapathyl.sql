-- 0059 delete_chalapathyl (DATA ONLY)
--
-- Deletes the university "Chalapathyl" (code chalapathyl) — a sheet typo of Chalapathy, auto-created by
-- the post sync on 2026-09-07 and hidden by 0057. Everything else stays as it is.
--
-- Its only post (archived, published, Parent App, 16 May 2026, sheet row 14) is KEPT and moved to
-- Chalapathi(CITY) (code chalapathy) — the university it belongs to. "Chalapathyl" is added there as an
-- alias, so if the sheet ever uses the typo again the post sync files it under Chalapathi(CITY) instead
-- of creating the university again (today the sheet doesn't use it: all its rows say "Chalapathy").
-- Nothing else referenced it (no events, staff links, Teams setup, cards, tickets, announcements,
-- proofs); its automatic reminder-settings row (unused since 0044) is deleted with it.
-- History: the post gets "✏️ Edited: university" (audit trigger) and one "🗑️ University deleted:
-- Chalapathyl" entry. No reminders (the post is archived and published).
-- Rollback: PingBoard-backups/rollback-0059.sql (+ snapshot-0059-before.json).

do $$
declare n int;
begin
  if not exists (select 1 from public.universities where id = '56560028-a281-4afb-9673-289319720c75' and code = 'chalapathyl') then
    raise exception '0059 stopped: Chalapathyl is not there (already deleted?).';
  end if;
  select count(*) into n from public.tasks where university_id = '56560028-a281-4afb-9673-289319720c75';
  if n <> 1 or not exists (select 1 from public.tasks where id = '92bbc6c3-dda3-4fb7-b674-70f20f987df4' and university_id = '56560028-a281-4afb-9673-289319720c75') then
    raise exception '0059 stopped: Chalapathyl now has % post(s), expected exactly the 2026-05-16 one. Re-check.', n;
  end if;
  select (select count(*) from public.events where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.university_boas where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.university_teams where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.teams_cards where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.announcements where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.tickets where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.escalation_contacts where university_id = '56560028-a281-4afb-9673-289319720c75')
       + (select count(*) from public.post_proofs where university_id = '56560028-a281-4afb-9673-289319720c75')
    into n;
  if n > 0 then raise exception '0059 stopped: Chalapathyl is now used elsewhere (% reference(s)). Re-check.', n; end if;
end $$;

-- the post → Chalapathi(CITY)
update public.tasks set university_id = '5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434'
 where id = '92bbc6c3-dda3-4fb7-b674-70f20f987df4' and university_id = '56560028-a281-4afb-9673-289319720c75';

-- the typo becomes an alias of Chalapathi(CITY)
update public.universities set aliases = array_append(aliases, 'Chalapathyl')
 where id = '5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434' and not ('Chalapathyl' = any(aliases));

-- History (same shape as Admin → Lists' delete) + delete
insert into public.audit_log (actor_id, entity, entity_id, action, changes)
values (null, 'university', '56560028-a281-4afb-9673-289319720c75', 'delete',
        jsonb_build_object('university', jsonb_build_object('change', 'deleted', 'name', 'Chalapathyl', 'code', 'chalapathyl', 'aliases', array['Chalapathyl'])));
delete from public.universities where id = '56560028-a281-4afb-9673-289319720c75';
