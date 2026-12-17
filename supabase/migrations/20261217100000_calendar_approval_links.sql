-- Approval links for a client's calendar (Lital, 17 Dec 2026; design:
-- docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
--
-- Staff send a week of posts to the client as a private link. Anyone holding
-- the link approves a post, asks for changes, or comments, without signing in;
-- the answers show on the posts in Socialytics.
--
-- calendar_approval_links: one row per link, with the posts as they were sent
-- (snapshot, built by the same code as the PDF export). The token is the key
-- to the page, so only staff read this table.
-- calendar_approval_feedback: one row per answer. Staff and the client's own
-- users read it.
--
-- Nothing signed in writes either table: the calendar-approval function writes
-- both with the service role after its own checks.

create table if not exists public.calendar_approval_links (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  token text not null unique,
  date_from date not null,
  date_to date not null,
  platforms text[],
  snapshot jsonb not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null
);

create index if not exists calendar_approval_links_client_idx
  on public.calendar_approval_links (client_id, created_at desc);

create table if not exists public.calendar_approval_feedback (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.calendar_approval_links(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  post_key text not null,
  kind text not null check (kind in ('approve', 'changes', 'comment')),
  comment text check (comment is null or char_length(comment) <= 2000),
  author_name text not null check (char_length(author_name) between 1 and 80),
  created_at timestamptz not null default now()
);

create index if not exists calendar_approval_feedback_link_idx
  on public.calendar_approval_feedback (link_id, created_at);
create index if not exists calendar_approval_feedback_post_idx
  on public.calendar_approval_feedback (client_id, post_key, created_at desc);

alter table public.calendar_approval_links enable row level security;
alter table public.calendar_approval_feedback enable row level security;

revoke all on public.calendar_approval_links from anon;
revoke all on public.calendar_approval_feedback from anon;
grant select on public.calendar_approval_links to authenticated;
grant select on public.calendar_approval_feedback to authenticated;

drop policy if exists "Staff read approval links" on public.calendar_approval_links;
create policy "Staff read approval links" on public.calendar_approval_links
  for select to authenticated using (public.is_moburst_staff());

drop policy if exists "Staff and the client read approval answers" on public.calendar_approval_feedback;
create policy "Staff and the client read approval answers" on public.calendar_approval_feedback
  for select to authenticated using (public.is_moburst_staff() or public.is_client_member(client_id));

-- The three policies every table of ours carries (schema-guards.test.ts): they grant nothing, and stop a
-- connector (OAuth) session writing even if a later grant would let it.
drop policy if exists "OAuth sessions cannot insert" on public.calendar_approval_links;
create policy "OAuth sessions cannot insert" on public.calendar_approval_links as restrictive for insert to authenticated with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.calendar_approval_links;
create policy "OAuth sessions cannot update" on public.calendar_approval_links as restrictive for update to authenticated using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.calendar_approval_links;
create policy "OAuth sessions cannot delete" on public.calendar_approval_links as restrictive for delete to authenticated using (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot insert" on public.calendar_approval_feedback;
create policy "OAuth sessions cannot insert" on public.calendar_approval_feedback as restrictive for insert to authenticated with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.calendar_approval_feedback;
create policy "OAuth sessions cannot update" on public.calendar_approval_feedback as restrictive for update to authenticated using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.calendar_approval_feedback;
create policy "OAuth sessions cannot delete" on public.calendar_approval_feedback as restrictive for delete to authenticated using (not (select public.is_oauth_session()));
