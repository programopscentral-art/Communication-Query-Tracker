-- 0056 employee_id_optional
--
-- Employee ID becomes OPTIONAL for staff (boas.employee_id).
--  • NOT NULL is dropped: a staff record may have no Employee ID (stored as NULL).
--  • It stays UNIQUE when filled in: the existing unique index boas_employee_id_key is kept;
--    Postgres treats NULLs as distinct, so any number of staff may have no ID.
--  • A blank / spaces-only value is refused (boas_employee_id_not_blank), so "no ID" is always
--    NULL and two blanks can never collide on the unique index. The app sends NULL for an empty field.
--  • Existing Employee IDs are not touched (all 88 were filled, none blank, on 2026-12-02).
--
-- Who relies on it (checked 2026-12-02): no database function or trigger; the views
-- v_staff_activity and v_recent_activity only display it (NULL shows as empty).
-- Staff matching (sign-in auto-link 0015, handle_new_user) uses EMAIL, not the ID.
-- scripts/import-staff.mjs (not to be run — staff are managed in-app) upserts ON CONFLICT
-- (employee_id); that still works because the unique index stays.
--
-- Backward compatible: the code before this change always sends an ID, so the database can
-- go first. Rollback: rollback-0056.sql (refuses while any staff record has no ID).

alter table public.boas alter column employee_id drop not null;

alter table public.boas
  add constraint boas_employee_id_not_blank check (employee_id is null or btrim(employee_id) <> '');

comment on column public.boas.employee_id is
  'Optional (0056). Unique when filled in; NULL = no Employee ID. Never blank.';
