-- Satellite sites as a kind of client. A Satellite is a faceless content site another Moburst tool (Satellites) manages;
-- Socialytics plans and writes its posts like any client's and hands them back. This is the groundwork only: the link from
-- a client to its site, the site's settings, what a person decided about each post and what each post came to, the two
-- settings that keep spend off until a person approves it, and the two new scheduled job kinds.
--
--   clients.satellite_site_id   the Satellites site id; null for a client that is not a Satellite site; one client per site
--   satellite_sites             one row per linked site: domain, platforms, posts per week, review, pause, callback, setup state
--   satellite_post_reviews      one decision (approved or rejected) per post, with the copy it was made on
--   satellite_post_results      one outcome (posted, failed or skipped) per post, as Satellites reported it
--   app_settings                satellite_spend_approved = 'false' (spend off) and satellite_caps (sites, posts per week, platforms)
--   scheduled_jobs              kinds satellite_setup and satellite_pack; one open satellite_setup job per client. A
--                               satellite_pack job dedupes per plan through its dedupe_key (satellite_pack:<plan id>), so
--                               two weeks can each have one open.
--
-- Staff read the three tables; only the service role writes them, and an OAuth session (the Claude connector) never does.
-- Additive, and safe to run twice.

alter table public.clients add column if not exists satellite_site_id integer;
create unique index if not exists clients_satellite_site_id_key
  on public.clients (satellite_site_id) where satellite_site_id is not null;

create table if not exists public.satellite_sites (
  client_id uuid primary key references public.clients(id) on delete cascade,
  site_id integer not null unique,
  domain text not null,
  platforms text[] not null default '{}',
  posts_per_week smallint not null default 3 check (posts_per_week between 1 and 14),
  review_required boolean not null default true,
  paused boolean not null default false,
  callback_url text check (callback_url is null or callback_url like 'https://%'),
  callback_key_hash text,
  setup_status text not null default 'queued' check (setup_status in ('queued', 'running', 'ready', 'failed')),
  setup_error text,
  setup_at timestamptz,
  linked_by uuid not null,
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.satellite_post_reviews (
  client_id uuid not null references public.clients(id) on delete cascade,
  post_id uuid primary key references public.calendar_posts(id) on delete cascade,
  decision text not null check (decision in ('approved', 'rejected')),
  note text,
  iteration_id uuid,
  copy_at timestamptz not null,
  decided_at timestamptz not null default now()
);

create table if not exists public.satellite_post_results (
  post_id uuid primary key references public.calendar_posts(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  status text not null check (status in ('posted', 'failed', 'skipped')),
  post_url text,
  error text,
  posted_at timestamptz,
  reported_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array['satellite_sites', 'satellite_post_reviews', 'satellite_post_results'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', 'Staff can read ' || t, t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_moburst_staff())', 'Staff can read ' || t, t);
  end loop;
end $$;

drop policy if exists "OAuth sessions cannot insert" on public.satellite_sites;
create policy "OAuth sessions cannot insert" on public.satellite_sites as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.satellite_sites;
create policy "OAuth sessions cannot update" on public.satellite_sites as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.satellite_sites;
create policy "OAuth sessions cannot delete" on public.satellite_sites as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.satellite_post_reviews;
create policy "OAuth sessions cannot insert" on public.satellite_post_reviews as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.satellite_post_reviews;
create policy "OAuth sessions cannot update" on public.satellite_post_reviews as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.satellite_post_reviews;
create policy "OAuth sessions cannot delete" on public.satellite_post_reviews as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.satellite_post_results;
create policy "OAuth sessions cannot insert" on public.satellite_post_results as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.satellite_post_results;
create policy "OAuth sessions cannot update" on public.satellite_post_results as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.satellite_post_results;
create policy "OAuth sessions cannot delete" on public.satellite_post_results as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));

-- Spend starts off, and the caps start at ten sites, five posts a week each and four platforms each. A value a person
-- has changed is kept on a rerun.
insert into public.app_settings (key, value) values ('satellite_spend_approved', 'false') on conflict (key) do nothing;
insert into public.app_settings (key, value) values ('satellite_caps', '{"sites":10,"posts_per_week":5,"platforms":4}') on conflict (key) do nothing;

-- The two new job kinds, added to the kinds the check allows now (read from the live constraint, so a kind an earlier
-- migration added is never dropped; the method of 20261130090000_thought_leadership.sql).
do $$
declare
  v_def text;
  v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.scheduled_jobs'::regclass and conname = 'scheduled_jobs_kind_check';
  select array_agg(distinct k order by k) into v_kinds from (
    select m[1] as k from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') as m
    union
    select btrim(e) from unnest(string_to_array(substring(coalesce(v_def, '') from '\{([a-z_,]*)\}'), ',')) as e
  ) kinds where k ~ '^[a-z_]+$';
  v_kinds := array(select distinct k from unnest(coalesce(v_kinds, '{}'::text[]) || array['satellite_setup', 'satellite_pack']) as k order by k);
  alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
  execute format('alter table public.scheduled_jobs add constraint scheduled_jobs_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

-- One open setup job per client, so a double click never starts two paid setups. Pack jobs are not limited per client:
-- each week's plan has its own, kept apart by its dedupe_key.
create unique index if not exists scheduled_jobs_one_open_satellite_setup
  on public.scheduled_jobs (client_id)
  where kind = 'satellite_setup' and status in ('queued', 'running');
