-- A new client's first report after a month with nothing in it (15 Dec 2026).
--
-- A scheduled social report for a month with no post on the client's Sprout
-- accounts and no stored industry trend is not made: the pipeline stops
-- before the analysis and the deck, and the dispatch closes the occurrence
-- with "No report for <start> to <end>: ..." as the schedule's last result
-- (docs/superpowers/specs/2026-12-15-no-empty-scheduled-reports-design.md).
--
-- lifecycle_first_output starts a new client's first report, and the
-- lifecycle runs it again every week until a report exists. Without the one
-- branch added here, a first report skipped as empty would be started again
-- for the same month every Monday. Restated from
-- 20261201100000_strategy_only_calendar_open.sql with that branch only.
--
-- Additive and safe to run again.

create or replace function public.lifecycle_first_output(p_client uuid, p_now timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_client record;
  v_today date;
  v_monday date;
  v_next date;
  v_weeks jsonb := '[]'::jsonb;
  v_sched record;
  v_at timestamptz;
  v_report text;
begin
  select id, timezone, archived_at, demo_job_id, exclude_from_reporting into v_client from clients where id = p_client;
  if not found or v_client.archived_at is not null or v_client.demo_job_id is not null or v_client.exclude_from_reporting then
    return jsonb_build_object('skipped', true);
  end if;
  begin
    v_today := (p_now at time zone coalesce(nullif(btrim(v_client.timezone), ''), 'UTC'))::date;
  exception when others then
    v_today := (p_now at time zone 'UTC')::date;
  end;
  v_monday := v_today - (extract(isodow from v_today)::int - 1);
  v_next := v_monday + 7;

  if extract(isodow from v_today) < 7 and not exists (select 1 from calendar_plans where client_id = p_client and week_start = v_monday) then
    perform calendar_request_week(p_client, v_monday, 'lifecycle', null);
    v_weeks := v_weeks || to_jsonb(v_monday);
  end if;
  if not exists (select 1 from calendar_plans where client_id = p_client and week_start = v_next) then
    perform calendar_request_week(p_client, v_next, 'lifecycle', null);
    v_weeks := v_weeks || to_jsonb(v_next);
  end if;

  if exists (select 1 from reports where client_id = p_client and status = 'completed') then
    v_report := 'exists';
  elsif exists (select 1 from reports where client_id = p_client and (status = 'running' or created_at > p_now - interval '7 days')) then
    v_report := 'under_way';
  elsif public.client_strategy_only(p_client) then
    v_report := 'strategy_only';
  elsif exists (select 1 from report_schedules where client_id = p_client and report_kind = 'social' and is_active and last_result like 'No report for %') then
    -- The scheduled report for its month found nothing to report (no post, no stored trend) and was not made
    -- (run-scheduled-jobs/dispatch.ts): the schedule's own next run makes the first report, not a pull to now.
    v_report := 'quiet_month';
  else
    select id, next_run_at into v_sched from report_schedules
     where client_id = p_client and report_kind = 'social' and is_active and next_run_at is not null
     order by created_at limit 1;
    if not found then
      v_report := 'no_active_schedule';
    elsif exists (select 1 from scheduled_jobs j where j.kind = 'dispatch' and j.schedule_id = v_sched.id
                     and j.status in ('queued', 'running', 'waiting', 'blocked')) then
      v_report := 'under_way';
    else
      v_at := least(v_sched.next_run_at, date_trunc('second', p_now));
      if v_sched.next_run_at > v_at then
        update report_schedules set next_run_at = v_at where id = v_sched.id;
      end if;
      insert into scheduled_jobs (kind, client_id, schedule_id, occurrence, dedupe_key, priority, available_at)
      values ('dispatch', p_client, v_sched.id, v_at,
              'dispatch:' || v_sched.id || ':' || to_char(v_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'), 30, p_now)
      on conflict (dedupe_key) do nothing;
      v_report := 'started';
    end if;
  end if;
  return jsonb_build_object('week', v_monday, 'weeks_requested', v_weeks, 'first_report', v_report);
end $$;

revoke all on function public.lifecycle_first_output(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.lifecycle_first_output(uuid, timestamptz) to service_role;
