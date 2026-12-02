-- Thought leadership: post straight to a person's LinkedIn (2 Dec 2026), with
-- the LinkedAI developer app (the owner's decision: the same app the old hub
-- used). Code: supabase/functions/_shared/linkedin/, the thought-leadership
-- actions linkedin.status, linkedin.connect, linkedin.disconnect and
-- piece.post_linkedin, and the linkedin-auth function (LinkedIn's callback).
--
--   1. tl_linkedin_connections: a person's connected LinkedIn member, until
--      when the token works, and the last refused sign-in. No token.
--   2. tl_linkedin_pending: sign-ins under way (state, who started them, the
--      app address to return to). Single use, 15 minutes.
--   3. tl_linkedin_posts: one post intent per piece, written before LinkedIn
--      is called, so a retry never posts twice.
--   4. The member's access token in Vault, saved, read and cleared only by the
--      service role (tl_linkedin_token_save / _read / _clear); removing a
--      connection, or the person, takes the token with it.
--
-- All three tables are for the server only: no browser role may read or write
-- them (the screens ask linkedin.status, which never carries a token). They
-- still carry the three restrictive "OAuth sessions cannot ..." policies, as
-- every table with row level security does. Additive and safe to run again.

-- ── 1. The connection ───────────────────────────────────────────────────────

create table if not exists public.tl_linkedin_connections (
  person_id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  member_id text,
  member_urn text check (member_urn is null or member_urn ~ '^urn:li:person:[A-Za-z0-9_-]+$'),
  member_name text,
  scope text,
  expires_at timestamptz,
  connected_by uuid,
  connected_at timestamptz,
  refused_reason text,
  refused_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
comment on table public.tl_linkedin_connections is 'A thought leadership person''s connected LinkedIn member (the LinkedAI app): who signed in (member_urn, the author of their posts), until when the token works (expires_at; LinkedIn issues 60 days), and the last refused sign-in (refused_reason wrong_account: the member was not the person). The token is in Vault (tl_linkedin_token_read). Service role only.';

-- ── 2. Sign-ins under way ───────────────────────────────────────────────────

create table if not exists public.tl_linkedin_pending (
  state text primary key check (char_length(state) >= 32),
  person_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid,
  return_origin text,
  started_at timestamptz not null default now(),
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
create index if not exists tl_linkedin_pending_started on public.tl_linkedin_pending (started_at);
comment on table public.tl_linkedin_pending is 'A LinkedIn sign-in under way: its state (deleted when LinkedIn sends the browser back, used or not), the person it is for, who started it and the app address to return to. Good for 15 minutes. Service role only.';

-- ── 3. One post per piece ───────────────────────────────────────────────────

create table if not exists public.tl_linkedin_posts (
  piece_id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  person_id uuid not null,
  version_id uuid,
  member_urn text,
  status text not null check (status in ('posting', 'posted', 'failed', 'unknown')),
  image_urn text,
  post_urn text,
  post_url text,
  reason text,
  started_by uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (piece_id, client_id) references public.tl_pieces(id, client_id) on delete cascade
);
create index if not exists tl_linkedin_posts_person on public.tl_linkedin_posts (person_id, status);
comment on table public.tl_linkedin_posts is 'The post of a thought leadership piece to LinkedIn, one per piece, written before LinkedIn is called. posting: under way; posted: on LinkedIn (post_urn, post_url); failed: LinkedIn refused it, nothing was posted, it may be tried again; unknown: the answer was lost, so it may be on LinkedIn and is never sent again on its own. Service role only.';

-- ── Access: the server only ─────────────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['tl_linkedin_connections', 'tl_linkedin_pending', 'tl_linkedin_posts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

drop policy if exists "OAuth sessions cannot insert" on public.tl_linkedin_connections;
create policy "OAuth sessions cannot insert" on public.tl_linkedin_connections as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_linkedin_connections;
create policy "OAuth sessions cannot update" on public.tl_linkedin_connections as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_linkedin_connections;
create policy "OAuth sessions cannot delete" on public.tl_linkedin_connections as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_linkedin_pending;
create policy "OAuth sessions cannot insert" on public.tl_linkedin_pending as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_linkedin_pending;
create policy "OAuth sessions cannot update" on public.tl_linkedin_pending as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_linkedin_pending;
create policy "OAuth sessions cannot delete" on public.tl_linkedin_pending as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_linkedin_posts;
create policy "OAuth sessions cannot insert" on public.tl_linkedin_posts as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_linkedin_posts;
create policy "OAuth sessions cannot update" on public.tl_linkedin_posts as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_linkedin_posts;
create policy "OAuth sessions cannot delete" on public.tl_linkedin_posts as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));

-- ── 4. The token, in Vault ──────────────────────────────────────────────────

-- One Vault secret per person, socialytics_tl_linkedin_<person id>. Only the
-- service role may execute these; the check inside each is a second lock
-- behind the grants.
create or replace function public.tl_linkedin_token_save(p_person uuid, p_token text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server can store a LinkedIn sign-in.' using errcode = '42501';
  end if;
  if p_person is null or btrim(coalesce(p_token, '')) = '' then
    raise exception 'There is no LinkedIn sign-in to store.' using errcode = '22023';
  end if;
  select id into v_id from vault.secrets where name = 'socialytics_tl_linkedin_' || p_person::text;
  if v_id is null then
    perform vault.create_secret(p_token, 'socialytics_tl_linkedin_' || p_person::text, 'LinkedIn member token of a Socialytics thought leadership person (LinkedAI app), for posting');
  else
    perform vault.update_secret(v_id, p_token);
  end if;
end $$;

create or replace function public.tl_linkedin_token_read(p_person uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_token text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server can read a LinkedIn sign-in.' using errcode = '42501';
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'socialytics_tl_linkedin_' || p_person::text;
  return v_token;
end $$;

create or replace function public.tl_linkedin_token_clear(p_person uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server can remove a LinkedIn sign-in.' using errcode = '42501';
  end if;
  delete from vault.secrets where name = 'socialytics_tl_linkedin_' || p_person::text;
end $$;

revoke all on function public.tl_linkedin_token_save(uuid, text) from public, anon, authenticated;
revoke all on function public.tl_linkedin_token_read(uuid) from public, anon, authenticated;
revoke all on function public.tl_linkedin_token_clear(uuid) from public, anon, authenticated;
grant execute on function public.tl_linkedin_token_save(uuid, text) to service_role;
grant execute on function public.tl_linkedin_token_read(uuid) to service_role;
grant execute on function public.tl_linkedin_token_clear(uuid) to service_role;

-- A connection removed (disconnect, or its person deleted) takes its token.
create or replace function public.tl_linkedin_connection_gone()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from vault.secrets where name = 'socialytics_tl_linkedin_' || old.person_id::text;
  return old;
end $$;
revoke all on function public.tl_linkedin_connection_gone() from public, anon, authenticated;

drop trigger if exists tl_linkedin_connection_gone on public.tl_linkedin_connections;
create trigger tl_linkedin_connection_gone after delete on public.tl_linkedin_connections
  for each row execute function public.tl_linkedin_connection_gone();
