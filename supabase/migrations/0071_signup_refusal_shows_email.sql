-- 0071 signup_refusal_shows_email — diagnostic only (2026-12-11).
-- Since 10 Dec 17:45 IST every NEW sign-up is refused by handle_new_user with "Access denied: only @nxtwave.co.in
-- accounts are allowed", even for addresses the rule accepts. Supabase does not log the email of a refused
-- sign-up, so the refusal message now also says what the database received: auth.users.email and the email
-- inside Google's profile data (raw_user_meta_data). The rule itself is unchanged.

create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_domain text;
  v_email  text := lower(new.email);
  v_level  text;
  v_boa_id uuid;
begin
  select allowed_domain into v_domain from app_settings where id = 1;
  if v_email is null or v_email !~ ('@' || replace(v_domain, '.', '\.') || '$') then
    raise exception 'Access denied: only @% accounts are allowed (received email: %; profile email: %; provider: %)',
      v_domain,
      coalesce(quote_literal(new.email), 'EMPTY'),
      coalesce(quote_literal(new.raw_user_meta_data->>'email'), 'EMPTY'),
      coalesce(new.raw_app_meta_data->>'provider', 'unknown')
      using errcode = 'insufficient_privilege';
  end if;

  select level into v_level from admin_emails where lower(email) = v_email;
  select id into v_boa_id from boas where lower(email) = v_email limit 1;

  insert into app_users (id, role, boa_id, full_name, email, can_view_admin)
  values (
    new.id,
    case when v_level = 'admin' then 'admin'::user_role else 'boa'::user_role end,
    v_boa_id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    v_email,
    coalesce(v_level = 'viewer', false)
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end $function$;
