-- 0058 inactive_staff_no_board
--
-- An INACTIVE staff record (boas.active = false) gives NO board access. Links are kept.
--
-- my_university_ids() — the "which universities may I use as staff" helper behind every staff
-- row rule (posts read/update, events read/report, proof images + their storage files, tickets,
-- university announcements, same-university staff and links, reminder settings) — now also
-- requires the linked staff record to be active. Before, it only looked at the university link
-- (and its dates), so a deactivated person who signed in still had their whole board.
-- Reactivating the record restores access immediately (nothing is deleted).
--
-- Unchanged: full / read-only admin access (is_admin / has_admin_read), the person's own staff
-- record, own links, own reminders and own report reminders (current_boa_id rules) — those are
-- not board access. Reminders already skip inactive staff (step_recipients checks active).
-- The app (lib/auth.ts + lib/boardAccess.ts) refuses the board pages for inactive staff and the
-- home page explains it.
--
-- Backward compatible (the code before this change just shows an empty board), so the database
-- goes first. Rollback: rollback-0058.sql (restores the previous definition).

create or replace function public.my_university_ids()
returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select ub.university_id
  from university_boas ub
  join app_users au on au.boa_id = ub.boa_id
  join boas b on b.id = ub.boa_id
  where au.id = auth.uid()
    and b.active
    and (ub.effective_from is null or ub.effective_from <= current_date)
    and (ub.effective_to   is null or ub.effective_to   >= current_date)
$$;
