-- Work someone pressed a button for runs in a lane of its own.
--
-- The main lease hands out one job at a time, and the per-minute worker starts
-- jobs only in its first 20 seconds, so on a busy morning a job waits for
-- everything ahead of it. On Monday 14 Dec 2026 the weekly batch (21 week plans
-- and 21 week moments, priority 40, all due at 07:27) held a New copy press and
-- two New image presses (tl_draft and tl_image, 45) for over 20 minutes, while
-- the screen had said "about a minute". Time waited does not help: the batch
-- waited as long as they did.
--
-- A pressed job is a thought leadership plan, draft or image that a person
-- asked for: its payload names who asked (requested_by) and it is not part of
-- scheduled work (scheduled is not true; the weekly walk's drafts and the
-- remade images after a person's look changes carry scheduled: true). Those
-- run in the pressed lane, up to p_max_running at once across every worker,
-- the way report pipeline steps run in theirs; the main lease no longer hands
-- them out. Everything else about the main lease is unchanged.

create or replace function public.scheduled_jobs_is_pressed(p_kind text, p_payload jsonb)
returns boolean
language sql immutable as $$
  select p_kind in ('tl_plan', 'tl_draft', 'tl_image')
     and coalesce(p_payload->>'requested_by', '') <> ''
     and coalesce(p_payload->>'scheduled', '') <> 'true'
$$;

-- The main lease, as in 20261213170000 (time waited counts), without pressed jobs.
create or replace function public.scheduled_jobs_lease(p_lease_seconds integer default 300)
returns setof public.scheduled_jobs
language plpgsql security definer set search_path = public as $$
begin
  perform public.scheduled_jobs_close_exhausted();
  return query
    update public.scheduled_jobs j
       set status = 'running',
           attempts = j.attempts + 1,
           lease_until = now() + make_interval(secs => p_lease_seconds),
           started_at = coalesce(j.started_at, now()),
           updated_at = now()
     where j.id = (
       select s.id from public.scheduled_jobs s
        cross join lateral (
          select greatest(0, extract(epoch from (now() -
                   case when s.status = 'running' then s.lease_until else s.available_at end)))::float8 as waited
        ) w
        where s.kind <> 'report_pipeline'
          and not public.scheduled_jobs_is_pressed(s.kind, s.payload)
          and ((s.status = 'queued' and s.available_at <= now())
            or (s.status = 'running' and s.lease_until < now()))
          and s.attempts <= s.max_attempts
        order by s.priority - least(w.waited / 30, 18 + w.waited / 300), s.available_at, s.created_at
        limit 1
        for update of s skip locked)
    returning j.*;
end $$;

-- The pressed lane's lease: as many pressed jobs as there is room for across every worker, oldest first.
create or replace function public.scheduled_jobs_lease_pressed(p_lease_seconds integer default 300, p_max_running integer default 3)
returns setof public.scheduled_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_free integer;
begin
  perform pg_advisory_xact_lock(hashtext('scheduled_jobs_lease_pressed'));
  perform public.scheduled_jobs_close_exhausted();
  select greatest(0, p_max_running - count(*))::int into v_free
    from public.scheduled_jobs
   where status = 'running' and lease_until >= now()
     and public.scheduled_jobs_is_pressed(kind, payload);
  if v_free = 0 then return; end if;
  return query
    with leased as (
      update public.scheduled_jobs j
         set status = 'running',
             attempts = j.attempts + 1,
             lease_until = now() + make_interval(secs => p_lease_seconds),
             started_at = coalesce(j.started_at, now()),
             updated_at = now()
       where j.id in (
         select id from public.scheduled_jobs
          where public.scheduled_jobs_is_pressed(kind, payload)
            and ((status = 'queued' and available_at <= now())
              or (status = 'running' and lease_until < now()))
            and attempts <= max_attempts
          order by available_at, created_at
          limit v_free
          for update skip locked)
      returning j.*)
    select * from leased;
end $$;

revoke all on function public.scheduled_jobs_is_pressed(text, jsonb) from public, anon, authenticated;
grant execute on function public.scheduled_jobs_is_pressed(text, jsonb) to service_role;
revoke all on function public.scheduled_jobs_lease_pressed(integer, integer) from public, anon, authenticated;
grant execute on function public.scheduled_jobs_lease_pressed(integer, integer) to service_role;
