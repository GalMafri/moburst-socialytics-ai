-- A person's own design on a post, and the title a LinkedIn PDF is sent with
-- (Lital, 23 Dec 2026).
--
-- A design a person uploads is a post_iterations row like every design, with
-- source 'upload'. uploaded_by_name is who uploaded it, as the post shows it.
-- document_url is the PDF itself when the upload was one: media_urls holds its
-- pages as images, which every screen shows, and Sprout is sent the PDF.
alter table public.post_iterations
  add column if not exists uploaded_by_name text,
  add column if not exists document_url text;

-- The sources the rule allows today, with 'upload' added (as 20261110150000_claude_sync.sql added 'claude').
do $$
declare
  v_def text;
  v_sources text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.post_iterations'::regclass and conname = 'post_iterations_source_check';
  v_sources := array['calendar', 'ad_hoc', 'regeneration', 'claude', 'upload'];
  if v_def like '%''upload''%' or v_def like '%,upload%' or v_def like '%{upload%' then return; end if;
  alter table public.post_iterations drop constraint if exists post_iterations_source_check;
  execute format('alter table public.post_iterations add constraint post_iterations_source_check check (source = any (%L::text[]))', v_sources);
end $$;

-- The title a LinkedIn PDF was sent with, to paste into Sprout's Document
-- Title: Sprout's API has no field for it.
alter table public.scheduled_posts add column if not exists document_title text;

-- A finished video a person uploads can be larger than the pictures the app
-- makes: the generated-media bucket takes files up to 500 MB (524288000
-- bytes) since 23 Dec 2026. That is set with Lovable's storage tool, which is
-- the only way in: Lovable Cloud refuses a migration that writes to
-- storage.buckets.

-- A large file Sprout is still reading when a send stops waiting for it: the
-- next press asks about the same submission. Only schedule-sprout-post (the
-- service role) reads or writes it: no policy lets a person in, and the
-- connector's sessions are kept out by name, as on every table.
create table if not exists public.sprout_large_files (
  customer_id text not null,
  media_url text not null,
  submission_id text not null,
  created_at timestamptz not null default now(),
  primary key (customer_id, media_url)
);
alter table public.sprout_large_files enable row level security;
drop policy if exists "OAuth sessions cannot insert" on public.sprout_large_files;
create policy "OAuth sessions cannot insert" on public.sprout_large_files as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.sprout_large_files;
create policy "OAuth sessions cannot update" on public.sprout_large_files as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.sprout_large_files;
create policy "OAuth sessions cannot delete" on public.sprout_large_files as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));
revoke all on public.sprout_large_files from anon, authenticated;
grant all on public.sprout_large_files to service_role;
