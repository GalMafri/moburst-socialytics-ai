-- One brand is one client, whichever way a client is made.
--
-- Parure (16 Nov 2026, Client setup) and Parure La Plee (30 Nov, Client
-- setup, website typed as "www.parure.appParure La Plee") were one brand made
-- twice: nothing compared a new client with the clients already there. Client
-- setup now checks on screen (src/lib/clientSetupForm.ts existingClient), and
-- the Sprout onboarding matches brands before it creates one; this rule holds
-- for every way a client is made, now and later, and for two saves at once.
--
-- A new active client, or an archived one brought back, may not share an
-- active client's name (case and spacing aside) or website (host without www
-- and path, as client_site_key reads it). Demo clients are left out both ways.
-- A client changing its own details is never refused.

create or replace function public.client_name_key(p_name text)
returns text
language sql immutable as $$
  select nullif(lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')), '')
$$;

-- The same reading as client setup's: null for anything that is not a web address.
create or replace function public.client_site_key(p_website text)
returns text
language plpgsql immutable as $$
declare
  v text := lower(btrim(coalesce(p_website, '')));
  v_host text;
  v_path text := '';
begin
  if v = '' or v ~ '\s' then return null; end if;
  if v ~ '^[a-z][a-z0-9+.-]*://' then
    if v !~ '^https?://' then return null; end if;
    v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', '');
  end if;
  v := regexp_replace(v, '[?#].*$', '');
  v_host := regexp_replace(split_part(v, '/', 1), ':[0-9]+$', '');
  if position('/' in v) > 0 then v_path := substr(v, position('/' in v)); end if;
  v_host := regexp_replace(v_host, '^www\.', '');
  if v_host !~ '^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$' then return null; end if;
  v_path := regexp_replace(v_path, '/+', '/', 'g');
  v_path := regexp_replace(v_path, '/+$', '');
  return v_host || v_path;
end $$;

create or replace function public.clients_one_per_brand()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_other text;
begin
  if new.archived_at is not null or new.demo_job_id is not null then return new; end if;
  if tg_op = 'UPDATE' and not (old.archived_at is not null and new.archived_at is null) then return new; end if;
  -- Two saves at once see each other.
  perform pg_advisory_xact_lock(hashtext('clients_one_per_brand'));
  select c.name into v_other
    from public.clients c
   where c.id <> new.id and c.archived_at is null and c.demo_job_id is null
     and (public.client_name_key(c.name) = public.client_name_key(new.name)
          or (public.client_site_key(new.website_url) is not null
              and public.client_site_key(c.website_url) = public.client_site_key(new.website_url)))
   order by c.created_at
   limit 1;
  if found then
    raise exception '% is already a client.', v_other using errcode = 'unique_violation';
  end if;
  return new;
end $$;

drop trigger if exists clients_one_per_brand on public.clients;
create trigger clients_one_per_brand before insert or update of archived_at on public.clients
  for each row execute function public.clients_one_per_brand();

-- As in 20261108130000_sprout_auto_onboarding.sql, and a brand that already is
-- an active client answers so (reason "exists") instead of failing the run.
create or replace function public.sprout_onboard_client(p_name text, p_website text, p_profiles jsonb, p_brand text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids bigint[];
  v_holder uuid;
  v_client uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_website text := nullif(btrim(coalesce(p_website, '')), '');
begin
  if v_name = '' then raise exception 'A client needs a name.'; end if;
  if jsonb_typeof(p_profiles) is distinct from 'array' or jsonb_array_length(p_profiles) = 0 then
    raise exception 'A client from Sprout needs its profiles.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_profiles) e where coalesce(e ->> 'id', '') !~ '^[0-9]+$') then
    raise exception 'Every profile needs its Sprout id.';
  end if;
  select array_agg(distinct (e ->> 'id')::bigint order by (e ->> 'id')::bigint) into v_ids from jsonb_array_elements(p_profiles) e;

  perform pg_advisory_xact_lock(hashtext('sprout_onboard_client'));
  select client_id into v_holder from public.sprout_profiles where sprout_profile_id = any (v_ids) limit 1;
  if found then return jsonb_build_object('created', false, 'reason', 'assigned', 'client_id', v_holder); end if;
  select client_id into v_holder from public.sprout_profile_removals where sprout_profile_id = any (v_ids) limit 1;
  if found then return jsonb_build_object('created', false, 'reason', 'removed', 'client_id', v_holder); end if;
  select c.id into v_holder
    from public.clients c
   where c.archived_at is null and c.demo_job_id is null
     and (public.client_name_key(c.name) = public.client_name_key(v_name)
          or (public.client_site_key(v_website) is not null and public.client_site_key(c.website_url) = public.client_site_key(v_website)))
   order by c.created_at
   limit 1;
  if found then return jsonb_build_object('created', false, 'reason', 'exists', 'client_id', v_holder); end if;

  insert into public.clients (name, website_url, field_sources, origin)
  values (v_name, v_website,
          case when v_website is null then '{}'::jsonb
               else jsonb_build_object('website_url', jsonb_build_object('by', 'lifecycle', 'at', now())) end,
          jsonb_build_object('source', 'sprout', 'brand', coalesce(nullif(btrim(p_brand), ''), v_name), 'profile_ids', to_jsonb(v_ids), 'at', now()))
  returning id into v_client;

  insert into public.sprout_profiles (client_id, sprout_profile_id, profile_name, native_name, network_type, native_link, is_active)
  select v_client, (e ->> 'id')::bigint, coalesce(e ->> 'name', ''), coalesce(e ->> 'native_name', ''), coalesce(e ->> 'network_type', ''),
         coalesce(e ->> 'native_link', ''), true
    from jsonb_array_elements(p_profiles) e
  on conflict (client_id, sprout_profile_id) do nothing;

  return jsonb_build_object('created', true, 'client_id', v_client);
end $$;

revoke all on function public.sprout_onboard_client(text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.sprout_onboard_client(text, text, jsonb, text) to service_role;
