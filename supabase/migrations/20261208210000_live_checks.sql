-- The live app checks itself every night (owner, 8 Dec 2026: "every week when i go over the app with the social team i
-- find something else that needs fixing").
--
-- run_live_checks() looks at the live data the way a person reviewing the app would, and keeps what it finds in
-- live_check_findings, one row per problem, for the people who look after the app (no screen shows them). Each check
-- names a state that should never last:
--   job_failed        a background job that gave up in the last day (kind and reason)
--   job_stuck         a job still marked running an hour after its lease ended
--   job_late          a queued job six hours past the time it was due to start
--   design_stuck      a design request not finished, canceled, closed, ready or waiting for filming, untouched for 2 hours
--   media_stuck       a picture or video job not finished, untouched for 2 hours
--   finish_stuck      a Canva finishing job not finished, untouched for 2 hours
--   pipeline_stuck    a report pipeline run not finished whose heartbeat stopped an hour ago
--   report_stuck      a monthly or competitor report still running 6 hours after it started
--   schedule_overdue  an active report schedule a day past due (excepted, because they are meant to wait: a social one
--                     for a client with no connected accounts, a competitive one for a client with no confirmed set)
--   week_missing      from Tuesday, a client planned every week with no plan for this week, or one that failed
--   week_empty        a ready plan for this week with no posts
--   person_unread     a thought leadership person whose posts were not read for 14 days
--   profile_failing   a client's own confirmed profile whose last read did not finish, for 3 days
--   sprout_disconnected  a client's Sprout page in use that the weekly Sprout run (done in the last 8 days, after the
--                     page was added) no longer lists: Sprout refuses reads that name it (Wendover, 8 Dec 2026)
--
-- A run replaces its own day's rows, and rows older than 30 days are dropped. live-checks: every day at 05:30 UTC,
-- before the 07:15 daily run, so the previous day is complete. Nothing is changed outside live_check_findings, and
-- nothing is spent. Additive, and safe to run twice.

create table if not exists public.live_check_findings (
  id bigint generated always as identity primary key,
  checked_on date not null,
  check_name text not null,
  client_id uuid,
  subject text,
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists live_check_findings_day on public.live_check_findings (checked_on, check_name);
alter table public.live_check_findings enable row level security;
revoke all on public.live_check_findings from public, anon, authenticated;
grant all on public.live_check_findings to service_role;
drop policy if exists "OAuth sessions cannot insert" on public.live_check_findings;
create policy "OAuth sessions cannot insert" on public.live_check_findings as restrictive for insert to authenticated
  with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot update" on public.live_check_findings;
create policy "OAuth sessions cannot update" on public.live_check_findings as restrictive for update to authenticated
  using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));
drop policy if exists "OAuth sessions cannot delete" on public.live_check_findings;
create policy "OAuth sessions cannot delete" on public.live_check_findings as restrictive for delete to authenticated
  using (not (select public.is_oauth_session()));

create or replace function public.run_live_checks(p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_day date := (p_now at time zone 'UTC')::date;
  v_week date := (date_trunc('week', p_now at time zone 'Asia/Jerusalem'))::date;
  v_tuesday_on boolean := extract(isodow from p_now at time zone 'Asia/Jerusalem') >= 2;
  v_count integer;
begin
  delete from live_check_findings where checked_on = v_day or checked_on < v_day - 30;

  insert into live_check_findings (checked_on, check_name, client_id, subject, detail)
  select v_day, 'job_failed', j.client_id, j.kind, coalesce(j.reason, '')
    from scheduled_jobs j
   where j.status = 'failed' and j.updated_at > p_now - interval '1 day'
  union all
  select v_day, 'job_stuck', j.client_id, j.kind, 'lease ended ' || to_char(j.lease_until at time zone 'UTC', 'YYYY-MM-DD HH24:MI')
    from scheduled_jobs j
   where j.status = 'running' and j.lease_until < p_now - interval '1 hour'
  union all
  select v_day, 'job_late', j.client_id, j.kind, 'due ' || to_char(j.available_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')
    from scheduled_jobs j
   where j.status = 'queued' and j.available_at < p_now - interval '6 hours'
  union all
  select v_day, 'design_stuck', d.client_id, d.id::text, d.status || '/' || coalesce(d.stage, '')
    from design_requests d
   where d.status not in ('ready', 'canceled', 'closed', 'needs_filming', 'failed') and d.updated_at < p_now - interval '2 hours'
  union all
  select v_day, 'media_stuck', m.client_id, m.id::text, m.kind || '/' || m.status
    from media_jobs m
   where m.status not in ('completed', 'failed', 'canceled') and m.updated_at < p_now - interval '2 hours'
  union all
  select v_day, 'finish_stuck', f.client_id, f.id::text, f.status || '/' || coalesce(f.step, '')
    from canva_finish_jobs f
   where f.status not in ('done', 'failed', 'canceled') and f.updated_at < p_now - interval '2 hours'
  union all
  select v_day, 'pipeline_stuck', r.client_id, r.id::text, r.kind || '/' || coalesce(r.step, '')
    from report_pipeline_runs r
   where r.finished_at is null and r.status not in ('done', 'stopped')
     and coalesce(r.heartbeat_at, r.started_at) < p_now - interval '1 hour'
  union all
  select v_day, 'report_stuck', r.client_id, r.id::text, 'social'
    from reports r where r.status = 'running' and r.created_at < p_now - interval '6 hours'
  union all
  select v_day, 'report_stuck', r.client_id, r.id::text, 'competitive'
    from competitive_reports r where r.status = 'running' and r.created_at < p_now - interval '6 hours'
  union all
  select v_day, 'schedule_overdue', s.client_id, s.report_kind, 'due ' || to_char(s.next_run_at at time zone 'UTC', 'YYYY-MM-DD') || coalesce(': ' || s.last_result, '')
    from report_schedules s
    join clients c on c.id = s.client_id
   where s.is_active and s.next_run_at < p_now - interval '1 day'
     and c.archived_at is null and not c.tl_only
     and not (s.report_kind = 'social' and public.client_strategy_only(c.id))
     and not (s.report_kind = 'competitive' and not exists (select 1 from competitor_sets cs where cs.client_id = c.id
                                                             and cs.status in ('confirmed', 'analyzing', 'complete', 'failed')))
  union all
  select v_day, 'week_missing', c.id, v_week::text, coalesce(p.error, 'no plan')
    from clients c
    left join calendar_plans p on p.client_id = c.id and p.week_start = v_week
   where v_tuesday_on and c.archived_at is null and not c.tl_only and not coalesce(c.exclude_from_reporting, false)
     and not public.client_strategy_only(c.id)
     and (p.id is null or p.status in ('failed', 'queued'))
  union all
  select v_day, 'week_empty', p.client_id, p.week_start::text, ''
    from calendar_plans p
    join clients c on c.id = p.client_id
   where p.status = 'ready' and p.week_start = v_week and c.archived_at is null
     and not exists (select 1 from calendar_posts x where x.plan_id = p.id)
  union all
  select v_day, 'person_unread', t.client_id, t.full_name, 'last read ' || coalesce(to_char(coalesce(t.last_good_read_at, t.last_read_at) at time zone 'UTC', 'YYYY-MM-DD'), 'never')
    from tl_people t
    join clients c on c.id = t.client_id
   where t.archived_at is null and c.archived_at is null and t.status = 'ready'
     and coalesce(t.last_good_read_at, t.last_read_at, t.created_at) < p_now - interval '14 days'
  union all
  select v_day, 'profile_failing', p.client_id, p.platform || ':' || p.handle, coalesce(p.last_read_status, '')
    from social_profiles p
    join clients c on c.id = p.client_id
   where p.competitor_id is null and p.active and p.confirmed and c.archived_at is null
     and p.last_read_status is not null and p.last_read_status <> 'done'
     and p.last_read_at < p_now - interval '3 days'
  union all
  select v_day, 'sprout_disconnected', sp.client_id, sp.network_type || ':' || coalesce(nullif(sp.native_name, ''), sp.profile_name, sp.sprout_profile_id::text),
         'Sprout no longer lists this page'
    from sprout_profiles sp
    join clients c on c.id = sp.client_id
   where sp.is_active and c.archived_at is null and c.demo_job_id is null
     and exists (select 1 from scheduled_jobs j
                  where j.kind = 'sprout_onboarding' and j.status = 'done' and j.finished_at > p_now - interval '8 days'
                    and j.finished_at > coalesce(sp.assigned_at, '-infinity'::timestamptz))
     and not exists (select 1 from scheduled_jobs j,
                            jsonb_array_elements(coalesce(j.result -> 'results', '[]'::jsonb)) r,
                            jsonb_array_elements(coalesce(r -> 'profiles', '[]'::jsonb)) pr
                      where j.kind = 'sprout_onboarding' and j.status = 'done' and j.finished_at > p_now - interval '8 days'
                        and pr ->> 'id' = sp.sprout_profile_id::text);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.run_live_checks(timestamptz) from public, anon, authenticated;
grant execute on function public.run_live_checks(timestamptz) to service_role;

select cron.schedule('live-checks', '30 5 * * *', $cron$ select public.run_live_checks(); $cron$);
