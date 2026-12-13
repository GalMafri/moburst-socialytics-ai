-- A job that has waited long goes ahead of fresher jobs of a higher priority.
--
-- The main lease ordered strictly by priority, then available_at, and hands
-- out one job at a time. Kinds that run in steps (tl_draft, lifecycle_step)
-- put themselves back in the queue a few seconds ahead after each step, so
-- during a burst there is always a fresh job of their priority waiting, and a
-- job of a lower priority (a larger number) waited for as long as the burst
-- lasted. On 13 Dec 2026 a satellite_setup job (50) stayed queued for over 17
-- minutes while ten tl_draft jobs (45) took turns.
--
-- The lease now orders by priority less a credit for time waited:
--   waited  = seconds since the job could first be leased (available_at; for a
--             job whose worker died, since its lease ran out)
--   credit  = least(waited / 30, 18 + waited / 300)
-- One point every 30 seconds for the first 10 minutes (20 points), then one
-- point every 5 minutes, without end. So:
--   * a job overtakes a fresh job up to 5 points ahead after 2.5 minutes, and
--     one 20 points ahead after 10 minutes;
--   * no job waits for ever: a priority gap is only a head start in time
--     (25 points, as from a report_text to a tl_draft, is 35 minutes; 60
--     points, the whole range in use, is 3.5 hours);
--   * a backlog of long-waiting jobs cannot shut out fresh urgent work, since
--     after 10 minutes the credit grows slowly: a fresh job 25 points ahead
--     still goes first unless the old ones have waited over 35 minutes.
-- Jobs with the same priority and wait keep the old order (available_at,
-- created_at). Everything else is unchanged: report_pipeline jobs stay in their
-- own lane, the attempt cap and the closing of exhausted jobs come first, one
-- job is leased per call, and the row is taken with for update skip locked.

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
          and ((s.status = 'queued' and s.available_at <= now())
            or (s.status = 'running' and s.lease_until < now()))
          and s.attempts <= s.max_attempts
        order by s.priority - least(w.waited / 30, 18 + w.waited / 300), s.available_at, s.created_at
        limit 1
        for update of s skip locked)
    returning j.*;
end $$;
