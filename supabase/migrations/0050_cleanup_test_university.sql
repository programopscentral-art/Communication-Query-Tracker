-- ============================================================================
-- 0050_cleanup_test_university.sql — Test University test data (DATA ONLY).
-- Inventory read 2026-12-01 09:09 IST, re-read 10:23 IST (the 10:00 daily run had
-- sent bgcbg's first report reminder). Real universities are not touched.
--  1. Test University Teams reminders → OFF (university + webhook kept)
--  2. "receive reminders" OFF on Test University for Karthikeya Alla, Vummadisetty
--     Pranai, Catherine (staff records + links kept)
--  3. 3 Test University test posts deleted (27 Nov 15:55, 30 Nov 10:40, 30 Nov 12:45)
--     → their 15 reminder rows go with them (cascade); their 8 Teams cards are KEPT
--     in the card log (link to the post cleared — FK on delete set null); one
--     History "deleted" row per post is written by the existing trigger (as 0041).
--  4. Test event "bgcbg" (Test University) deleted → its 3 report-reminder rows
--     (sent 01 Dec 10:01) go with it (cascade); its 2 Teams cards (Send now 30 Nov
--     13:13, daily reminder 01 Dec 10:01) are KEPT (link cleared).
-- Every statement checks its exact row count. Nothing is pending or queued.
-- Snapshot: C:\Users\Asus\Documents\PingBoard-backups\snapshot-0050-before.json
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0050.sql
-- ============================================================================

-- 1. Test University: Teams reminders off
do $$ declare n int; begin
  update university_teams set enabled = false where university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b' and enabled;
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1. Test University: Teams reminders off: expected 1 rows, got %', n; end if;
end $$;
-- 2. Test University: receive reminders off for Karthikeya, Pranai, Catherine
do $$ declare n int; begin
  update university_boas set receive_reminders = false
     where university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b' and receive_reminders
       and boa_id in (select id from boas where employee_id = any(array['NW0005700', 'NW0006897', 'NW0006898']));
  get diagnostics n = row_count;
  if n <> 3 then raise exception '2. Test University: receive reminders off for Karthikeya, Pranai, Catherine: expected 3 rows, got %', n; end if;
end $$;
-- 3. delete the 3 Test University test posts (15 reminders cascade)
do $$ declare n int; begin
  delete from tasks where university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b' and origin = 'ui' and id = any(array['c6687989-9817-4b2c-96a0-65ece16991e8', '611d957f-40e9-49eb-9555-d878246edcfb', '15ef2ab9-c8cb-4ab1-b1b9-e9d966558453']::uuid[]);
  get diagnostics n = row_count;
  if n <> 3 then raise exception '3. delete the 3 Test University test posts (15 reminders cascade): expected 3 rows, got %', n; end if;
end $$;
-- 4. delete the test event "bgcbg" (Test University; 3 report reminders cascade)
do $$ declare n int; begin
  delete from events where university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b' and origin = 'ui' and title = 'bgcbg' and id = 'cce0f833-8cad-4075-bfaf-c576398d9a66';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '4. delete the test event "bgcbg" (Test University; 3 report reminders cascade): expected 1 rows, got %', n; end if;
end $$;
