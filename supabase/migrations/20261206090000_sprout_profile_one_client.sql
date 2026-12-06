-- One Sprout account belongs to one client (owner, 2 Dec 2026).
--
-- QA 2 Dec 2026, F1-10: Client setup's Sprout accounts list offered every
-- account on the agency's Sprout account, including one another client
-- already held, and saving it gave the account to both clients. Both then
-- read its numbers into their analytics and reports and could publish to it.
-- sprout_profiles was unique only by (client_id, sprout_profile_id).
--
-- An account is held by a client while its row is in use (is_active not
-- false; a parked row a person added back is in use) or parked by the
-- one-account-per-network rule (is_active false, parked_at set: a parked row
-- stays the client's, _shared/lifecycle/accounts.ts). A row a person switched
-- off (is_active false, no parked_at) holds nothing.
--
-- Archiving a client leaves its sprout_profiles rows as they are, so an
-- archived client could otherwise keep an account from a live one. Each row
-- carries client_live (its client is neither archived nor a demo copy),
-- written from clients by the trigger below and kept up to date when a client
-- is archived or brought back. An archived client's accounts are free for a
-- live client; bringing it back is refused while another client uses one of
-- them, as bringing back a client whose brand is already a client is
-- (20261202100000_clients_one_per_brand.sql).
--
-- The unique index is the rule under two saves at once; the trigger answers
-- first with a plain reason naming the client that holds the account. Safe to
-- run twice.

alter table public.sprout_profiles add column if not exists client_live boolean not null default true;
comment on column public.sprout_profiles.client_live is
  'The row''s client is neither archived nor a demo copy. Written from clients by trigger; used by the one-client rule (sprout_profiles_one_client).';

-- Rows written before the trigger existed.
update public.sprout_profiles sp
   set client_live = (c.archived_at is null and c.demo_job_id is null)
  from public.clients c
 where c.id = sp.client_id
   and sp.client_live is distinct from (c.archived_at is null and c.demo_job_id is null);

create or replace function public.sprout_profiles_one_client()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_holder text;
begin
  -- Read from the client, never from what the write says.
  select (c.archived_at is null and c.demo_job_id is null) into new.client_live from public.clients c where c.id = new.client_id;
  new.client_live := coalesce(new.client_live, false);
  if not new.client_live or (new.is_active is false and new.parked_at is null) then return new; end if;
  -- Two saves of one account at once see each other.
  perform pg_advisory_xact_lock(hashtextextended('sprout_profile_one_client:' || new.sprout_profile_id::text, 0));
  select c.name into v_holder
    from public.sprout_profiles sp join public.clients c on c.id = sp.client_id
   where sp.sprout_profile_id = new.sprout_profile_id
     and sp.client_id <> new.client_id
     and sp.client_live
     and (sp.is_active is not false or sp.parked_at is not null)
   limit 1;
  if found then
    raise exception 'The Sprout account "%" is already used by %.',
      coalesce(nullif(btrim(new.profile_name), ''), nullif(btrim(new.native_name), ''), new.sprout_profile_id::text), v_holder
      using errcode = 'unique_violation';
  end if;
  return new;
end $$;

drop trigger if exists sprout_profiles_one_client on public.sprout_profiles;
create trigger sprout_profiles_one_client before insert or update of client_id, sprout_profile_id, is_active, parked_at, client_live on public.sprout_profiles
  for each row execute function public.sprout_profiles_one_client();

drop index if exists public.sprout_profiles_one_client;
create unique index sprout_profiles_one_client on public.sprout_profiles (sprout_profile_id)
  where client_live and (is_active is not false or parked_at is not null);

-- A client archived, brought back, or made or unmade a demo copy: its rows follow (the trigger above checks each).
create or replace function public.sprout_profiles_follow_client()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.sprout_profiles
     set client_live = (new.archived_at is null and new.demo_job_id is null)
   where client_id = new.id
     and client_live is distinct from (new.archived_at is null and new.demo_job_id is null);
  return new;
end $$;

drop trigger if exists sprout_profiles_follow_client on public.clients;
create trigger sprout_profiles_follow_client after update of archived_at, demo_job_id on public.clients
  for each row execute function public.sprout_profiles_follow_client();

revoke all on function public.sprout_profiles_one_client() from public, anon, authenticated;
revoke all on function public.sprout_profiles_follow_client() from public, anon, authenticated;
