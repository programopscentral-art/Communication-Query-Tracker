-- ============================================================================
-- 0046_cos_coverage.sql — COS from the "All campus POC Details" tab linked to every
-- PingBoard university the tab lists them for (DATA ONLY). Reminders OFF: COS get
-- Escalation by role (0045). Test University untouched.
--  • Kandregula Manoj Kumar → NSRIT, Chalapathy, Annamacharya (already NRI)
--  • Aparajita Negi → ADYPU, SGU (already VGU)
--  • Varsha Mahesh → Yenepoya (already S-Vyasa)
--  • Shivika Shrivastava → NIAT-Chevella (already KKH)
--  • Added Muthusaravanan S (Sheet3 NW0007145, COS, personal phone) → Crescent,
--    Takshashila, AMET, JOY (Chennai)
-- Every statement checks its row count; aborts if Test University staff/links change.
-- Rollback: PingBoard-backups\rollback-0046.sql
-- ============================================================================

create temp table _tu_before on commit drop as select (select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select to_jsonb(ub)::text || to_jsonb(b)::text x from university_boas ub join boas b on b.id = ub.boa_id where ub.university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b') s) p;

-- link Kandregula Manoj Kumar (COS) → nsrit, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('b8b8dcc3-de68-4837-8c82-87b72b5cd4ed', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Kandregula Manoj Kumar (COS) → nsrit, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- link Kandregula Manoj Kumar (COS) → chalapathy, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Kandregula Manoj Kumar (COS) → chalapathy, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- link Kandregula Manoj Kumar (COS) → annamacharya, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('8bdfd6c3-1d8f-4238-baf4-3bbec045b99f', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Kandregula Manoj Kumar (COS) → annamacharya, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- link Aparajita Negi (COS) → adypu, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('41fe1b01-221d-45b1-8a5b-b5f042b9c6bb', '0a00fa87-1213-45fe-8cfc-47f1780e1af8', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Aparajita Negi (COS) → adypu, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- link Aparajita Negi (COS) → sgu, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('7d5b0424-4861-409f-91fe-836ba434ef76', '0a00fa87-1213-45fe-8cfc-47f1780e1af8', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Aparajita Negi (COS) → sgu, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- link Varsha Mahesh (COS) → yenepoya, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('d34acb57-b515-4a36-9060-9ba811190c4b', '38e52dd2-2c36-4198-bc5f-84f17bf77b75', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Varsha Mahesh (COS) → yenepoya, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- link Shivika Shrivastava (COS) → niat-chevella, reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) values ('eed06f54-4ec6-43da-9382-ceb4aefc3279', '8c40831b-0232-42f7-b72e-5afb20553d8a', 'primary', '', false);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'link Shivika Shrivastava (COS) → niat-chevella, reminders off: expected 1 rows, got %', n; end if;
end $$;
-- add Muthusaravanan S (NW0007145, COS) — Sheet3
do $$ declare n int; begin
  insert into boas (employee_id, name, designation, email, whatsapp_e164, active) values ('NW0007145', 'Muthusaravanan S', 'COS', 'muthusaravanan.sakthivel@nxtwave.co.in', '+919994608779', true);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'add Muthusaravanan S (NW0007145, COS) — Sheet3: expected 1 rows, got %', n; end if;
end $$;
-- link Muthusaravanan S → Crescent, Takshashila, AMET, JOY (Chennai), reminders off
do $$ declare n int; begin
  insert into university_boas (university_id, boa_id, role, team_scope, receive_reminders) select u, (select id from boas where employee_id = 'NW0007145'), 'primary', '', false from unnest(array['4dd83866-4fd7-42a7-af30-d0607f9744a6'::uuid, '8fcfaf66-c864-4b4d-af1e-346df171803b'::uuid, '5e45403d-46ec-46f9-9129-66aee58b8c32'::uuid, 'eabd3635-34ce-472d-b8dc-15332fa3c463'::uuid]) u;
  get diagnostics n = row_count;
  if n <> 4 then raise exception 'link Muthusaravanan S → Crescent, Takshashila, AMET, JOY (Chennai), reminders off: expected 4 rows, got %', n; end if;
end $$;

do $$ begin
  if (select p from _tu_before) is distinct from (select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select to_jsonb(ub)::text || to_jsonb(b)::text x from university_boas ub join boas b on b.id = ub.boa_id where ub.university_id = 'fe89e498-1293-4fc9-b4af-bb1d4fcb358b') s) then
    raise exception 'Test University staff/links changed — aborting';
  end if;
end $$;
