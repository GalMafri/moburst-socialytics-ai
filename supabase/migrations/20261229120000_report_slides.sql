-- Google Slides decks of reports (spec: docs/superpowers/specs/2026-12-29-slides-claude-context-lookback-design.md,
-- part 1; Lital, 29 Dec 2026: "retire gamma for the monthly reports and allow the team to export to google slides (for
-- all report types) using the same template").
--
--   1. report_slides: each Google Slides deck made from a monthly or a competitive report, with its link. Staff who can
--      access the client read it; only the service role writes it.
--   2. report_slides_request: a person asks for a deck of a finished report, queued as a report_slides job
--      (deck-jobs). A report has one deck under way at a time.
--
-- Decks Gamma made before stay on reports.gamma_url and still open. Additive and safe to run again.

create table if not exists public.report_slides (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  report_id uuid references public.reports(id) on delete cascade,
  competitive_report_id uuid references public.competitive_reports(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'making', 'done', 'failed')),
  requested_by uuid,
  requester_name text not null default '',
  file_id text,
  url text,
  made_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint report_slides_one_report check (num_nonnulls(report_id, competitive_report_id) = 1)
);
comment on table public.report_slides is 'Each Google Slides deck made from a monthly or a competitive report: a new copy in ai@moburst.com''s Drive, shared as editor to the person who asked. A deck is never rewritten after it is made.';

create index if not exists report_slides_client on public.report_slides (client_id, created_at desc);
create index if not exists report_slides_report on public.report_slides (report_id, created_at desc);
create index if not exists report_slides_competitive_report on public.report_slides (competitive_report_id, created_at desc);
-- One deck under way per report at a time.
create unique index if not exists report_slides_one_open on public.report_slides (coalesce(report_id, competitive_report_id))
  where status in ('queued', 'making');

alter table public.report_slides enable row level security;
revoke all on public.report_slides from anon, authenticated;
grant select on public.report_slides to authenticated;
grant select, insert, update, delete on public.report_slides to service_role;

drop policy if exists "Staff read report decks" on public.report_slides;
create policy "Staff read report decks" on public.report_slides
  for select to authenticated using (public.is_moburst_staff() and public.can_access_client(client_id));
drop policy if exists "OAuth sessions cannot insert" on public.report_slides;
create policy "OAuth sessions cannot insert" on public.report_slides as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.report_slides;
create policy "OAuth sessions cannot update" on public.report_slides as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.report_slides;
create policy "OAuth sessions cannot delete" on public.report_slides as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));

-- The job kind that makes a report's deck, added to the kinds the constraint already lists.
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
  v_kinds := array(select distinct k from unnest(coalesce(v_kinds, '{}'::text[]) || array['report_slides']) as k order by k);
  alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
  execute format('alter table public.scheduled_jobs add constraint scheduled_jobs_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

create or replace function public.report_slides_request(p_table text, p_report uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_client uuid;
  v_status text;
  v_name text;
  v_row public.report_slides%rowtype;
begin
  if public.is_oauth_session() then
    raise exception 'Connected apps can read Socialytics but cannot change it.' using errcode = '42501';
  end if;
  if coalesce(p_table, '') not in ('reports', 'competitive_reports') then
    raise exception 'Unknown report.' using errcode = '22023';
  end if;
  if p_table = 'reports' then
    select client_id, status into v_client, v_status from public.reports where id = p_report;
  else
    select client_id, status into v_client, v_status from public.competitive_reports where id = p_report;
  end if;
  if v_client is null or not (public.is_moburst_staff() and public.can_access_client(v_client)) then
    raise exception 'Only Moburst staff can make a report deck.' using errcode = '42501';
  end if;
  if coalesce(v_status, '') not in ('complete', 'completed') then
    raise exception 'The report is not finished yet.' using errcode = '22023';
  end if;
  -- One request for this report at a time, so two presses answer the same deck.
  perform pg_advisory_xact_lock(hashtextextended('report_slides:' || p_report::text, 0));
  select * into v_row from public.report_slides
   where coalesce(report_id, competitive_report_id) = p_report and status in ('queued', 'making') limit 1;
  if found then
    return to_jsonb(v_row) - 'file_id';
  end if;
  select nullif(btrim(split_part(coalesce(nullif(btrim(pr.display_name), ''), nullif(btrim(pr.email), ''), u.email::text, ''), '@', 1)), '')
    into v_name
    from auth.users u
    left join public.profiles pr on pr.user_id = u.id
   where u.id = auth.uid();
  insert into public.report_slides (client_id, report_id, competitive_report_id, requested_by, requester_name)
  values (v_client, case when p_table = 'reports' then p_report end, case when p_table = 'competitive_reports' then p_report end, auth.uid(), coalesce(v_name, ''))
  returning * into v_row;
  insert into public.scheduled_jobs (kind, client_id, payload, dedupe_key, priority, available_at)
  values ('report_slides', v_client, jsonb_build_object('export_id', v_row.id), 'report_slides:' || v_row.id, 20, now());
  return to_jsonb(v_row) - 'file_id';
end $$;
revoke all on function public.report_slides_request(text, uuid) from public, anon;
grant execute on function public.report_slides_request(text, uuid) to authenticated;
