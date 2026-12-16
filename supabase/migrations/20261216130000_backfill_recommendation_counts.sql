-- Correct the stored recommendation counts of reports made since 19 Oct 2026 (16 Dec 2026).
--
-- Since 19 Oct 2026 the monthly social report writes no content calendar, and the pipeline's write step still stored
-- data_counts.total_recommendations as the number of calendar posts, so every report since then stores 0. PR #199 fixed
-- the count for new reports (recommendationCount in supabase/functions/_shared/reports/reportTrends.ts). This migration
-- stores, on the reports already made, what their page counts today by the same rule: competitive takeaways, pillar
-- recommendations (the newest confirmed insights row's where it has any) and trend recommendations (the period's stored
-- themes, the report's industry analysis, or its own TikTok and Instagram opportunities). The endorsed competitor gaps
-- the page adds on top are not part of the stored figure, as PR #199 has it.
--
-- A migration cannot run TypeScript, so the rule is written here in SQL. supabase/tests/migrations/
-- recommendationCountsBackfill.test.ts runs this SQL and the TypeScript on the same reports and requires the same count.
--
-- Scope: completed reports created on or after 2026-10-19 that store the number 0 with content_calendar_days 0 (the bug's
-- signature). Only data_counts.total_recommendations changes. A report whose lists hold an item this rule does not read
-- (one that is not text) is left as it is and recorded as skipped. A report whose count is really 0 is left and recorded
-- as same.
--
-- Every report it looks at is recorded in recommendation_count_backfill with its old and new value. To undo:
--   update public.reports r set report_data = jsonb_set(r.report_data, '{data_counts,total_recommendations}', to_jsonb(b.old_value))
--   from public.recommendation_count_backfill b where b.report_id = r.id and b.outcome = 'corrected';
--
-- Safe to run again: a corrected report no longer stores 0, and a report already recorded keeps its first record.

create table if not exists public.recommendation_count_backfill (
  report_id uuid primary key,
  old_value integer not null,
  new_value integer,
  outcome text not null check (outcome in ('corrected', 'same', 'skipped')),
  recorded_at timestamptz not null default now()
);
alter table public.recommendation_count_backfill enable row level security;
revoke all on table public.recommendation_count_backfill from public, anon, authenticated;
-- No role of the app can touch it; the three policies are the ones every table of ours carries (schema-guards.test.ts).
drop policy if exists "OAuth sessions cannot insert" on public.recommendation_count_backfill;
create policy "OAuth sessions cannot insert" on public.recommendation_count_backfill as restrictive for insert to authenticated with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.recommendation_count_backfill;
create policy "OAuth sessions cannot update" on public.recommendation_count_backfill as restrictive for update to authenticated using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.recommendation_count_backfill;
create policy "OAuth sessions cannot delete" on public.recommendation_count_backfill as restrictive for delete to authenticated using (not (select public.is_oauth_session()));
comment on table public.recommendation_count_backfill is 'The 16 Dec 2026 correction of reports'' stored data_counts.total_recommendations: each report looked at, its old value, the value stored (null when skipped) and what happened. Staff read it with the service role only.';

-- Does the text say something about the team's review of the competitive gaps? The seven patterns of PROCESS_NOTE in
-- supabase/functions/_shared/reports/shownFields.ts, with \y for a word edge.
create or replace function public.rc_matches(t text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(t ~* any (array[
    '\yaccount team\y',
    '\ysuggested plays?\y',
    '\y(?:endorsed|suppressed)_gaps\y',
    '\y(?:un)?(?:endorsed|suppressed)\s+(?:competitive\s+)?(?:gaps?|plays?|suggestions?|opportunit(?:y|ies)|ideas?)\y',
    '\y(?:gaps?|plays?|suggestions?|opportunit(?:y|ies))\y[^.!?]{0,40}?\y(?:were|was|been|is|are|got)\s+(?:not\s+)?endorsed\y',
    '\y(?:gaps?|plays?|suggestions?|opportunit(?:y|ies))\y[^.!?]{0,40}?\y(?:were|was|been|is|are|got)\s+(?:not\s+)?suppressed\y\s*(?:by\s+(?:the|your|our)\s+team\y|(?:this|last)\s+(?:period|month|review)\y)',
    '\y(?:endorsed|suppressed|endorsement|suppression)\y[^.!?]{0,40}?\yby\s+(?:the|your|our)\s+team\y',
    '\ythe team(?:''s)?\s+(?:has\s+|had\s+)?(?:endorsed|suppressed|endorsements?|suppressions?|review(?:ed)?)\y'
  ]), false)
$$;

-- Is anything left of the text once the sentences about the team's review are taken out (withoutProcessNotes)? A text
-- with none of them is left whole, so it is also "anything left" when it is not blank.
create or replace function public.rc_kept(t text) returns boolean
language sql immutable set search_path = public as $$
  select exists (
    select 1 from regexp_split_to_table(coalesce(t, ''), '(?<=[.!?])\s+') s
    where s !~ '^\s*$' and not public.rc_matches(s)
  )
$$;

-- An insights recommendation counts when its text is not empty after clientText: whitespace alone is text there.
create or replace function public.rc_counted(t text) returns boolean
language sql immutable set search_path = public as $$
  select t is not null and t <> '' and (not public.rc_matches(t) or public.rc_kept(t))
$$;

-- What the report page counts as recommended (reportCounts.recommendations); null when a list holds an item this rule
-- does not read.
create or replace function public.rc_backfill_count(p_report uuid) returns integer
language plpgsql stable set search_path = public as $$
declare
  r record;
  ai jsonb;
  v jsonb;
  e jsonb;
  ins jsonb;
  ita jsonb;
  n_take integer := 0;
  n_recs integer := 0;
  n_trend integer := 0;
  n_ita_opps integer := 0;
  n_ita_keys integer := 0;
  n_stored integer := 0;
  n_angles integer := 0;
  ita_ok boolean := false;
  use_insights boolean := false;
begin
  select report_data, client_id, date_range_start, date_range_end into r from public.reports where id = p_report;
  if not found then return null; end if;
  ai := r.report_data -> 'ai_analysis';
  if jsonb_typeof(ai) is distinct from 'object' then return null; end if;

  -- The competitive takeaways.
  v := ai -> 'competitive_takeaways';
  if jsonb_typeof(v) = 'array' then
    for e in select x from jsonb_array_elements(v) x loop
      if jsonb_typeof(e) <> 'string' then return null; end if;
      if public.rc_kept(e #>> '{}') then n_take := n_take + 1; end if;
    end loop;
  end if;

  -- The pillar recommendations: the newest confirmed insights row's (when it is a social one with any), else the report's own.
  select i.fields into ins from public.report_insights i
  where i.report_table = 'reports' and i.report_id = p_report order by i.confirmed_at desc limit 1;
  if jsonb_typeof(ins) = 'object' and ins ->> 'kind' = 'social' then
    v := ins -> 'recommendations';
    if v is not null and jsonb_typeof(v) <> 'null' then
      if jsonb_typeof(v) <> 'array' then return null; end if;
      if jsonb_array_length(v) > 0 then
        use_insights := true;
        for e in select x from jsonb_array_elements(v) x loop
          if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'text') is distinct from 'string' then return null; end if;
          if public.rc_counted(e ->> 'text') then n_recs := n_recs + 1; end if;
        end loop;
      end if;
    end if;
  end if;
  if not use_insights then
    v := ai #> '{sprout_performance_analysis,pillar_alignment,recommendations}';
    if jsonb_typeof(v) = 'array' then
      for e in select x from jsonb_array_elements(v) x loop
        if jsonb_typeof(e) <> 'string' then return null; end if;
        if public.rc_kept(e #>> '{}') then n_recs := n_recs + 1; end if;
      end loop;
    end if;
  end if;

  -- The trend recommendations (reportTrends): the industry analysis' opportunities, else the period's stored themes'
  -- angles once each, when either exists; else the report's own TikTok and Instagram opportunities.
  ita := ai -> 'industry_trends_analysis';
  if jsonb_typeof(ita) = 'object' then
    if jsonb_typeof(ita -> 'overview') = 'string' and public.rc_kept(ita ->> 'overview') then ita_ok := true; end if;
    if jsonb_typeof(ita -> 'themes') = 'array' then
      for e in select x from jsonb_array_elements(ita -> 'themes') x loop
        if jsonb_typeof(e) = 'object' and (
          (jsonb_typeof(e -> 'title') = 'string' and public.rc_kept(e ->> 'title'))
          or (jsonb_typeof(e -> 'note') = 'string' and public.rc_kept(e ->> 'note'))
        ) then ita_ok := true; end if;
      end loop;
    end if;
    if jsonb_typeof(ita -> 'opportunities_for_client') = 'array' then
      for e in select x from jsonb_array_elements(ita -> 'opportunities_for_client') x loop
        if jsonb_typeof(e) = 'string' and public.rc_kept(e #>> '{}') then n_ita_opps := n_ita_opps + 1; end if;
      end loop;
    end if;
    if jsonb_typeof(ita -> 'key_takeaways') = 'array' then
      for e in select x from jsonb_array_elements(ita -> 'key_takeaways') x loop
        if jsonb_typeof(e) = 'string' and public.rc_kept(e #>> '{}') then n_ita_keys := n_ita_keys + 1; end if;
      end loop;
    end if;
    if n_ita_opps > 0 or n_ita_keys > 0 then ita_ok := true; end if;
  end if;

  -- The stored themes of the report's period: weeks that start inside it, done or partial, themes not dismissed.
  if r.date_range_start is not null and r.date_range_end is not null then
    select count(*), count(distinct nullif(regexp_replace(th.angle, '^\s+|\s+$', '', 'g'), ''))
    into n_stored, n_angles
    from public.trend_themes th
    join public.trend_weeks w on w.id = th.week_id
    where th.client_id = r.client_id and w.client_id = r.client_id
      and w.status in ('done', 'partial')
      and w.week_start >= r.date_range_start and w.week_start <= r.date_range_end
      and th.dismissed_at is null;
  end if;

  if n_stored > 0 or ita_ok then
    n_trend := case when n_ita_opps > 0 then n_ita_opps else n_angles end;
  else
    foreach v in array array[ai #> '{tiktok_trends_analysis,opportunities_for_client}', ai #> '{instagram_trends_analysis,opportunities_for_client}'] loop
      if jsonb_typeof(v) = 'array' then
        for e in select x from jsonb_array_elements(v) x loop
          if jsonb_typeof(e) = 'string' and public.rc_kept(e #>> '{}') then n_trend := n_trend + 1; end if;
        end loop;
      end if;
    end loop;
  end if;

  return n_take + n_recs + n_trend;
end $$;

-- ===== the write: the parity tests stop above this line =====

insert into public.recommendation_count_backfill (report_id, old_value, new_value, outcome)
select c.id, 0, c.n, case when c.n is null then 'skipped' when c.n = 0 then 'same' else 'corrected' end
from (
  select r.id, public.rc_backfill_count(r.id) as n
  from public.reports r
  where r.status = 'completed'
    and r.created_at >= '2026-10-19'
    and r.report_data #> '{data_counts,total_recommendations}' = '0'::jsonb
    and coalesce(r.report_data #> '{data_counts,content_calendar_days}', '0'::jsonb) in ('0'::jsonb, 'null'::jsonb)
) c
on conflict (report_id) do nothing;

update public.reports r
set report_data = jsonb_set(r.report_data, '{data_counts,total_recommendations}', to_jsonb(b.new_value))
from public.recommendation_count_backfill b
where b.report_id = r.id and b.outcome = 'corrected'
  and r.report_data #> '{data_counts,total_recommendations}' = '0'::jsonb;

drop function public.rc_backfill_count(uuid);
drop function public.rc_counted(text);
drop function public.rc_kept(text);
drop function public.rc_matches(text);
