-- 0057 poc_tab_reconciliation (DATA ONLY)
--
-- Universities and staff follow the "All campus POC Details" tab of the Student engagement POC sheet
-- (read 2026-12-02 12:14 UTC). Reconciled, never re-imported: posts, events, reminders, proofs,
-- Teams webhooks and History stay attached (everything uses ids).
-- Decisions (user, 2026-12-02): email-only matching (@nxtwave.co.in), no Sheet3, phones from the tab,
-- no Employee IDs (0056 made them optional). Crescent and Test University untouched.
--
--  • Universities: 24 added (Teams off, no webhook), 11 renamed (old name kept as an alias; board
--    code unchanged), tab spellings + event-sheet campus names added as aliases, Yenepoya split
--    (existing record = Mangalore Campus; Bangalore aliases + 5 Bangalore events moved to the new
--    Bangalore Campus), Chalapathyl hidden (has 1 archived post). History: one entry per rename / hide.
--  • Staff: 57 added (no Employee ID), 3 updated (Kola Pavan Kumar → PM; Uppunuri Ganesh Reddy:
--    work email, reactivated, MVR College; Gompa Poojitha reactivated → MRU), 18 deactivated (not in the
--    tab; never deleted; links kept). Receive reminders ON for POC 1 / POC 2 only; PM and COS off.
--    A person who is PM and POC at a university stays BOA/PMA with the tick (steps 1-3).
--  • Links: 87 added, 5 removed (moved), 0 tick changes.
--
-- Reminders: none pending when planned; KKH (the only university with Teams on) is unchanged; new
-- universities have Teams off. The event sync links ~325 archived events to the new aliases on its next run.
-- Rollback: PingBoard-backups/rollback-0057.sql (+ snapshot-0057-before.json).

-- Guard: refuse if universities / staff / links changed since the plan was built.
do $$
begin
  if md5(coalesce((select string_agg(concat_ws('|',id,employee_id,name,designation,whatsapp_e164,email,active), ',' order by id) from public.boas),'')
      || coalesce((select string_agg(concat_ws('|',university_id,boa_id,role,team_scope,receive_reminders,effective_from,effective_to), ',' order by university_id,boa_id,team_scope) from public.university_boas),'')
      || coalesce((select string_agg(concat_ws('|',id,name,code,array_to_string(aliases,'~'),hidden,active), ',' order by id) from public.universities),'')) <> 'be89664ab4fd5c85c0bc514894a5822c' then
    raise exception '0057 stopped: universities, staff or university links changed since the plan was built (2026-12-02 12:14 UTC). Re-run the plan.';
  end if;
end $$;

-- ── 1. Universities ─────────────────────────────────────────────────────────
insert into public.universities (id, name, code, aliases) values
  ('961a5ee0-eb56-4aac-a1d1-1604917f07c9', 'Yenepoya Bangalore Campus', 'yenepoya-bangalore', array['Yenepoya University (Bengaluru)', 'Yenapoya (blangore)', 'Yenapoya (Banglore)', 'Yenepoya-Bangalore']::text[]),
  ('c5148a31-9567-4df4-8587-9c97e9a1ffd5', 'St. Peter''s Institute of Higher Education and Research (KA)', 'st-peters-ka', array['SIPHER (KA)', 'St Peters - Bangalore']::text[]),
  ('b3987f81-6b5f-41d9-8252-2125f5a037ea', 'GMRIT', 'gmrit', array[]::text[]),
  ('b032213e-ecf0-4f5e-99c3-ae7d04b254e1', 'Visakha Institute of Engineering & Technology', 'viet', array['VISAKHA INSTITUTE OF ENGINEERING & TECHNOLOGY', 'VISAKA', 'Vishaka']::text[]),
  ('163ede26-570f-44e4-9cc2-329df7ef81d9', 'Lingayas Institute of Management and Technology (LIMAT)', 'limat', array['LIMAT', 'LIMAT (AP)', 'Lingayas (AP)']::text[]),
  ('12027851-acc1-4680-855d-9b061ab28641', 'MVR College of Engineering & Technology', 'mvr', array['MVR', 'MVR Tirupathi']::text[]),
  ('2ea7fac3-8a14-491f-8599-3e59c947d366', 'BEST', 'best', array['BEST (AP)', 'Best IU', 'Best (Andhra Pradesh)', 'Bharatiya Engineering Science and Technology Innovation University']::text[]),
  ('8ee10507-444c-4d32-8dcb-5da3b407d16e', 'MRDU', 'mrdu', array['MRDU(AP)', 'MR Deemed to be University']::text[]),
  ('db613760-a460-43e3-bf27-26c840727dff', 'Geeta University', 'geeta', array['Geeta', 'Geeta panipat']::text[]),
  ('03af48e3-0f23-499e-a72a-350a70875d67', 'Sushant University', 'sushant', array['Sushant']::text[]),
  ('28ae65b0-80a3-4c52-af62-490f27de3690', 'Lingaya''s Vidyapeeth', 'lingayas-vidyapeeth', array['Lingayas (Faridabad)', 'Lingaya''s  (HR)', 'LINGAYAS(Faridabad)']::text[]),
  ('22442293-162f-4180-9052-9435c57c1da9', 'Subharti University', 'subharti', array['Subharti', 'Subharti University (Meerut)']::text[]),
  ('a2af339c-23c9-4788-8a1f-856642d7be24', 'Sanskriti University', 'sanskriti', array['Sanskriti']::text[]),
  ('5a6196fb-03d4-4e67-97f7-ee7679514475', 'T. S Mishra University', 'ts-mishra', array['T. S Mishra']::text[]),
  ('acf67cfe-adee-4a86-86c5-a0b2c5300a27', 'Scope Global Skills University', 'sgsu', array['SGSU']::text[]),
  ('1c94106b-d7f2-4a6c-95ff-96b301387125', 'Sri Sri University', 'sri-sri', array['Sri Sri']::text[]),
  ('9e0dc205-bc0b-4e21-9acc-e74f2a9b82fd', 'St. Peter''s Institute of Higher Education and Research (TN)', 'st-peters-tn', array['SIPHER (TN)', 'SPIHER (Chennai)', 'SIPHER (Chennai)']::text[]),
  ('77eb6197-8b85-4d06-abfd-e4fd9b145ab7', 'Bharath Institute of Higher Education and Research Deemed to be University', 'bharath', array['Bharath', 'BHARAT']::text[]),
  ('bd5cf85b-b40f-4bf6-9b4c-49ba7d6b4451', 'SNS College of Technology', 'sns', array['SNS', 'SNS (Coimbatore)']::text[]),
  ('e3d663ee-9037-44db-a06e-65b68e447d2e', 'PK Das Deemed to be University', 'pk-das', array['PK Das', 'PK Das Deemed to be univeristy']::text[]),
  ('7efd39f6-ced6-4f9e-a6f9-b426cdc325e8', 'Mallareddy University (MRU)', 'mru', array['MRU', 'MRU (TG)']::text[]),
  ('e43e441c-eb9f-4e5a-b72e-ea87e1c98d21', 'SMR University', 'smr', array['SMRU', 'SMRU (Hyderabad)']::text[]),
  ('8ecbf0c3-07f8-4f5a-8db6-146f8ef9b23a', 'Sandip University', 'sandip', array['Sandip', 'Sandeep University']::text[]),
  ('4d6e9559-8846-40eb-b0b4-ab6cd5caa134', 'Alard University', 'alard', array['Alard']::text[]);

update public.universities set name = 'Yenepoya Mangalore Campus', aliases = array['YEN', 'Yenepoya University', 'Yenepoya University (Mangalore)', 'Yenepoya', 'Yenepoya Mangelore']::text[] where id = 'd34acb57-b515-4a36-9060-9ba811190c4b'; -- yenepoya
update public.universities set name = 'Chalapathi(CITY)', aliases = array['Chalapathi Institute of Technology (Guntur)', 'Chalapathy', 'CIET', 'CITY', 'CIET/CITY', 'CITY/CIET']::text[] where id = '5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434'; -- chalapathy
update public.universities set name = 'Annamacharya University' where id = '8bdfd6c3-1d8f-4238-baf4-3bbec045b99f'; -- annamacharya
update public.universities set name = 'Vivekananda Global University' where id = 'fd0c0546-e2c7-4e30-94d6-86d4d0567385'; -- vgu
update public.universities set name = 'Takshashila University', aliases = array['Takshasila', 'Takshashila University (Pondicherry)', 'Takshashila', 'Takshshila University', 'Takshshila']::text[] where id = '8fcfaf66-c864-4b4d-af1e-346df171803b'; -- takshasila
update public.universities set name = 'AMET University (Chennai)' where id = '5e45403d-46ec-46f9-9129-66aee58b8c32'; -- amet
update public.universities set name = 'Joy University', aliases = array['JOY (Chennai)', 'Joy']::text[] where id = 'eabd3635-34ce-472d-b8dc-15332fa3c463'; -- joy-chennai
update public.universities set name = 'Chaitanya University' where id = '74b9ff77-3f49-448b-9ee9-6dd6f93a9a9e'; -- cdu
update public.universities set name = 'Aurora University' where id = '45dd71da-5e29-4493-a0ed-28a0062ca5d0'; -- aurora
update public.universities set name = 'Ajeenkya DY Patil University' where id = '41fe1b01-221d-45b1-8a5b-b5f042b9c6bb'; -- adypu
update public.universities set name = 'Sanjay Ghodawat University' where id = '7d5b0424-4861-409f-91fe-836ba434ef76'; -- sgu
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', 'd34acb57-b515-4a36-9060-9ba811190c4b', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'Yenepoya Mangelore', 'to', 'Yenepoya Mangalore Campus', 'code', 'yenepoya')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '5ffcd0a3-e5c5-4da3-9db5-0ef2c6e46434', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'Chalapathy', 'to', 'Chalapathi(CITY)', 'code', 'chalapathy')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '8bdfd6c3-1d8f-4238-baf4-3bbec045b99f', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'Annamacharya', 'to', 'Annamacharya University', 'code', 'annamacharya')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', 'fd0c0546-e2c7-4e30-94d6-86d4d0567385', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'VGU', 'to', 'Vivekananda Global University', 'code', 'vgu')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '8fcfaf66-c864-4b4d-af1e-346df171803b', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'Takshashila', 'to', 'Takshashila University', 'code', 'takshasila')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '5e45403d-46ec-46f9-9129-66aee58b8c32', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'AMET', 'to', 'AMET University (Chennai)', 'code', 'amet')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', 'eabd3635-34ce-472d-b8dc-15332fa3c463', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'JOY (Chennai)', 'to', 'Joy University', 'code', 'joy-chennai')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '74b9ff77-3f49-448b-9ee9-6dd6f93a9a9e', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'CDU', 'to', 'Chaitanya University', 'code', 'cdu')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '45dd71da-5e29-4493-a0ed-28a0062ca5d0', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'Aurora', 'to', 'Aurora University', 'code', 'aurora')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '41fe1b01-221d-45b1-8a5b-b5f042b9c6bb', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'ADYPU', 'to', 'Ajeenkya DY Patil University', 'code', 'adypu')));
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '7d5b0424-4861-409f-91fe-836ba434ef76', 'rename', jsonb_build_object('university', jsonb_build_object('change', 'renamed', 'from', 'SGU', 'to', 'Sanjay Ghodawat University', 'code', 'sgu')));
update public.universities set hidden = true where id = '56560028-a281-4afb-9673-289319720c75'; -- chalapathyl
insert into public.audit_log (actor_id, entity, entity_id, action, changes) values (null, 'university', '56560028-a281-4afb-9673-289319720c75', 'hide', jsonb_build_object('university', jsonb_build_object('change', 'hidden', 'name', 'Chalapathyl', 'code', 'chalapathyl')));

-- Yenepoya: the 5 events the sheet names "Bangalore" move to Yenepoya Bangalore Campus.
update public.events set university_id = '961a5ee0-eb56-4aac-a1d1-1604917f07c9'
 where university_id = 'd34acb57-b515-4a36-9060-9ba811190c4b' and id in ('a2a342c3-832f-45d3-b2a2-be90e73cea73', 'a93a186f-4834-426c-86f8-cd5fff22d4c2', 'ea435ed9-7c6b-4293-8f7d-ed950ad1705a', 'f76628b5-3334-4ef3-8220-77673db8a99f', 'f8faf5b2-fa40-4355-a084-c4c89e58dcf1');

-- ── 2. Staff ────────────────────────────────────────────────────────────────
insert into public.boas (id, employee_id, name, designation, whatsapp_e164, email, active) values
  ('89c74dce-1c03-418e-b139-dbe94b8b8f72', null, 'Teja Barla', 'PM', '+919502532525', 'barla.raviteja@nxtwave.co.in', true),
  ('82f4a258-c70c-4f5f-984c-c14425d7b6fc', null, 'Vivek Naik', 'BOA', '+917795030279', 'vivek.parameshwarnaik@nxtwave.co.in', true),
  ('b9789dfe-d247-4679-ae87-a5fa248af594', null, 'Tarun', 'BOA', '+918660370740', 'h.tarun@nxtwave.co.in', true),
  ('b82ce39b-4ee5-4220-bfef-98614aa29a1b', null, 'Karthik Parsa', 'PM', '+919701430854', 'karthik.parsa@nxtwave.co.in', true),
  ('5b34a9a5-5159-4cf7-8861-d3faad9a002a', null, 'Maka Gowthami', 'PMA', '+917416305055', 'maka.gowthami@nxtwave.co.in', true),
  ('a9f7991f-9a23-439a-967b-cda1dda2b667', null, 'Rayi Lokesh', 'BOA', '+918317644056', 'rayi.lokesh@nxtwave.co.in', true),
  ('5f13bdf7-f505-41ed-97cf-7a825b241161', null, 'Tejaswanth Reddy', 'PMA', '+917569315310', 'reddy.tejaswanthreddy@nxtwave.co.in', true),
  ('3387394f-fd44-4fd7-b196-314b38009087', null, 'Veldurthy Manjunath', 'BOA', '+916305789409', 'veldurthy.manjunath@nxtwave.co.in', true),
  ('ad011ea5-d74a-4b9d-9559-a9a8d0698c31', null, 'Sai Sudharshan', 'BOA', '+916302621456', 'dabbiru.saidurgasudarsanpatnaik@nxtwave.co.in', true),
  ('d7a171e9-3483-4fb7-858b-e425857942e2', null, 'Desu Moulika', 'PM', '+919392588610', 'desu.moulika@nxtwave.co.in', true),
  ('0b912395-2944-497c-a497-e23ce5381585', null, 'Minigunthla Bhanu Prakash', 'BOA', '+919014879892', 'minigunthla.bhanuprakash@nxtwave.co.in', true),
  ('7c84bb94-3389-4be8-bb84-73f849cf3380', null, 'Karunakar Reddy', 'PMA', '+919000102005', 'palleti.karunakarreddy@nxtwave.co.in', true),
  ('8ef65f16-7cb7-4b18-9974-b23d3154d0c6', null, 'Kucharlapati Sai Thrishal Varma', 'BOA', '+919392350480', 'kucharlapati.saithrishalvarma@nxtwave.co.in', true),
  ('1b2f2c83-4b03-4c92-b4fa-d58c69531dd4', null, 'Divesh Kumar', 'PM', '+919248708252', 'divesh.kumar@nxtwave.co.in', true),
  ('a8c66219-c93b-4cd2-9e1f-9ad94af8ccbb', null, 'Pankaj', 'BOA', '+917494985538', 'pankaj.k@nxtwave.co.in', true),
  ('99371e7e-a9a9-4be4-8927-000d2e51df62', null, 'Ujjwal', 'BOA', '+917987872405', 'ujjwal.singh@nxtwave.co.in', true),
  ('8931529c-0f35-4b54-95b4-67be4e6b56da', null, 'Pooja Tripathi', 'PM', '+919248708320', 'pooja.tripathi@nxtwave.co.in', true),
  ('f8e9125f-fee9-400f-900e-0908d1218136', null, 'Ankit Upadhyay', 'BOA', '+917819944594', 'ankit.upadhyay@nxtwave.co.in', true),
  ('ab3127d1-6c31-43a4-97f4-e46c4a919934', null, 'Aryan', 'BOA', '+916264427807', 'aryan.tiwari@nxtwave.co.in', true),
  ('9bd9bf63-9f39-48c4-81d7-a37edf6c6437', null, 'Prerna Pawar', 'PM', '+919248703662', 'prerna.pawar@nxtwave.co.in', true),
  ('2ea75981-075d-4cb5-b927-ab9ef6099e03', null, 'Aakash Jain', 'BOA', '+918199899879', 'aakash.jain@nxtwave.co.in', true),
  ('7e164585-07dd-42b1-a320-1c985ef1b064', null, 'Mohd Junaid Ateeq', 'BOA', '+917238036029', 'mohd.junaidateeq@nxtwave.co.in', true),
  ('38374c53-2803-47da-98eb-596e03c0d7d1', null, 'Priyal Bahl', 'PM', '+919248711552', 'priyal.bahl@nxtwave.co.in', true),
  ('35ca63e6-871e-4b36-a99f-03bfda0f99e6', null, 'Narendra Parmar', 'BOA', '+919286597223', 'narendra.parmar@nxtwave.co.in', true),
  ('f1d26578-8372-4a7c-9cd4-cc1c5ecf5bcd', null, 'Somya', 'BOA', '+919870830158', 'somya.a@nxtwave.co.in', true),
  ('8f66a492-212e-4b63-a0fa-3704b628755e', null, 'Jatin Rathore', 'PM', '+919281416293', 'jatin.rathore@nxtwave.co.in', true),
  ('fcb1d957-4fd8-4f35-8306-5800f999270d', null, 'Sourabh Singh', 'BOA', '+919027294807', 'sourabh.singh@nxtwave.co.in', true),
  ('316a047a-c549-4bf5-8d1c-a55de55e22b2', null, 'Gautam Sharma', 'BOA', '+919140750848', 'gautam.sharma@nxtwave.co.in', true),
  ('e55fd245-4ed9-4cd9-920e-f298966f14a4', null, 'Sandeep Chaudhary', 'PM', '+917972019847', 'sandeep.chaudhary@nxtwave.co.in', true),
  ('357aca9c-67ec-42e9-aad5-710fec76d99a', null, 'Aryan', 'BOA', '+919044465559', 'aryan.g@nxtwave.co.in', true),
  ('99eb0f14-390b-46c2-a87a-718d7b51feae', null, 'S Hemanth Kumar', 'BOA', '+919182780304', 's.hemanthkumar@nxtwave.co.in', true),
  ('051ce1bb-9f91-43f7-9cde-a24161f88899', null, 'Manosh Biswas', 'PM', '+919248701411', 'manosh.biswas@nxtwave.co.in', true),
  ('156d5fc7-f0db-41cc-9361-35fe70f11baa', null, 'Ritik Rajak', 'BOA', '+916264594538', 'ritik.rajak@nxtwave.co.in', true),
  ('14883bd6-7e89-4259-997a-ae642d7c2a88', null, 'Shrishti Taneja', 'BOA', '+916266184166', 'shrishti.taneja@nxtwave.co.in', true),
  ('e0f50844-5b01-4a14-9059-c2e54b57bbb0', null, 'Sangeet Banik', 'PM', '+919248708263', 'sangeet.banik@nxtwave.co.in', true),
  ('22fdfbab-dad5-4af9-80a0-b2bf27d5dfc9', null, 'Harshita Patnaik', 'BOA', '+918637274038', 'harshita.patnaik@nxtwave.co.in', true),
  ('856ef62b-be15-4495-b66c-3d11d3adc2a9', null, 'Samenu Shyamsundar', 'BOA', '+919692956546', 'samenu.shyamsundar@nxtwave.co.in', true),
  ('87e887bb-fb23-4ecd-b4c5-6ec02356c283', null, 'Umar Ahammed P', 'PM', '+919248702587', 'umar.ahammed@nxtwave.co.in', true),
  ('2c7abb6a-7827-491a-999d-54484fb2805e', null, 'Krishna Pradsad', 'BOA', '+919345782459', 'krishna.prasadd@nxtwave.co.in', true),
  ('320adc4b-b5ac-4972-8b67-7dc6f925552e', null, 'Jayaudhay Ragav Manavalan', 'BOA', '+919698222200', 'jayauday.ragavmanavalan@nxtwave.co.in', true),
  ('d8b59620-2cb1-4f83-b6ab-3f013aacdb7d', null, 'Amal Sin', 'PM', '+919248701576', 'amal.sin@nxtwave.co.in', true),
  ('f7cefb21-0e5d-4a6e-8cc1-3d3b53d07448', null, 'Nijanthan Krishnamoorthy', 'BOA', '+917200756360', 'nijanthan.krishnamoorthy@nxtwave.co.in', true),
  ('2d073d24-f335-4ed2-be7b-21a69982b6c0', null, 'Nandhini P', 'BOA', '+917639607520', 'nandhini.p@nxtwave.co.in', true),
  ('1015a89c-5eb4-41d5-b886-dc88587310bb', null, 'Amal P Mohan', 'PM', '+919400444264', 'amal.pmohan@nxtwave.co.in', true),
  ('7550253d-241f-4990-b3a0-5ba008089de4', null, 'Dinesh R', 'BOA', '+917094248117', 'dinesh.r@nxtwave.co.in', true),
  ('d994ad2c-87e8-48de-9b01-5fe57c584f05', null, 'Mohamed Farook M', 'BOA', '+919342897282', 'mohamed.farookm@nxtwave.co.in', true),
  ('9904e1ae-73e3-4407-89e5-5555ea5f7bc1', null, 'Harini G', 'BOA', '+918122228360', 'harini.g@nxtwave.co.in', true),
  ('29e09cd3-1ec8-407a-b83a-263a8ea42d07', null, 'Sharatha Shree', 'BOA', '+916383671730', 'k.sharathashree@nxtwave.co.in', true),
  ('36eb8585-1e87-4350-9080-d324a1a0eed8', null, 'Saka Geetha Siva Satya Prasad', 'PM', '+919949172659', 'siva.satyaprasad@nxtwave.co.in', true),
  ('9b0f0da6-239c-471a-b011-3f83d6fe68db', null, 'Hieteish', 'BOA', '+918074177632', 'kencha.hiteish@nxtwave.co.in', true),
  ('b0cb8f68-2f9d-40ff-8cef-d05c0a2dfd4d', null, 'Naveen Kumar', 'BOA', '+918897918774', 'bingi.naveenkumar@nxtwave.co.in', true),
  ('b06af325-b300-40bf-8a50-ae5aa9b73303', null, 'Gayatri Salve', 'PM', '+917841065510', 'gayatri.babansalve@nxtwave.co.in', true),
  ('5cda4553-05a8-4240-b117-36c1c7db79d7', null, 'Asavari Harshal Madiwale', 'BOA', '+918010166967', 'asavari.harshalmadiwale@nxtwave.co.in', true),
  ('18c3e4e8-8bda-4d28-800f-ea4606442993', null, 'Sidhnath Singh Yadav', 'BOA', '+919214572329', 'sidhnath.singhyadav@nxtwave.co.in', true),
  ('e63cbe67-f15f-446e-8a71-b449c67d7941', null, 'Shivani Parashar', 'PM', '+918789805219', 'shivani.parashar@nxtwave.co.in', true),
  ('2735ab48-87b3-4a9a-8342-7a33eeec4bca', null, 'Arya Goswami', 'BOA', '+919309813501', 'arya.rajeshgoswami@nxtwave.co.in', true),
  ('1d039388-40e9-4787-b801-5ba9590e5210', null, 'Sanjeet Singh', 'BOA', '+916266388120', 'sanjeet.singh@nxtwave.co.in', true);

update public.boas set designation = 'PM' where id = '7a413695-01f4-42a3-ab24-1e7b3d353bc5'; -- Kola Pavan Kumar
update public.boas set email = 'uppunuri.ganeshreddy@nxtwave.co.in', active = true where id = 'acd6f090-2cfb-4897-aba1-ba037b9c27e9'; -- Uppunuri Ganesh Reddy
update public.boas set active = true where id = '1308d5c6-9ea5-41c4-b5c8-6847be5ce9f2'; -- Gompa Poojitha

-- Not in the tab → deactivated (no reminders; History and links kept; never deleted).
update public.boas set active = false where active and id in (
  '846c50f6-d426-4b13-bcb4-003ad9d83a90', -- Aditya Etavadekar
  '6581709a-995e-4f87-a2cb-fee09fdb1735', -- Akhilesh Kola
  'ee7a28a7-4870-4494-8cea-d6dc3df71c7d', -- Akshaya C
  '4e8cfe31-2418-495f-83a2-f1d81dc1b63f', -- Amitha Manda
  'b9b2e4bc-bc00-498b-9c34-18461e5ab3b3', -- Anamika Gupta
  'c95f5509-cbfd-475b-b247-6052d7ff46ea', -- Ashwath Narayan VP
  '6dddfc96-2f6f-4808-86cf-8e7e7f118680', -- Harsha V
  '3fc773cd-7107-497b-baf5-3494c473530b', -- Kartik Singh
  '61548b89-0cba-470c-a029-153e2913fab8', -- Kondapalli Nikitha
  '33a515c9-d40e-4ae0-8adb-a7cf0c530771', -- Mathana Rahul
  '8959a942-802a-4546-8f02-2576c73ad23a', -- Nithish Kumar Mandha
  'a0268440-da6b-4c81-a420-beec2f3b258b', -- Nuni Satish Chandra
  '472e9a84-f74a-4a32-bf7a-69629a9b77fc', -- Nymisha
  'b66263e1-5f81-44e1-9136-301954036ba9', -- Pravin R
  '2a228402-45e0-4dfb-bc3a-6fa680b7e032', -- Sarish Nitin Chachare
  '6b1a41e2-3c8b-4776-acce-21a8760ff6d9', -- Sulthana S O
  '6bcb8e30-cc65-4c21-bfc6-fb0f63c62464', -- Tanushree Bhatu Patil
  'f7bd2775-4320-428b-a8c7-dd398181c4dd'  -- Yerrappagari Bayanna
);

-- ── 3. University links ─────────────────────────────────────────────────────
delete from public.university_boas where university_id = 'd34acb57-b515-4a36-9060-9ba811190c4b' and boa_id = 'a31ab4fa-59f7-43a4-a0c2-6649ab24d845' and team_scope = ''; -- yenepoya ✕ Kaushik A
delete from public.university_boas where university_id = 'd34acb57-b515-4a36-9060-9ba811190c4b' and boa_id = '942f8413-4682-4178-b89f-38a83a9ce06b' and team_scope = ''; -- yenepoya ✕ Saragadam Nagendra Venkata Sri Sai Naidu
delete from public.university_boas where university_id = 'd34acb57-b515-4a36-9060-9ba811190c4b' and boa_id = 'b5acf71b-52d6-42b3-9d8c-ab4d9c05157d' and team_scope = ''; -- yenepoya ✕ Srisailachari Kammara
delete from public.university_boas where university_id = '32845c44-6182-49e4-b426-134cc2c7ed62' and boa_id = 'acd6f090-2cfb-4897-aba1-ba037b9c27e9' and team_scope = ''; -- nri ✕ Uppunuri Ganesh Reddy
delete from public.university_boas where university_id = 'ca4738c9-8e45-41a9-8174-3eb38fffbf1b' and boa_id = '1308d5c6-9ea5-41c4-b5c8-6847be5ce9f2' and team_scope = ''; -- mrv ✕ Gompa Poojitha

insert into public.university_boas (university_id, boa_id, role, team_scope, receive_reminders) values
  ('961a5ee0-eb56-4aac-a1d1-1604917f07c9', '38e52dd2-2c36-4198-bc5f-84f17bf77b75', 'primary', '', false),
  ('c5148a31-9567-4df4-8587-9c97e9a1ffd5', '38e52dd2-2c36-4198-bc5f-84f17bf77b75', 'primary', '', false),
  ('961a5ee0-eb56-4aac-a1d1-1604917f07c9', 'a31ab4fa-59f7-43a4-a0c2-6649ab24d845', 'primary', '', false),
  ('961a5ee0-eb56-4aac-a1d1-1604917f07c9', '942f8413-4682-4178-b89f-38a83a9ce06b', 'primary', '', true),
  ('961a5ee0-eb56-4aac-a1d1-1604917f07c9', 'b5acf71b-52d6-42b3-9d8c-ab4d9c05157d', 'backup', '', true),
  ('c5148a31-9567-4df4-8587-9c97e9a1ffd5', '89c74dce-1c03-418e-b139-dbe94b8b8f72', 'primary', '', false),
  ('c5148a31-9567-4df4-8587-9c97e9a1ffd5', '82f4a258-c70c-4f5f-984c-c14425d7b6fc', 'primary', '', true),
  ('c5148a31-9567-4df4-8587-9c97e9a1ffd5', 'b9789dfe-d247-4679-ae87-a5fa248af594', 'backup', '', true),
  ('b3987f81-6b5f-41d9-8252-2125f5a037ea', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('b032213e-ecf0-4f5e-99c3-ae7d04b254e1', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('163ede26-570f-44e4-9cc2-329df7ef81d9', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('12027851-acc1-4680-855d-9b061ab28641', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('2ea7fac3-8a14-491f-8599-3e59c947d366', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('8ee10507-444c-4d32-8dcb-5da3b407d16e', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('1c94106b-d7f2-4a6c-95ff-96b301387125', '8b632708-ff9a-4ff7-8811-3e87448aad5c', 'primary', '', false),
  ('b3987f81-6b5f-41d9-8252-2125f5a037ea', 'b82ce39b-4ee5-4220-bfef-98614aa29a1b', 'primary', '', false),
  ('b032213e-ecf0-4f5e-99c3-ae7d04b254e1', '5b34a9a5-5159-4cf7-8861-d3faad9a002a', 'primary', '', true),
  ('32845c44-6182-49e4-b426-134cc2c7ed62', 'a9f7991f-9a23-439a-967b-cda1dda2b667', 'backup', '', true),
  ('163ede26-570f-44e4-9cc2-329df7ef81d9', '5f13bdf7-f505-41ed-97cf-7a825b241161', 'backup', '', true),
  ('163ede26-570f-44e4-9cc2-329df7ef81d9', '3387394f-fd44-4fd7-b196-314b38009087', 'primary', '', true),
  ('12027851-acc1-4680-855d-9b061ab28641', 'acd6f090-2cfb-4897-aba1-ba037b9c27e9', 'backup', '', true),
  ('12027851-acc1-4680-855d-9b061ab28641', 'ad011ea5-d74a-4b9d-9559-a9a8d0698c31', 'primary', '', true),
  ('2ea7fac3-8a14-491f-8599-3e59c947d366', 'd7a171e9-3483-4fb7-858b-e425857942e2', 'primary', '', false),
  ('2ea7fac3-8a14-491f-8599-3e59c947d366', '0b912395-2944-497c-a497-e23ce5381585', 'primary', '', true),
  ('8ee10507-444c-4d32-8dcb-5da3b407d16e', '7c84bb94-3389-4be8-bb84-73f849cf3380', 'backup', '', true),
  ('8ee10507-444c-4d32-8dcb-5da3b407d16e', '8ef65f16-7cb7-4b18-9974-b23d3154d0c6', 'primary', '', true),
  ('db613760-a460-43e3-bf27-26c840727dff', 'b28b11bd-097b-41d5-a64f-5e4c8d9c4d21', 'primary', '', false),
  ('03af48e3-0f23-499e-a72a-350a70875d67', 'b28b11bd-097b-41d5-a64f-5e4c8d9c4d21', 'primary', '', false),
  ('28ae65b0-80a3-4c52-af62-490f27de3690', 'b28b11bd-097b-41d5-a64f-5e4c8d9c4d21', 'primary', '', false),
  ('22442293-162f-4180-9052-9435c57c1da9', 'b28b11bd-097b-41d5-a64f-5e4c8d9c4d21', 'primary', '', false),
  ('db613760-a460-43e3-bf27-26c840727dff', '1b2f2c83-4b03-4c92-b4fa-d58c69531dd4', 'primary', '', false),
  ('db613760-a460-43e3-bf27-26c840727dff', 'a8c66219-c93b-4cd2-9e1f-9ad94af8ccbb', 'primary', '', true),
  ('db613760-a460-43e3-bf27-26c840727dff', '99371e7e-a9a9-4be4-8927-000d2e51df62', 'backup', '', true),
  ('03af48e3-0f23-499e-a72a-350a70875d67', '8931529c-0f35-4b54-95b4-67be4e6b56da', 'primary', '', false),
  ('03af48e3-0f23-499e-a72a-350a70875d67', 'f8e9125f-fee9-400f-900e-0908d1218136', 'primary', '', true),
  ('03af48e3-0f23-499e-a72a-350a70875d67', 'ab3127d1-6c31-43a4-97f4-e46c4a919934', 'backup', '', true),
  ('28ae65b0-80a3-4c52-af62-490f27de3690', '9bd9bf63-9f39-48c4-81d7-a37edf6c6437', 'primary', '', false),
  ('28ae65b0-80a3-4c52-af62-490f27de3690', '2ea75981-075d-4cb5-b927-ab9ef6099e03', 'primary', '', true),
  ('28ae65b0-80a3-4c52-af62-490f27de3690', '7e164585-07dd-42b1-a320-1c985ef1b064', 'backup', '', true),
  ('22442293-162f-4180-9052-9435c57c1da9', '38374c53-2803-47da-98eb-596e03c0d7d1', 'primary', '', false),
  ('22442293-162f-4180-9052-9435c57c1da9', '35ca63e6-871e-4b36-a99f-03bfda0f99e6', 'primary', '', true),
  ('22442293-162f-4180-9052-9435c57c1da9', 'f1d26578-8372-4a7c-9cd4-cc1c5ecf5bcd', 'backup', '', true),
  ('a2af339c-23c9-4788-8a1f-856642d7be24', '0a00fa87-1213-45fe-8cfc-47f1780e1af8', 'primary', '', false),
  ('5a6196fb-03d4-4e67-97f7-ee7679514475', '0a00fa87-1213-45fe-8cfc-47f1780e1af8', 'primary', '', false),
  ('8ecbf0c3-07f8-4f5a-8db6-146f8ef9b23a', '0a00fa87-1213-45fe-8cfc-47f1780e1af8', 'primary', '', false),
  ('4d6e9559-8846-40eb-b0b4-ab6cd5caa134', '0a00fa87-1213-45fe-8cfc-47f1780e1af8', 'primary', '', false),
  ('a2af339c-23c9-4788-8a1f-856642d7be24', '8f66a492-212e-4b63-a0fa-3704b628755e', 'primary', '', false),
  ('a2af339c-23c9-4788-8a1f-856642d7be24', 'fcb1d957-4fd8-4f35-8306-5800f999270d', 'primary', '', true),
  ('a2af339c-23c9-4788-8a1f-856642d7be24', '316a047a-c549-4bf5-8d1c-a55de55e22b2', 'backup', '', true),
  ('5a6196fb-03d4-4e67-97f7-ee7679514475', 'e55fd245-4ed9-4cd9-920e-f298966f14a4', 'primary', '', false),
  ('5a6196fb-03d4-4e67-97f7-ee7679514475', '357aca9c-67ec-42e9-aad5-710fec76d99a', 'primary', '', true),
  ('5a6196fb-03d4-4e67-97f7-ee7679514475', '99eb0f14-390b-46c2-a87a-718d7b51feae', 'backup', '', true),
  ('acf67cfe-adee-4a86-86c5-a0b2c5300a27', '8c40831b-0232-42f7-b72e-5afb20553d8a', 'primary', '', false),
  ('acf67cfe-adee-4a86-86c5-a0b2c5300a27', '051ce1bb-9f91-43f7-9cde-a24161f88899', 'primary', '', false),
  ('acf67cfe-adee-4a86-86c5-a0b2c5300a27', '156d5fc7-f0db-41cc-9361-35fe70f11baa', 'primary', '', true),
  ('acf67cfe-adee-4a86-86c5-a0b2c5300a27', '14883bd6-7e89-4259-997a-ae642d7c2a88', 'backup', '', true),
  ('1c94106b-d7f2-4a6c-95ff-96b301387125', 'e0f50844-5b01-4a14-9059-c2e54b57bbb0', 'primary', '', false),
  ('1c94106b-d7f2-4a6c-95ff-96b301387125', '22fdfbab-dad5-4af9-80a0-b2bf27d5dfc9', 'primary', '', true),
  ('1c94106b-d7f2-4a6c-95ff-96b301387125', '856ef62b-be15-4495-b66c-3d11d3adc2a9', 'backup', '', true),
  ('9e0dc205-bc0b-4e21-9acc-e74f2a9b82fd', 'ca75ca66-80a3-4bc4-8bfd-e0a667176f70', 'primary', '', false),
  ('77eb6197-8b85-4d06-abfd-e4fd9b145ab7', 'ca75ca66-80a3-4bc4-8bfd-e0a667176f70', 'primary', '', false),
  ('bd5cf85b-b40f-4bf6-9b4c-49ba7d6b4451', 'ca75ca66-80a3-4bc4-8bfd-e0a667176f70', 'primary', '', false),
  ('e3d663ee-9037-44db-a06e-65b68e447d2e', 'ca75ca66-80a3-4bc4-8bfd-e0a667176f70', 'primary', '', false),
  ('9e0dc205-bc0b-4e21-9acc-e74f2a9b82fd', '87e887bb-fb23-4ecd-b4c5-6ec02356c283', 'primary', '', false),
  ('9e0dc205-bc0b-4e21-9acc-e74f2a9b82fd', '2c7abb6a-7827-491a-999d-54484fb2805e', 'primary', '', true),
  ('9e0dc205-bc0b-4e21-9acc-e74f2a9b82fd', '320adc4b-b5ac-4972-8b67-7dc6f925552e', 'backup', '', true),
  ('8fcfaf66-c864-4b4d-af1e-346df171803b', 'd8b59620-2cb1-4f83-b6ab-3f013aacdb7d', 'primary', '', false),
  ('77eb6197-8b85-4d06-abfd-e4fd9b145ab7', 'f7cefb21-0e5d-4a6e-8cc1-3d3b53d07448', 'primary', '', true),
  ('77eb6197-8b85-4d06-abfd-e4fd9b145ab7', '2d073d24-f335-4ed2-be7b-21a69982b6c0', 'backup', '', true),
  ('bd5cf85b-b40f-4bf6-9b4c-49ba7d6b4451', '1015a89c-5eb4-41d5-b886-dc88587310bb', 'primary', '', false),
  ('bd5cf85b-b40f-4bf6-9b4c-49ba7d6b4451', '7550253d-241f-4990-b3a0-5ba008089de4', 'primary', '', true),
  ('bd5cf85b-b40f-4bf6-9b4c-49ba7d6b4451', 'd994ad2c-87e8-48de-9b01-5fe57c584f05', 'backup', '', true),
  ('e3d663ee-9037-44db-a06e-65b68e447d2e', '9904e1ae-73e3-4407-89e5-5555ea5f7bc1', 'primary', '', true),
  ('e3d663ee-9037-44db-a06e-65b68e447d2e', '29e09cd3-1ec8-407a-b83a-263a8ea42d07', 'backup', '', true),
  ('7efd39f6-ced6-4f9e-a6f9-b426cdc325e8', '3fcb4ffc-002f-4e4a-8bf0-74df8c8fa375', 'primary', '', false),
  ('7efd39f6-ced6-4f9e-a6f9-b426cdc325e8', 'c5449279-8928-4066-8a00-3b694ee45458', 'primary', '', false),
  ('7efd39f6-ced6-4f9e-a6f9-b426cdc325e8', '1308d5c6-9ea5-41c4-b5c8-6847be5ce9f2', 'primary', '', true),
  ('7efd39f6-ced6-4f9e-a6f9-b426cdc325e8', '8ce3ea4a-c77d-47c1-8567-3160c3b1be2b', 'backup', '', true),
  ('e43e441c-eb9f-4e5a-b72e-ea87e1c98d21', '36eb8585-1e87-4350-9080-d324a1a0eed8', 'primary', '', false),
  ('e43e441c-eb9f-4e5a-b72e-ea87e1c98d21', '9b0f0da6-239c-471a-b011-3f83d6fe68db', 'primary', '', true),
  ('e43e441c-eb9f-4e5a-b72e-ea87e1c98d21', 'b0cb8f68-2f9d-40ff-8cef-d05c0a2dfd4d', 'backup', '', true),
  ('8ecbf0c3-07f8-4f5a-8db6-146f8ef9b23a', 'b06af325-b300-40bf-8a50-ae5aa9b73303', 'primary', '', false),
  ('8ecbf0c3-07f8-4f5a-8db6-146f8ef9b23a', '5cda4553-05a8-4240-b117-36c1c7db79d7', 'primary', '', true),
  ('8ecbf0c3-07f8-4f5a-8db6-146f8ef9b23a', '18c3e4e8-8bda-4d28-800f-ea4606442993', 'backup', '', true),
  ('4d6e9559-8846-40eb-b0b4-ab6cd5caa134', 'e63cbe67-f15f-446e-8a71-b449c67d7941', 'primary', '', false),
  ('4d6e9559-8846-40eb-b0b4-ab6cd5caa134', '2735ab48-87b3-4a9a-8342-7a33eeec4bca', 'primary', '', true),
  ('4d6e9559-8846-40eb-b0b4-ab6cd5caa134', '1d039388-40e9-4787-b801-5ba9590e5210', 'backup', '', true);
