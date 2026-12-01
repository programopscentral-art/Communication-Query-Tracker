-- ============================================================================
-- 0053_dropdown_cleanup.sql — dropdown cleanup + event suggestions after the archive.
--  1. Removed from the dropdowns (the list rows only): Team "Developer Sanjay",
--     Update type "Testing the Software", post Category "For Testing Software".
--     No post or event uses any of them (archived included, checked 2026-12-01),
--     so no record changes. ("Testing the software" is not an event Category value.)
--  2. Event form suggestions (category, subcategory, mode, conducted by, CMA,
--     coverage, Zoho) come from existing events; since 0051 archived every event they
--     were empty. They now read ALL events, archived included — values and counts
--     only, full + read-only admins only — through event_option_values().
-- Rollback: C:\Users\Asus\Documents\PingBoard-backups\rollback-0053.sql
-- ============================================================================

-- remove "Developer Sanjay" from ref_team
do $$ declare n int; begin
  delete from public.ref_team where value = 'Developer Sanjay';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'remove "Developer Sanjay" from ref_team: expected 1 rows, got %', n; end if;
end $$;
-- remove "Testing the Software" from ref_update_type
do $$ declare n int; begin
  delete from public.ref_update_type where value = 'Testing the Software';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'remove "Testing the Software" from ref_update_type: expected 1 rows, got %', n; end if;
end $$;
-- remove "For Testing Software" from ref_category
do $$ declare n int; begin
  delete from public.ref_category where value = 'For Testing Software';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'remove "For Testing Software" from ref_category: expected 1 rows, got %', n; end if;
end $$;

-- Values + counts from every event (archived included); nothing for non-admins.
create function public.event_option_values()
returns table (field text, value text, n integer)
language sql stable security definer set search_path to 'public' as $fn$
  select o.field, o.value, o.n from (
SELECT 'conducted_by'::text AS field,
    btrim(events.conducted_by) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.conducted_by), ''::text) IS NOT NULL
  GROUP BY (btrim(events.conducted_by))
UNION ALL
 SELECT 'cma_assigned'::text AS field,
    btrim(events.cma_assigned) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.cma_assigned), ''::text) IS NOT NULL
  GROUP BY (btrim(events.cma_assigned))
UNION ALL
 SELECT 'category'::text AS field,
    btrim(events.category) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.category), ''::text) IS NOT NULL
  GROUP BY (btrim(events.category))
UNION ALL
 SELECT 'subcategory'::text AS field,
    btrim(events.subcategory) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.subcategory), ''::text) IS NOT NULL
  GROUP BY (btrim(events.subcategory))
UNION ALL
 SELECT 'coverage'::text AS field,
    btrim(events.coverage) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.coverage), ''::text) IS NOT NULL
  GROUP BY (btrim(events.coverage))
UNION ALL
 SELECT 'mode'::text AS field,
    btrim(events.mode) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.mode), ''::text) IS NOT NULL
  GROUP BY (btrim(events.mode))
UNION ALL
 SELECT 'zoho_status'::text AS field,
    btrim(events.zoho_status) AS value,
    count(*)::integer AS n
   FROM events
  WHERE NULLIF(btrim(events.zoho_status), ''::text) IS NOT NULL
  GROUP BY (btrim(events.zoho_status))
  ) o
  where has_admin_read()
$fn$;
revoke all on function public.event_option_values() from public, anon;
grant execute on function public.event_option_values() to authenticated, service_role;

create or replace view public.v_event_options with (security_invoker = on) as
select field, value, n from public.event_option_values();
