-- Thought leadership, release 1: the tables, the switches and the job kinds
-- (30 Nov 2026). Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md,
-- sections 7, 8 and 10 (approved by Lital on 29 Nov).
--
-- A client's people (executives, or anyone the client writes for) get
-- LinkedIn posts and articles in their own voice, resting on proof a reader
-- can open.
--
--   1. Two switches on clients, thought_leadership_enabled and
--      tl_spend_allowed, that only an admin can turn (a trigger), and the
--      global spend switch tl_spend_approved in app_settings, off.
--   2. tl_visible(client) for the read policies, and
--      user_can_access_client(user, client) for the server, which acts for
--      the person who added someone.
--   3. The tables: people, their link history, their posts, reads, proof,
--      pieces, piece versions and signals. Every row carries its client, and
--      composite keys keep each row under the client of the row it hangs off.
--   4. Access: the company (when its switch is on) and staff read; only the
--      service role writes; reads with their dollars and the link history
--      are staff only. OAuth
--      sessions and demo rows are kept out as on the other client tables.
--   5. Seven job kinds, one open job each (open: queued or running), and the
--      two enqueuers for the weekly plan and the drafting sweep, for the
--      service role only.
--
-- Nothing here schedules a job or starts paid work: no cron calls the
-- enqueuers in this release, and spend is off at both levels. Everything is
-- additive and this file can be run twice.

-- ── 1. The switches ─────────────────────────────────────────────────────────

alter table public.clients add column if not exists thought_leadership_enabled boolean not null default false;
alter table public.clients add column if not exists tl_spend_allowed boolean not null default false;
comment on column public.clients.thought_leadership_enabled is 'Whether the company''s users see the Thought leadership tab. Staff always see it. Only an admin changes it (trigger clients_tl_admin_only).';
comment on column public.clients.tl_spend_allowed is 'Whether thought leadership paid calls may run for this client (with app_settings tl_spend_approved also true). Only an admin changes it (trigger clients_tl_admin_only).';

-- The clients policies let any staff member insert and update the row, so the
-- two switches are guarded here. A session with no signed-in user (the service
-- role, the Lovable agent's SQL, cron, migrations) is let through.
create or replace function public.clients_tl_admin_only()
returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    if new.thought_leadership_enabled or new.tl_spend_allowed then
      raise exception 'Only an admin can turn on thought leadership or its spend' using errcode = '42501';
    end if;
  elsif new.thought_leadership_enabled is distinct from old.thought_leadership_enabled
     or new.tl_spend_allowed is distinct from old.tl_spend_allowed then
    raise exception 'Only an admin can change thought leadership or its spend' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.clients_tl_admin_only() from public, anon, authenticated;

drop trigger if exists clients_tl_admin_only on public.clients;
create trigger clients_tl_admin_only before insert or update on public.clients
  for each row execute function public.clients_tl_admin_only();

-- The global spend switch, off until Lital's yes. Admin only, like every
-- other setting (the existing app_settings policies).
insert into public.app_settings (key, value) values ('tl_spend_approved', 'false') on conflict (key) do nothing;

-- ── 2. Who may see and act ──────────────────────────────────────────────────

-- A thought leadership row is visible to whoever can reach its client, when
-- that person is staff or the client's switch is on.
create or replace function public.tl_visible(_client_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_access_client(_client_id)
     and (public.is_moburst_staff()
          or exists (select 1 from public.clients c where c.id = _client_id and c.thought_leadership_enabled))
$$;
revoke all on function public.tl_visible(uuid) from public, anon;
grant execute on function public.tl_visible(uuid) to authenticated, service_role;

-- can_access_client and is_client_member answer for the signed-in caller only.
-- The server needs the same answer for another user (the person who added
-- someone, when scheduled work acts for them; a user an admin links a person
-- to), so this is their rule written for a given user id:
--   staff (admin or moburst_user) reach every client (20261111110000);
--   anyone else needs a role (20261122140200) and one of: the legacy company
--   name, a client_users row (never for a company-restricted session, as
--   is_company_restricted), or the gOS company slug allowlist.
create or replace function public.user_can_access_client(_user uuid, _client uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select _user is not null and _client is not null and (
    exists (select 1 from public.user_roles ur
             where ur.user_id = _user and ur.role in ('admin', 'moburst_user'))
    or (
      exists (select 1 from public.user_roles ur where ur.user_id = _user)
      and (
        exists (select 1 from public.clients c
                  join public.profiles p on p.user_id = _user
                 where c.id = _client
                   and c.hub_company_name is not null
                   and p.hub_company_name is not null
                   and lower(trim(c.hub_company_name)) = lower(trim(p.hub_company_name)))
        or (
          not exists (select 1 from public.profiles p
                       where p.user_id = _user
                         and p.hub_company_name is null
                         and p.allowed_company_slugs is not null
                         and cardinality(p.allowed_company_slugs) > 0)
          and exists (select 1 from public.client_users cu where cu.user_id = _user and cu.client_id = _client)
        )
        or exists (select 1 from public.clients c
                     join public.profiles p on p.user_id = _user
                    where c.id = _client
                      and p.hub_company_name is null
                      and p.allowed_company_slugs is not null
                      and c.company_slug is not null
                      and c.company_slug = any (p.allowed_company_slugs))
      )
    )
  )
$$;
revoke all on function public.user_can_access_client(uuid, uuid) from public, anon, authenticated;
grant execute on function public.user_can_access_client(uuid, uuid) to service_role;

-- ── 3. The tables ───────────────────────────────────────────────────────────

-- A person the client writes for. user_id is the linked account, the only
-- one that can approve as this person; nobody sets it but staff (section 7).
create table if not exists public.tl_people (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  full_name text,
  linkedin_url text not null,
  linkedin_slug text not null check (btrim(linkedin_slug) <> ''),
  headline text,
  about text,
  role text,
  expertise text,
  user_id uuid references auth.users(id) on delete set null,
  status text not null default 'new' check (status in ('new', 'reading', 'ready', 'read_failed')),
  archived_at timestamptz,
  auto_draft boolean not null default true,
  voice jsonb,
  angles_built_at timestamptz,
  performance jsonb,
  topics jsonb not null default '[]'::jsonb,
  look jsonb,
  preferences jsonb not null default '{}'::jsonb,
  cadence jsonb,
  last_read_at timestamptz,
  last_good_read_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, linkedin_slug),
  unique (id, client_id)
);
create index if not exists tl_people_client on public.tl_people (client_id) where archived_at is null;
create index if not exists tl_people_user on public.tl_people (user_id) where user_id is not null;
comment on table public.tl_people is 'A person a client''s thought leadership is written for: their LinkedIn profile, what was learned from their posts (voice, angles, performance, topics, graphic style) and what people corrected (preferences, pinned and dropped topics). Only the service role writes it.';

-- Every change of a person's linked account, kept for staff (staff only).
create table if not exists public.tl_person_links (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  set_by uuid references auth.users(id) on delete set null,
  set_at timestamptz not null default now(),
  cleared_at timestamptz,
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
create index if not exists tl_person_links_person on public.tl_person_links (person_id, set_at desc);
comment on table public.tl_person_links is 'The history of who a person is linked to (user_id null: the link was removed). Every change sends the person''s approved and waiting pieces back to draft.';

-- A person's own LinkedIn post, as read.
create table if not exists public.tl_person_posts (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  key text not null,
  published_at timestamptz,
  url text,
  text text not null default '',
  format text,
  reactions integer,
  comments integer,
  reposts integer,
  angle text,
  topic text,
  first_read_at timestamptz not null default now(),
  read_at timestamptz not null default now(),
  unique (person_id, key),
  unique (id, client_id),
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
create index if not exists tl_person_posts_published on public.tl_person_posts (person_id, published_at desc);
comment on table public.tl_person_posts is 'One of a person''s own LinkedIn posts (key: the post URN), with its counts as last read, and the angle and topic the learning job gave it.';

-- One read of a person's posts, with its Apify runs and dollars. Staff only.
create table if not exists public.tl_reads (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  job_id uuid,
  status text not null default 'running' check (status in ('running', 'done', 'failed', 'skipped')),
  reason text,
  runs jsonb not null default '[]'::jsonb,
  usd numeric(12, 4),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
create index if not exists tl_reads_person on public.tl_reads (person_id, started_at desc);
comment on table public.tl_reads is 'One read of a person''s LinkedIn posts: its outcome, the Apify runs it made and their cost (the paying desk records the same cost in cost_events). Staff only. A failed read is never "no posts".';

-- A proof item: a public page a reader can open, with the facts it supports.
create table if not exists public.tl_proof (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  person_id uuid,
  kind text not null check (kind in ('site_page', 'manual_url')),
  status text not null default 'pending' check (status in ('pending', 'read', 'failed')),
  title text,
  url text not null check (url ~* '^https?://'),
  outside_domain boolean not null default false,
  published_on date,
  facts jsonb not null default '[]'::jsonb,
  page_text text check (page_text is null or char_length(page_text) <= 50000),
  read_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, client_id),
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
create index if not exists tl_proof_client on public.tl_proof (client_id, status) where removed_at is null;
comment on table public.tl_proof is 'A public page a piece may rest on: the client''s own site page or a URL someone added (on the company, or on a person when person_id is set). facts: [{claim, quote}], each quote found in page_text. page_text is the normalised page, kept for the originality check.';

-- A planned, drafted or published post or article.
create table if not exists public.tl_pieces (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  kind text not null check (kind in ('post', 'article')),
  status text not null default 'idea' check (status in ('idea', 'drafting', 'draft', 'waiting_approval', 'approved', 'published', 'discarded')),
  status_before_claim text,
  planned_for date,
  date_passed boolean not null default false,
  topic text,
  angle text,
  why_now text,
  proof_kind text check (proof_kind in ('proof', 'own_post', 'opinion')),
  proof_id uuid,
  own_post_id uuid,
  proof_snapshot jsonb,
  title text,
  seo_title text,
  seo_description text,
  hook text,
  body text,
  sections jsonb,
  hashtags text[] not null default '{}',
  image_path text,
  image_source text check (image_source in ('pending', 'generated', 'uploaded', 'none')),
  current_version_id uuid,
  approved_version_id uuid,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  claim_job_id uuid,
  claimed_at timestamptz,
  "check" jsonb,
  drafted_by uuid references auth.users(id) on delete set null,
  edited_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  published_url text,
  posted_without_approval boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, client_id),
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade,
  foreign key (proof_id, client_id) references public.tl_proof(id, client_id),
  foreign key (own_post_id, client_id) references public.tl_person_posts(id, client_id)
);
create index if not exists tl_pieces_status_planned on public.tl_pieces (status, planned_for);
create index if not exists tl_pieces_person on public.tl_pieces (person_id, planned_for);
comment on table public.tl_pieces is 'A thought leadership post or article of a person. claim_job_id and claimed_at: the job drafting it; status_before_claim: where it goes back if that job dies. approved_version_id: the exact version the person approved. proof_snapshot: the proof facts copied at draft time.';

-- Every saved version of a piece's text and image.
create table if not exists public.tl_piece_versions (
  id uuid primary key default gen_random_uuid(),
  piece_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  title text,
  hook text,
  body text,
  sections jsonb,
  hashtags text[] not null default '{}',
  image_path text,
  "by" uuid references auth.users(id) on delete set null,
  "at" timestamptz not null default now(),
  reason text,
  foreign key (piece_id, client_id) references public.tl_pieces(id, client_id) on delete cascade
);
create index if not exists tl_piece_versions_piece on public.tl_piece_versions (piece_id, "at" desc);
comment on table public.tl_piece_versions is 'A saved version of a piece (by: who made it, null for the system; reason: draft, edit, new_copy, new_image, upload_image). Approval is tied to one version.';

-- A piece's current and approved versions. The version's own piece is checked
-- in code (the function that writes them).
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.tl_pieces'::regclass and conname = 'tl_pieces_current_version_fk') then
    alter table public.tl_pieces add constraint tl_pieces_current_version_fk
      foreign key (current_version_id) references public.tl_piece_versions(id);
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.tl_pieces'::regclass and conname = 'tl_pieces_approved_version_fk') then
    alter table public.tl_pieces add constraint tl_pieces_approved_version_fk
      foreign key (approved_version_id) references public.tl_piece_versions(id);
  end if;
end $$;

-- An edit, a note, a pin or a drop, waiting to be merged into the person's
-- preferences by a tl_pref job.
create table if not exists public.tl_signals (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  kind text not null check (kind in ('edit', 'note', 'pin', 'drop')),
  payload jsonb not null default '{}'::jsonb,
  "at" timestamptz not null default now(),
  merged_at timestamptz,
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade
);
create index if not exists tl_signals_waiting on public.tl_signals (person_id, "at") where merged_at is null;
comment on table public.tl_signals is 'What people did that teaches the person''s preferences. merged_at: when a tl_pref job merged it.';

-- ── 4. Access: the company and staff read, the service role writes ──────────

do $$
declare
  t text;
begin
  foreach t in array array['tl_people', 'tl_person_links', 'tl_person_posts', 'tl_reads', 'tl_proof', 'tl_pieces', 'tl_piece_versions', 'tl_signals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

drop policy if exists "Company and staff read thought leadership people" on public.tl_people;
create policy "Company and staff read thought leadership people" on public.tl_people
  for select to authenticated using (public.tl_visible(client_id));

-- The link history is for staff only (spec section 7): set_by names staff accounts.
drop policy if exists "Staff read thought leadership links" on public.tl_person_links;
create policy "Staff read thought leadership links" on public.tl_person_links
  for select to authenticated using (public.is_moburst_staff() and public.can_access_client(client_id));

drop policy if exists "Company and staff read thought leadership posts" on public.tl_person_posts;
create policy "Company and staff read thought leadership posts" on public.tl_person_posts
  for select to authenticated using (public.tl_visible(client_id));

drop policy if exists "Staff read thought leadership reads" on public.tl_reads;
create policy "Staff read thought leadership reads" on public.tl_reads
  for select to authenticated using (public.is_moburst_staff() and public.can_access_client(client_id));

drop policy if exists "Company and staff read thought leadership proof" on public.tl_proof;
create policy "Company and staff read thought leadership proof" on public.tl_proof
  for select to authenticated using (public.tl_visible(client_id));

drop policy if exists "Company and staff read thought leadership pieces" on public.tl_pieces;
create policy "Company and staff read thought leadership pieces" on public.tl_pieces
  for select to authenticated using (public.tl_visible(client_id));

drop policy if exists "Company and staff read thought leadership versions" on public.tl_piece_versions;
create policy "Company and staff read thought leadership versions" on public.tl_piece_versions
  for select to authenticated using (public.tl_visible(client_id));

drop policy if exists "Company and staff read thought leadership signals" on public.tl_signals;
create policy "Company and staff read thought leadership signals" on public.tl_signals
  for select to authenticated using (public.tl_visible(client_id));

-- A connected app (an OAuth session) can never write them, as with every table (the connector's guards).
drop policy if exists "OAuth sessions cannot insert" on public.tl_people;
create policy "OAuth sessions cannot insert" on public.tl_people as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_people;
create policy "OAuth sessions cannot update" on public.tl_people as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_people;
create policy "OAuth sessions cannot delete" on public.tl_people as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_person_links;
create policy "OAuth sessions cannot insert" on public.tl_person_links as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_person_links;
create policy "OAuth sessions cannot update" on public.tl_person_links as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_person_links;
create policy "OAuth sessions cannot delete" on public.tl_person_links as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_person_posts;
create policy "OAuth sessions cannot insert" on public.tl_person_posts as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_person_posts;
create policy "OAuth sessions cannot update" on public.tl_person_posts as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_person_posts;
create policy "OAuth sessions cannot delete" on public.tl_person_posts as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_reads;
create policy "OAuth sessions cannot insert" on public.tl_reads as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_reads;
create policy "OAuth sessions cannot update" on public.tl_reads as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_reads;
create policy "OAuth sessions cannot delete" on public.tl_reads as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_proof;
create policy "OAuth sessions cannot insert" on public.tl_proof as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_proof;
create policy "OAuth sessions cannot update" on public.tl_proof as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_proof;
create policy "OAuth sessions cannot delete" on public.tl_proof as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_pieces;
create policy "OAuth sessions cannot insert" on public.tl_pieces as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_pieces;
create policy "OAuth sessions cannot update" on public.tl_pieces as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_pieces;
create policy "OAuth sessions cannot delete" on public.tl_pieces as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_piece_versions;
create policy "OAuth sessions cannot insert" on public.tl_piece_versions as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_piece_versions;
create policy "OAuth sessions cannot update" on public.tl_piece_versions as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_piece_versions;
create policy "OAuth sessions cannot delete" on public.tl_piece_versions as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.tl_signals;
create policy "OAuth sessions cannot insert" on public.tl_signals as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.tl_signals;
create policy "OAuth sessions cannot update" on public.tl_signals as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.tl_signals;
create policy "OAuth sessions cannot delete" on public.tl_signals as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));

-- A demo client's rows are for admins only (20261006120000_demo_rows_admin_only.sql).
do $$
declare
  t text;
begin
  foreach t in array array['tl_people', 'tl_person_links', 'tl_person_posts', 'tl_reads', 'tl_proof', 'tl_pieces', 'tl_piece_versions', 'tl_signals'] loop
    execute format('drop policy if exists "Demo rows are for admins only" on public.%I', t);
    execute format('create policy "Demo rows are for admins only" on public.%I as restrictive for select to authenticated using (public.is_admin() or not public.is_demo_client(client_id))', t);
  end loop;
end $$;

-- ── 5. The job kinds ────────────────────────────────────────────────────────

-- Added to whatever kinds the constraint allows when this runs, so a kind
-- another change adds (in either order) is kept. Every thought leadership job
-- belongs to a client, so scheduled_jobs_client_required is left as it is.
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
  v_kinds := array(select distinct k from unnest(coalesce(v_kinds, '{}'::text[]) || array['tl_read', 'tl_learn', 'tl_proof', 'tl_plan', 'tl_draft', 'tl_image', 'tl_pref']) as k order by k);
  alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
  execute format('alter table public.scheduled_jobs add constraint scheduled_jobs_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

-- One open job each, so a double click never starts two paid runs: per person
-- (read, learn, plan, preferences), per piece (draft, image), per client
-- (proof). Every stage keeps person_id or piece_id in the payload it returns.
create unique index if not exists scheduled_jobs_one_open_tl_read
  on public.scheduled_jobs ((payload->>'person_id'))
  where kind = 'tl_read' and status in ('queued', 'running');
create unique index if not exists scheduled_jobs_one_open_tl_learn
  on public.scheduled_jobs ((payload->>'person_id'))
  where kind = 'tl_learn' and status in ('queued', 'running');
create unique index if not exists scheduled_jobs_one_open_tl_plan
  on public.scheduled_jobs ((payload->>'person_id'))
  where kind = 'tl_plan' and status in ('queued', 'running');
create unique index if not exists scheduled_jobs_one_open_tl_pref
  on public.scheduled_jobs ((payload->>'person_id'))
  where kind = 'tl_pref' and status in ('queued', 'running');
create unique index if not exists scheduled_jobs_one_open_tl_draft
  on public.scheduled_jobs ((payload->>'piece_id'))
  where kind = 'tl_draft' and status in ('queued', 'running');
create unique index if not exists scheduled_jobs_one_open_tl_image
  on public.scheduled_jobs ((payload->>'piece_id'))
  where kind = 'tl_image' and status in ('queued', 'running');
create unique index if not exists scheduled_jobs_one_open_tl_proof
  on public.scheduled_jobs (client_id)
  where kind = 'tl_proof' and status in ('queued', 'running');

-- The weekly plan extension: a tl_plan job for every ready, active person of a
-- client whose tab and spend are on, while spend is approved globally. The
-- open-job index skips a person who already has one. Returns how many were
-- queued. Nothing calls it in this release (its schedule waits for Lital's
-- yes on ongoing spend); the job checks spend again when it runs.
create or replace function public.enqueue_tl_plan_jobs()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_person record;
  v_count integer := 0;
  v_rows integer;
begin
  if coalesce((select s.value from public.app_settings s where s.key = 'tl_spend_approved'), 'false') <> 'true' then
    return 0;
  end if;
  for v_person in
    select p.id, p.client_id
      from public.tl_people p
      join public.clients c on c.id = p.client_id
     where p.archived_at is null
       and p.status = 'ready'
       and c.archived_at is null
       and c.thought_leadership_enabled
       and c.tl_spend_allowed
       and not exists (select 1 from public.scheduled_jobs j
                        where j.kind = 'tl_plan' and j.payload->>'person_id' = p.id::text
                          and j.status in ('queued', 'running'))
     order by p.client_id, p.id
  loop
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at, payload)
    values ('tl_plan', v_person.client_id, 'tl_plan:' || v_person.id || ':' || gen_random_uuid(), 40, now(),
            jsonb_build_object('person_id', v_person.id, 'scheduled', true))
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end loop;
  return v_count;
end $$;
revoke all on function public.enqueue_tl_plan_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_tl_plan_jobs() to service_role;

-- The drafting sweep: a tl_draft job for every idea planned in the next 10
-- days, of an active person with Auto-draft on, at a client whose tab and
-- spend are on, while spend is approved globally. The open-job index skips a
-- piece that already has one. Returns how many were queued. Nothing calls it
-- in this release.
create or replace function public.enqueue_tl_draft_jobs()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_piece record;
  v_count integer := 0;
  v_rows integer;
begin
  if coalesce((select s.value from public.app_settings s where s.key = 'tl_spend_approved'), 'false') <> 'true' then
    return 0;
  end if;
  for v_piece in
    select pc.id, pc.client_id, pc.person_id
      from public.tl_pieces pc
      join public.tl_people p on p.id = pc.person_id and p.client_id = pc.client_id
      join public.clients c on c.id = pc.client_id
     where pc.status = 'idea'
       and not pc.date_passed
       and pc.planned_for between current_date and current_date + 10
       and p.archived_at is null
       and p.auto_draft
       and c.archived_at is null
       and c.thought_leadership_enabled
       and c.tl_spend_allowed
       and not exists (select 1 from public.scheduled_jobs j
                        where j.kind = 'tl_draft' and j.payload->>'piece_id' = pc.id::text
                          and j.status in ('queued', 'running'))
     order by pc.planned_for, pc.id
  loop
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at, payload)
    values ('tl_draft', v_piece.client_id, 'tl_draft:' || v_piece.id || ':' || gen_random_uuid(), 45, now(),
            jsonb_build_object('piece_id', v_piece.id, 'person_id', v_piece.person_id, 'scheduled', true))
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end loop;
  return v_count;
end $$;
revoke all on function public.enqueue_tl_draft_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_tl_draft_jobs() to service_role;
