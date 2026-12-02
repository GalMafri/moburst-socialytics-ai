-- QA 2 Dec 2026, R1-01: the run pages see a schedule's open run before it has
-- made its report row.
--
-- On the 7th a client's scheduled monthly run can wait for the paired
-- competitive analysis for minutes to hours before it makes its report. The
-- run page read only manual requests and running report rows, so it showed
-- "Run monthly report" and a second, paid run of the same month could be
-- queued beside the waiting one. run-report now answers a request with the
-- open scheduled run; this tells the page about it too.
--
-- report_run_request returns, as before, the newest manual run of a kind for
-- the client asked for in the last 8 days, unless a schedule's run of that
-- kind is open and that manual run is not: then the open scheduled run, with
-- scheduled = true and its period (the one it recorded, else the one its
-- schedule gives: the previous calendar month, or the first of its month to
-- its day). Staff only. Safe to apply twice; no data is changed.

drop function if exists public.report_run_request(uuid, text);
create or replace function public.report_run_request(p_client uuid, p_kind text)
returns table (job_id uuid, status text, requested_at timestamptz, range_start date, range_end date, report_id uuid, open boolean, runs integer, next_at timestamptz, scheduled boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_moburst_staff() then return; end if;
  return query
    select r.* from (
      (select j.id as r_job, j.status as r_status, j.created_at as r_created,
              nullif(j.payload #>> '{range,start}', '')::date as r_start, nullif(j.payload #>> '{range,end}', '')::date as r_end,
              coalesce(j.report_id, case when (j.result ->> 'report_id') ~ '^[0-9a-f-]{36}$' then (j.result ->> 'report_id')::uuid end) as r_report,
              j.status in ('queued', 'running', 'waiting', 'blocked') as r_open,
              case when jsonb_typeof(j.result -> 'runs') = 'array' then jsonb_array_length(j.result -> 'runs') else 0 end as r_runs,
              j.available_at as r_next,
              false as r_scheduled
         from public.scheduled_jobs j
        where j.kind = 'dispatch' and j.schedule_id is null and j.client_id = p_client
          and j.payload ->> 'run' = 'manual' and j.payload ->> 'kind' = p_kind
          and j.created_at > now() - interval '8 days'
        order by j.created_at desc
        limit 1)
      union all
      (select j.id, j.status, j.created_at,
              coalesce(nullif(j.result #>> '{range,start}', '')::date,
                       case when s.range_mode = 'previous_month'
                            then (date_trunc('month', j.occurrence at time zone 'UTC') - interval '1 month')::date
                            else date_trunc('month', j.occurrence at time zone 'UTC')::date end),
              coalesce(nullif(j.result #>> '{range,end}', '')::date,
                       case when s.range_mode = 'previous_month'
                            then (date_trunc('month', j.occurrence at time zone 'UTC') - interval '1 day')::date
                            else (j.occurrence at time zone 'UTC')::date end),
              coalesce(j.report_id, case when (j.result ->> 'report_id') ~ '^[0-9a-f-]{36}$' then (j.result ->> 'report_id')::uuid end),
              true,
              case when jsonb_typeof(j.result -> 'runs') = 'array' then jsonb_array_length(j.result -> 'runs') else 0 end,
              j.available_at,
              true
         from public.scheduled_jobs j
         join public.report_schedules s on s.id = j.schedule_id
        where j.kind = 'dispatch' and j.client_id = p_client and s.report_kind = p_kind
          and j.status in ('queued', 'running', 'waiting', 'blocked')
        order by j.created_at desc
        limit 1)
    ) r
    -- An open manual run first, then an open scheduled one, then the newest finished manual run.
    order by r.r_open desc, r.r_scheduled asc, r.r_created desc
    limit 1;
end $$;

revoke all on function public.report_run_request(uuid, text) from public, anon;
grant execute on function public.report_run_request(uuid, text) to authenticated, service_role;
