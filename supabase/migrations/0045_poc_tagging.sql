-- ============================================================================
-- 0045_poc_tagging.sql — reminder tagging follows the "All campus POC Details"
-- tab of the Student engagement POC sheet (read 2026-11-30). DATA ONLY.
-- Staff records stay as set by 0042/0043 (Sheet3). Test University untouched.
--  • Receive reminders ON = each university's Student engagement POC 1 + POC 2;
--    OFF for every other BOA/PMA (17 switched off; the POCs are all ON already).
--  • Shruthi S S (Crescent PMA, AMET POC 2) also linked to AMET, reminders ON.
--  • Added: Thilak S → JOY (Chennai), Durgam Krishnaveni → Chalapathy (Sheet3 IDs).
--  • Schedule: Heads-up / Last call / Follow-up tag BOA + PMA (only "receive
--    reminders" ON); Escalation tags PM + COS (regardless of the tick).
-- Only after 2026-11-30 11:15 IST (the Test University test). Every statement
-- checks its row count; Test University's staff/links are fingerprinted and the
-- whole migration aborts if they change.
-- Snapshot: C:\Users\Asus\Documents\PingBoard-backups\snapshot-0045-before.json
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0045.sql
-- ============================================================================

do $$ begin
  if now() < '2026-11-30 11:15:00+05:30' and coalesce(current_setting('pingboard.rehearsal', true), '') <> 'on' then
    raise exception 'Not before 2026-11-30 11:15 IST (Test University test running)';
  end if;
end $$;

create temp table _tu_before on commit drop as select (select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select to_jsonb(ub)::text || to_jsonb(b)::text x from university_boas ub join boas b on b.id = ub.boa_id where ub.university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b') s) p;

-- Sarish Nitin Chachare @ adypu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '2a228402-45e0-4dfb-bc3a-6fa680b7e032' and university_id = '41fe1b01-221d-45b1-8a5b-b5f042b9c6bb' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Sarish Nitin Chachare @ adypu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Tanushree Bhatu Patil @ adypu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '6bcb8e30-cc65-4c21-bfc6-fb0f63c62464' and university_id = '41fe1b01-221d-45b1-8a5b-b5f042b9c6bb' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Tanushree Bhatu Patil @ adypu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Mathana Rahul @ amet: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '33a515c9-d40e-4ae0-8adb-a7cf0c530771' and university_id = '5e45403d-46ec-46f9-9129-66aee58b8c32' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Mathana Rahul @ amet: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Nithish Kumar Mandha @ aurora: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '8959a942-802a-4546-8f02-2576c73ad23a' and university_id = '45dd71da-5e29-4493-a0ed-28a0062ca5d0' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Nithish Kumar Mandha @ aurora: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Amitha Manda @ cdu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '4e8cfe31-2418-495f-83a2-f1d81dc1b63f' and university_id = '74b9ff77-3f49-448b-9ee9-6dd6f93a9a9e' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Amitha Manda @ cdu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Kondapalli Nikitha @ cdu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '61548b89-0cba-470c-a029-153e2913fab8' and university_id = '74b9ff77-3f49-448b-9ee9-6dd6f93a9a9e' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Kondapalli Nikitha @ cdu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Nuni Satish Chandra @ chalapathy: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = 'a0268440-da6b-4c81-a420-beec2f3b258b' and university_id = '5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Nuni Satish Chandra @ chalapathy: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Akshaya C @ joy-chennai: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = 'ee7a28a7-4870-4494-8cea-d6dc3df71c7d' and university_id = 'eabd3635-34ce-472d-b8dc-15332fa3c463' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Akshaya C @ joy-chennai: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Akhilesh Kola @ niat-chevella: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '6581709a-995e-4f87-a2cb-fee09fdb1735' and university_id = 'eed06f54-4ec6-43da-9382-ceb4aefc3279' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Akhilesh Kola @ niat-chevella: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Anamika Gupta @ niu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = 'b9b2e4bc-bc00-498b-9c34-18461e5ab3b3' and university_id = '968445dc-e06a-4c29-b906-57f5023a2535' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Anamika Gupta @ niu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Kola Pavan Kumar @ nri: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '7a413695-01f4-42a3-ab24-1e7b3d353bc5' and university_id = '32845c44-6182-49e4-b426-134cc2c7ed62' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Kola Pavan Kumar @ nri: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Harsha V @ s-vyasa: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '6dddfc96-2f6f-4808-86cf-8e7e7f118680' and university_id = 'ec98af48-8e27-4ea9-8b33-5936fce4ca7a' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Harsha V @ s-vyasa: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Aditya Etavadekar @ sgu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '846c50f6-d426-4b13-bcb4-003ad9d83a90' and university_id = '7d5b0424-4861-409f-91fe-836ba434ef76' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Aditya Etavadekar @ sgu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Pravin R @ takshasila: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = 'b66263e1-5f81-44e1-9136-301954036ba9' and university_id = '8fcfaf66-c864-4b4d-af1e-346df171803b' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Pravin R @ takshasila: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Sulthana S O @ takshasila: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '6b1a41e2-3c8b-4776-acce-21a8760ff6d9' and university_id = '8fcfaf66-c864-4b4d-af1e-346df171803b' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Sulthana S O @ takshasila: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Kartik Singh @ vgu: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = '3fc773cd-7107-497b-baf5-3494c473530b' and university_id = 'fd0c0546-e2c7-4e30-94d6-86d4d0567385' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Kartik Singh @ vgu: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- Yerrappagari Bayanna @ yenepoya: reminders off (not a POC)
do $$ declare n int; begin
  update university_boas set receive_reminders = false where boa_id = 'f7bd2775-4320-428b-a8c7-dd398181c4dd' and university_id = 'd34acb57-b515-4a36-9060-9ba811190c4b' and receive_reminders;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Yerrappagari Bayanna @ yenepoya: reminders off (not a POC): expected 1 rows, got %', n; end if;
end $$;
-- link Shruthi S S → AMET (POC 2), reminders on
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('5e45403d-46ec-46f9-9129-66aee58b8c32', 'f4daa452-3b8f-4b04-931f-b2463f0ca30d', 'primary', '', true);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Shruthi S S → AMET (POC 2), reminders on: expected 1 rows, got %', n; end if;
end $$;
-- add Durgam Krishnaveni (NW0007500) — Sheet3 ID; phone from POC tab (Sheet3 has none)
do $$ declare n int; begin
  insert into boas (employee_id, name, designation, email, whatsapp_e164, active) values ('NW0007500', 'Durgam Krishnaveni', 'BOA', 'durgam.krishnaveni@nxtwave.co.in', '+918143732151', true);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'add Durgam Krishnaveni (NW0007500) — Sheet3 ID; phone from POC tab (Sheet3 has none): expected 1 rows, got %', n; end if;
end $$;
-- link Durgam Krishnaveni → chalapathy, reminders on
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) select '5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434', id, 'primary', '', true from boas where employee_id = 'NW0007500';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Durgam Krishnaveni → chalapathy, reminders on: expected 1 rows, got %', n; end if;
end $$;
-- add Thilak S (NW0007004) — Sheet3 (ID, phone)
do $$ declare n int; begin
  insert into boas (employee_id, name, designation, email, whatsapp_e164, active) values ('NW0007004', 'Thilak S', 'BOA', 'thilak.s@nxtwave.co.in', '+919345713621', true);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'add Thilak S (NW0007004) — Sheet3 (ID, phone): expected 1 rows, got %', n; end if;
end $$;
-- link Thilak S → joy-chennai, reminders on
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) select 'eabd3635-34ce-472d-b8dc-15332fa3c463', id, 'primary', '', true from boas where employee_id = 'NW0007004';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Thilak S → joy-chennai, reminders on: expected 1 rows, got %', n; end if;
end $$;
-- schedule: steps 1-3 → BOA + PMA (ticked only), Escalation → PM + COS
do $$ declare n int; begin
  update reminder_steps
     set roles = case key when 'escalation' then array['PM','COS'] else array['BOA','PMA'] end,
         only_ticked = (key <> 'escalation'),
         updated_by = 'Migration 0045 (POC sheet)', updated_at = now();
  get diagnostics n = row_count;
  if n <> 4 then raise exception 'schedule: steps 1-3 → BOA + PMA (ticked only), Escalation → PM + COS: expected 4 rows, got %', n; end if;
end $$;

do $$ begin
  if (select p from _tu_before) is distinct from (select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select to_jsonb(ub)::text || to_jsonb(b)::text x from university_boas ub join boas b on b.id = ub.boa_id where ub.university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b') s) then
    raise exception 'Test University staff/links changed — aborting';
  end if;
end $$;
