-- Satellite sites stay out of social work (9 Dec 2026), and get their own
-- Monday run. A Satellite site is a client with clients.satellite_site_id set
-- (20261210090000_satellite_sites.sql). Its posts are written and published in
-- Satellites, so every social sweep skips it the way it skips a TL-only client.
--
--   1. The daily run, the repair, the trend refresh, the public feed, the
--      nightly live checks: restated from their latest definitions with one
--      change, a Satellite client is skipped wherever a TL-only one is.
--   2. A Satellite client gets no default report schedules and no onboarding,
--      and its report schedules are not switched back on when it is restored.
--   3. calendar_request_week still plans a Satellite week, but queues no voice
--      profile job for it.
--   4. satellite_spend_on() and enqueue_satellite_weeks(): every Monday at
--      07:30 UTC the next week of each ready, unpaused site is planned, once a
--      person has approved Satellite spending.
--
-- Additive and safe to run again.

create or replace function public.enqueue_scheduled_report_jobs(p_now timestamptz default now(), p_dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_released integer := 0;
  v_enqueued jsonb;
  v_week date := (date_trunc('week', p_now at time zone 'Asia/Jerusalem'))::date + 7;
  v_monday boolean := extract(isodow from p_now at time zone 'Asia/Jerusalem') = 1;
  v_weeks jsonb := '[]'::jsonb;
  v_client record;
  v_plan record;
  v_today date := (p_now at time zone 'UTC')::date;
  v_day_start timestamptz := date_trunc('day', p_now at time zone 'UTC') at time zone 'UTC';
  v_retries jsonb := '[]'::jsonb;
  v_fills jsonb := '[]'::jsonb;
  v_revisions jsonb := '[]'::jsonb;
  v_asked boolean;
begin
  if p_dry_run then
    select count(*) into v_released from public.scheduled_jobs
     where kind = 'dispatch' and status in ('waiting', 'blocked');
  else
    update public.scheduled_jobs
       set status = 'queued', available_at = p_now, lease_until = null, updated_at = now()
     where kind = 'dispatch' and status in ('waiting', 'blocked');
    get diagnostics v_released = row_count;
  end if;

  with due as (
    select s.id as schedule_id, s.client_id, s.report_kind, s.next_run_at,
           row_number() over (partition by s.report_kind order by s.next_run_at, s.created_at, s.id) - 1 as n
      from public.report_schedules s
      join public.clients c on c.id = s.client_id
     where s.is_active and s.next_run_at <= p_now and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
       and (s.report_kind = 'competitive' or not public.client_strategy_only(c.id))
  ), current_sets as (
    select distinct on (cs.client_id) cs.client_id, cs.rivaliq_landscape_id
      from public.competitor_sets cs
      join public.clients c on c.id = cs.client_id
     where cs.status in ('confirmed', 'analyzing', 'complete', 'failed') and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
     order by cs.client_id, cs.confirmed_at desc nulls last, cs.created_at desc
  ), feed_clients as (
    select client_id from current_sets
     where nullif(btrim(rivaliq_landscape_id), '') is not null
  ), latest_feed as (
    select client_id, max(fetched_at) as fetched_at
      from public.rivaliq_snapshots where endpoint = 'feed' group by client_id
  ), candidates as (
    select 'dispatch'::text as kind, d.client_id, d.schedule_id, d.next_run_at as occurrence,
           'dispatch:' || d.schedule_id || ':' || to_char(d.next_run_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') as dedupe_key,
           (case when d.report_kind = 'competitive' then 20 else 30 end)::smallint as priority,
           (d.n * case when d.report_kind = 'competitive' then 150 else 180 end)::integer as stagger_seconds,
           d.report_kind as detail
      from due d
    union all
    select 'feed_refresh', f.client_id, null::uuid, null::timestamptz,
           'feed:' || f.client_id || ':' || to_char(p_now at time zone 'UTC', 'YYYY-MM-DD'),
           10::smallint, 0,
           coalesce('last feed ' || to_char(l.fetched_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'), 'no feed yet')
      from feed_clients f
      left join latest_feed l on l.client_id = f.client_id
     where l.fetched_at is null
        or l.fetched_at < p_now - interval '6 days'
        or (l.fetched_at < p_now - interval '1 day'
            and extract(dow from p_now at time zone 'UTC')::int = public.feed_refresh_weekday(f.client_id))
    union all
    select 'lifecycle', c.id, null::uuid, null::timestamptz,
           'lifecycle:' || c.id || ':' || to_char(p_now at time zone 'UTC', 'YYYY-MM-DD'),
           45::smallint, 0, 'daily'
      from public.clients c
     where c.archived_at is null and not c.tl_only and c.satellite_site_id is null
  ), fresh as (
    select c.* from candidates c
     where not exists (select 1 from public.scheduled_jobs j where j.dedupe_key = c.dedupe_key)
  ), inserted as (
    insert into public.scheduled_jobs (kind, client_id, schedule_id, occurrence, dedupe_key, priority, stagger_seconds, available_at)
    select kind, client_id, schedule_id, occurrence, dedupe_key, priority, stagger_seconds, p_now
      from fresh where not p_dry_run
    on conflict (dedupe_key) do nothing
    returning id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', kind, 'client_id', client_id, 'schedule_id', schedule_id, 'detail', detail,
           'priority', priority, 'stagger_seconds', stagger_seconds) order by priority, dedupe_key), '[]'::jsonb)
    into v_enqueued
    from fresh;

  -- Mondays: every active client gets the following week planned. Nothing
  -- else is required: the posting rhythm always resolves, and a client with
  -- no posts and no tracking is planned from its brief, pillars and moments.
  if v_monday then
    for v_client in
      select c.id from public.clients c
       where c.archived_at is null and not c.tl_only and c.satellite_site_id is null and not coalesce(c.exclude_from_reporting, false)
           and not exists (select 1 from public.calendar_plans p where p.client_id = c.id and p.week_start = v_week)
       order by c.name
    loop
      if not p_dry_run then
        perform public.calendar_request_week(v_client.id, v_week, 'monday', null);
      end if;
      v_weeks := v_weeks || jsonb_build_object('client_id', v_client.id, 'week', v_week);
    end loop;
  end if;

  -- Every day, a safety net: a plan whose week isn't over and that has no
  -- job on its way (one from before this change that failed, or one whose
  -- job ended some other way) is asked for again, at most once a day (no
  -- week_plan job for that week was made today). A plan's own job already
  -- retries it with growing waits, so this rarely finds anything.
  for v_plan in
    select p.client_id, p.week_start, p.trigger
      from public.calendar_plans p
      join public.clients c on c.id = p.client_id
     where p.status in ('failed', 'queued', 'planning')
       and p.week_start + 6 >= v_today
       and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
       and not exists (select 1 from public.scheduled_jobs j
                        where j.kind = 'week_plan' and j.client_id = p.client_id and j.occurrence = p.week_start::timestamptz
                          and (j.status in ('queued', 'running', 'waiting') or j.created_at >= v_day_start))
     order by p.week_start, p.client_id
  loop
    if not p_dry_run then
      perform public.calendar_request_week(v_plan.client_id, v_plan.week_start, v_plan.trigger, null);
    end if;
    v_retries := v_retries || jsonb_build_object('client_id', v_plan.client_id, 'week', v_plan.week_start);
  end loop;

  -- Every day: a ready week with upcoming posts that have no copy gets them
  -- written, at most once a day (no 'empty' revision was asked for today).
  -- One revision runs at a time, so a week being revised waits for tomorrow.
  for v_plan in
    select p.id, p.client_id, p.week_start
      from public.calendar_plans p
      join public.clients c on c.id = p.client_id
     where p.status = 'ready' and p.pending_revision is null
       and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
       and exists (select 1 from public.calendar_posts cp
                    where cp.plan_id = p.id and cp.post_date >= v_today and coalesce(btrim(cp.copy), '') = '')
       and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p.revisions) = 'array' then p.revisions else '[]'::jsonb end) r
                        where r->>'scope' = 'empty'
                          and (case when r->>'at' ~ '^\d{4}-\d{2}-\d{2}' then (r->>'at')::timestamptz end) >= v_day_start)
     order by p.week_start, p.client_id
  loop
    v_asked := true;
    if not p_dry_run then
      begin
        perform public.calendar_request_revision(v_plan.id, 'Write the posts that have no copy yet.', null, 'empty');
      exception when others then
        -- Someone asked for a revision between the check and now: tomorrow's run looks again.
        v_asked := false;
      end;
    end if;
    if v_asked then
      v_fills := v_fills || jsonb_build_object('client_id', v_plan.client_id, 'week', v_plan.week_start, 'plan_id', v_plan.id);
    end if;
  end loop;

  -- Every day, the same safety net for revisions: one waiting with no job on
  -- its way gets a job again while its week has days to come.
  for v_plan in
    select p.id, p.client_id, p.week_start
      from public.calendar_plans p
      join public.clients c on c.id = p.client_id
     where p.pending_revision is not null
       and p.week_start + 6 >= v_today
       and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
       and not exists (select 1 from public.scheduled_jobs j
                        where j.kind = 'week_revise' and j.client_id = p.client_id and j.occurrence = p.week_start::timestamptz
                          and (j.status in ('queued', 'running', 'waiting') or j.created_at >= v_day_start))
     order by p.week_start, p.client_id
  loop
    if not p_dry_run then
      insert into public.scheduled_jobs (kind, client_id, occurrence, dedupe_key, priority, available_at)
      values ('week_revise', v_plan.client_id, v_plan.week_start::timestamptz,
              'week_revise:' || v_plan.id || ':again:' || to_char(p_now at time zone 'UTC', 'YYYY-MM-DD'), 15, p_now)
      on conflict (dedupe_key) do nothing;
    end if;
    v_revisions := v_revisions || jsonb_build_object('client_id', v_plan.client_id, 'week', v_plan.week_start, 'plan_id', v_plan.id);
  end loop;

  return jsonb_build_object('dry_run', p_dry_run, 'at', p_now, 'released', v_released, 'enqueued', v_enqueued,
                            'week_plans', v_weeks, 'plan_retries', v_retries, 'revision_retries', v_revisions, 'copy_fills', v_fills);
end;
$$;

revoke all on function public.enqueue_scheduled_report_jobs(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.enqueue_scheduled_report_jobs(timestamptz, boolean) to service_role;

create or replace function public.scheduled_report_gaps(p_now timestamptz default now())
returns table (schedule_id uuid, client_id uuid, client_name text, report_kind text, next_run_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.client_id, c.name, s.report_kind, s.next_run_at
    from public.report_schedules s
    join public.clients c on c.id = s.client_id
   where s.is_active and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
     and (s.report_kind = 'competitive' or not public.client_strategy_only(c.id))
     and s.next_run_at < p_now - interval '1 hour'
     and not exists (select 1 from public.scheduled_jobs j where j.schedule_id = s.id and j.occurrence = s.next_run_at)
$$;

revoke all on function public.scheduled_report_gaps(timestamptz) from public, anon, authenticated;
grant execute on function public.scheduled_report_gaps(timestamptz) to service_role;

create or replace function public.enqueue_trend_refresh_jobs(p_now timestamptz default now(), p_dry_run boolean default false)
returns table (due_client uuid, due_key text)
language plpgsql security definer set search_path = public as $$
declare
  v_day text := to_char(p_now at time zone 'UTC', 'YYYY-MM-DD');
  v_week date := date_trunc('week', p_now at time zone 'Asia/Jerusalem')::date;
begin
  -- A week with no run going is closed as partial when its runs stopped three
  -- times, or when the week is over: a past week is never collected again
  -- (the run reads "this week"), so one left running by a stop on its last day
  -- or a retry that crossed Monday would otherwise stay running for good. Only
  -- stopped runs count: a replay or a finished run never uses up a week's tries.
  if not p_dry_run then
    update public.trend_weeks set status = 'partial', finished_at = p_now
     where status = 'running'
       and not exists (select 1 from public.report_pipeline_runs r where r.real_id = trend_weeks.id and r.status = 'running')
       and (trend_weeks.week_start < v_week
            or (select count(*) from public.report_pipeline_runs r where r.real_id = trend_weeks.id and r.status = 'stopped') >= 3);
  end if;

  return query
  with due as (
    select c.id as client, 'trend_refresh:' || c.id || ':' || v_day as job_key
      from public.clients c
      join public.trend_profiles tp on tp.client_id = c.id
     where c.archived_at is null and not c.tl_only and c.satellite_site_id is null
       and not coalesce(c.exclude_from_reporting, false)
       and c.demo_job_id is null
       and (
         -- No week yet this week: on the client's feed weekday, or after 8 days without a week.
         (not exists (select 1 from public.trend_weeks w where w.client_id = c.id and w.week_start = v_week)
          and (extract(dow from p_now at time zone 'UTC') = public.feed_refresh_weekday(c.id)
               or not exists (select 1 from public.trend_weeks w where w.client_id = c.id and w.created_at > p_now - interval '8 days')))
         -- Or this week's run stopped, fewer than three times so far.
         or exists (select 1 from public.trend_weeks w
                     where w.client_id = c.id and w.week_start = v_week and w.status = 'running'
                       and not exists (select 1 from public.report_pipeline_runs r where r.real_id = w.id and r.status = 'running')
                       and (select count(*) from public.report_pipeline_runs r where r.real_id = w.id and r.status = 'stopped') < 3)
       )
  ), queued as (
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at)
    select 'trend_refresh', d.client, d.job_key, 50, p_now from due d where not p_dry_run
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select d.client, d.job_key from due d;
end $$;

revoke all on function public.enqueue_trend_refresh_jobs(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.enqueue_trend_refresh_jobs(timestamptz, boolean) to service_role;

create or replace function public.enqueue_public_feed_jobs(p_now timestamptz default now(), p_dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_monday boolean := extract(isodow from p_now at time zone 'UTC') = 1;
  v_out jsonb;
begin
  with current_sets as (
    select distinct on (cs.client_id) cs.client_id, cs.rivaliq_landscape_id
      from public.competitor_sets cs
      join public.clients c on c.id = cs.client_id
     where cs.status in ('confirmed', 'analyzing', 'complete', 'failed')
       and c.archived_at is null and not c.tl_only and c.satellite_site_id is null and c.demo_job_id is null and not coalesce(c.exclude_from_reporting, false)
     order by cs.client_id, cs.confirmed_at desc nulls last, cs.created_at desc
  ), public_clients as (
    select s.client_id from current_sets s
     where nullif(btrim(s.rivaliq_landscape_id), '') is null
       and exists (select 1 from public.social_profiles p
                    where p.client_id = s.client_id and p.active and p.confirmed and p.last_read_status = 'done')
  ), latest as (
    select client_id, max(fetched_at) as fetched_at
      from public.rivaliq_snapshots where endpoint = 'feed' group by client_id
  ), due as (
    select pc.client_id, l.fetched_at,
           'feed:' || pc.client_id || ':' || to_char(p_now at time zone 'UTC', 'YYYY-MM-DD') as dedupe_key
      from public_clients pc
      left join latest l on l.client_id = pc.client_id
     where l.fetched_at is null
        or l.fetched_at < p_now - interval '6 days'
        or (v_monday and l.fetched_at < p_now - interval '1 day')
  ), queued as (
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at)
    select 'feed_refresh', d.client_id, d.dedupe_key, 10, p_now from due d where not p_dry_run
    on conflict (dedupe_key) do nothing
    returning client_id
  )
  select jsonb_build_object(
           'dry_run', p_dry_run, 'at', p_now,
           'due', coalesce((select jsonb_agg(jsonb_build_object('client_id', d.client_id, 'last_feed', d.fetched_at) order by d.client_id) from due d), '[]'::jsonb),
           'queued', (select count(*) from queued))
    into v_out;
  return v_out;
end $$;

revoke all on function public.enqueue_public_feed_jobs(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.enqueue_public_feed_jobs(timestamptz, boolean) to service_role;

CREATE OR REPLACE FUNCTION public.create_default_report_schedules()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- A company that buys only thought leadership gets no social or competitive reports.
  IF NEW.tl_only THEN RETURN NEW; END IF;
  -- A Satellite site is planned by its own Monday run, not by the social reports.
  IF NEW.satellite_site_id IS NOT NULL THEN RETURN NEW; END IF;
  INSERT INTO public.report_schedules (client_id, frequency, is_active, next_run_at, report_kind, run_day_of_month, range_mode, analysis_date_range_days, trends_date_range_days, created_by)
  SELECT NEW.id, 'monthly', true,
         (date_trunc('month', now()) + interval '1 month' + interval '6 days' + interval '7 hours'),
         k.kind, 7, 'previous_month', 30, 7, NEW.created_by
  FROM (VALUES ('social'), ('competitive')) AS k(kind)
  WHERE NOT EXISTS (SELECT 1 FROM public.report_schedules s WHERE s.client_id = NEW.id AND s.report_kind = k.kind);
  RETURN NEW;
END $$;

create or replace function public.lifecycle_on_client_change()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- A company that buys only thought leadership is never onboarded for social work.
  if new.tl_only then return new; end if;
  -- A Satellite site gets no onboarding lifecycle.
  if new.satellite_site_id is not null then return new; end if;
  if tg_op = 'INSERT'
     or new.website_url is distinct from old.website_url
     or new.name is distinct from old.name
     or (old.archived_at is not null and new.archived_at is null)
     or new.brief_text is distinct from old.brief_text
     or new.brief_file_id is distinct from old.brief_file_id
     or new.strategy_doc_file_path is distinct from old.strategy_doc_file_path
     or new.competitor_seed_notes is distinct from old.competitor_seed_notes
     or new.logo_url is distinct from old.logo_url
     or new.brand_identity is distinct from old.brand_identity
     or new.timezone is distinct from old.timezone
     or new.field_sources is distinct from old.field_sources
     or new.posting_rhythm is distinct from old.posting_rhythm then
    perform lifecycle_enqueue(new.id);
  end if;
  return new;
end $$;


create or replace function public.calendar_request_week(p_client uuid, p_week date, p_trigger text, p_user uuid default null)
returns public.calendar_plans
language plpgsql security definer set search_path = public as $$
declare
  v_plan calendar_plans;
  v_new boolean := false;
  v_priority smallint := case when p_trigger = 'button' then 15 else 40 end;
  v_month date := date_trunc('month', current_date)::date;
  v_first_monday date;
  v_voice timestamptz;
  v_runs integer;
begin
  if extract(isodow from p_week) <> 1 then
    raise exception 'A calendar week starts on a Monday, not %', p_week;
  end if;
  if not exists (select 1 from clients where id = p_client and archived_at is null) then
    raise exception 'This client is archived, so its calendar is not planned.';
  end if;
  if exists (select 1 from clients where id = p_client and tl_only) then
    raise exception 'This company has thought leadership only, so it has no calendar.';
  end if;

  insert into calendar_plans (client_id, week_start, trigger, requested_by)
  values (p_client, p_week, p_trigger, p_user)
  on conflict (client_id, week_start) do nothing
  returning * into v_plan;
  v_new := found;

  if not v_new then
    update calendar_plans p
       set status = 'queued', error = null, requested_by = coalesce(p_user, p.requested_by), updated_at = now(),
           ready_at = null, canceled_at = null, canceled_by = null
     where p.client_id = p_client and p.week_start = p_week
       and (p.status = 'failed'
            or (p.status = 'canceled' and p_trigger = 'button')
            or (p.status in ('queued', 'planning')
                and not exists (select 1 from scheduled_jobs j
                                 where j.kind = 'week_plan' and j.client_id = p_client and j.occurrence = p_week::timestamptz
                                   and j.status in ('queued', 'running', 'waiting'))))
    returning * into v_plan;
    if not found then
      select * into v_plan from calendar_plans where client_id = p_client and week_start = p_week;
      return v_plan;
    end if;
  end if;

  -- The voice profile: missing, or built before this month's first Monday once that Monday has come.
  v_first_monday := v_month + ((8 - extract(isodow from v_month)::int) % 7);
  select (social_voice->>'built_at')::timestamptz into v_voice from clients where id = p_client;
  -- A Satellite site has no social voice to learn: its writing is managed in Satellites.
  if (v_voice is null or (current_date >= v_first_monday and v_voice::date < v_first_monday))
     and not exists (select 1 from clients where id = p_client and satellite_site_id is not null) then
    insert into scheduled_jobs (kind, client_id, dedupe_key, priority, available_at)
    values ('voice_profile', p_client, 'voice_profile:' || p_client || ':' || to_char(current_date, 'YYYY-MM-DD'), v_priority - 1, now())
    on conflict (dedupe_key) do nothing;
  end if;

  select count(*) into v_runs from scheduled_jobs where kind = 'week_plan' and client_id = p_client and occurrence = p_week::timestamptz;
  insert into scheduled_jobs (kind, client_id, occurrence, dedupe_key, priority, available_at)
  values ('week_plan', p_client, p_week::timestamptz,
          'week_plan:' || p_client || ':' || p_week || case when v_runs > 0 then ':' || v_runs else '' end,
          v_priority, now())
  on conflict (dedupe_key) do nothing;
  return v_plan;
end $$;

revoke all on function public.calendar_request_week(uuid, date, text, uuid) from public, anon, authenticated;
grant execute on function public.calendar_request_week(uuid, date, text, uuid) to service_role;

-- When an archived client is restored, its report schedules now stay paused if it is TL-only or a Satellite site.
-- A social client's schedules come back as before.
create or replace function public.clients_archive_schedules()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.archived_at is not null and old.archived_at is null then
    update public.report_schedules
       set is_active = false, paused_by_archive = true, pending_competitive_report_id = null, dispatch_claimed_at = null
     where client_id = new.id and is_active;
  elsif new.archived_at is null and old.archived_at is not null and not new.tl_only and new.satellite_site_id is null then
    update public.report_schedules
       set is_active = true, paused_by_archive = false,
           next_run_at = public.report_schedule_first_run(now(), run_day_of_month, frequency)
     where client_id = new.id and paused_by_archive;
  end if;
  return new;
end;
$$;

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
     and c.archived_at is null and not c.tl_only and c.satellite_site_id is null
     and not (s.report_kind = 'social' and public.client_strategy_only(c.id))
     and not (s.report_kind = 'competitive' and not exists (select 1 from competitor_sets cs where cs.client_id = c.id
                                                             and cs.status in ('confirmed', 'analyzing', 'complete', 'failed')))
  union all
  select v_day, 'week_missing', c.id, v_week::text, coalesce(p.error, 'no plan')
    from clients c
    left join calendar_plans p on p.client_id = c.id and p.week_start = v_week
   where v_tuesday_on and c.archived_at is null and not c.tl_only and c.satellite_site_id is null and not coalesce(c.exclude_from_reporting, false)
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

create or replace function public.satellite_spend_on()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true' from public.app_settings where key = 'satellite_spend_approved'), false)
$$;

revoke all on function public.satellite_spend_on() from public, anon, authenticated;
grant execute on function public.satellite_spend_on() to service_role;

-- Plans next week for every Satellite site that is ready and not paused. The next
-- Monday is the Monday after today in UTC (a Monday plans the one 7 days on).
-- One site that cannot be planned does not stop the others, and is not counted.
create or replace function public.enqueue_satellite_weeks()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_week date := (date_trunc('week', now() at time zone 'UTC'))::date + 7;
  v_site record;
  v_count integer := 0;
begin
  if not public.satellite_spend_on() then
    return 0;
  end if;

  for v_site in
    select s.client_id, s.linked_by
      from public.satellite_sites s
      join public.clients c on c.id = s.client_id
     where not s.paused and s.setup_status = 'ready' and c.archived_at is null
     order by s.client_id
  loop
    begin
      perform public.calendar_request_week(v_site.client_id, v_week, 'monday', v_site.linked_by);
      v_count := v_count + 1;
    exception when others then
      raise warning 'satellite week not planned for %: %', v_site.client_id, sqlerrm;
    end;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.enqueue_satellite_weeks() from public, anon, authenticated;
grant execute on function public.enqueue_satellite_weeks() to service_role;

select cron.schedule('satellite-weeks', '30 7 * * 1', $cron$ select public.enqueue_satellite_weeks(); $cron$);
