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

-- A finished video a person uploads can be larger than the pictures the app makes.
update storage.buckets set file_size_limit = 524288000 where id = 'generated-media';
