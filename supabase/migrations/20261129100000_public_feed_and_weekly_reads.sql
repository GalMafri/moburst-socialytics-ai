-- Own competitor reads, step 3: the weekly reads and the feed built from
-- them (29 Nov 2026). Plan: docs/superpowers/specs/2026-11-25-own-competitive-
-- cutover-plan.md, step 3. Lital approved this step on 29 Nov; the first
-- 90-day read ran the same morning.
--
--   1. enqueue_public_feed_jobs: a feed_refresh job for each client whose
--      competitor set no RivalIQ landscape is linked to (it is read by
--      Socialytics itself, competitive/publicFeed.ts) once its profiles have
--      been read: on Mondays, after the week's reads, and whenever its last
--      feed is more than six days old. The feed job waits until the client's
--      reads of the week are done. A set linked to a RivalIQ landscape keeps
--      enqueue_scheduled_report_jobs' feed, unchanged.
--   2. social-reads-enqueue: every day at 03:00 UTC the social-read function
--      keeps the read profiles in line with the handles and queues one read
--      per profile a week (the job's key is the profile and the ISO week), so
--      every profile is read on Monday morning and a newly confirmed set is
--      read the next morning. Paid: Apify, recorded as competitors.read.
--   3. public-feed-enqueue: every day at 05:00 UTC, function 1.
--
-- Additive, and safe to run twice (cron.schedule replaces a job of the same
-- name).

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
       and c.archived_at is null and c.demo_job_id is null and not coalesce(c.exclude_from_reporting, false)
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

-- The secret is read from Vault at run time, as every other cron here does.
select cron.schedule('social-reads-enqueue', '0 3 * * *', $cron$
  select net.http_post(url := 'https://rwouwxqggjjacbpbhqsn.supabase.co/functions/v1/social-read',
    headers := jsonb_build_object('Content-Type','application/json','X-Socialytics-Secret',(select decrypted_secret from vault.decrypted_secrets where name='socialytics_n8n_secret')),
    body := '{"mode":"plan","dry_run":false}'::jsonb, timeout_milliseconds := 120000);
$cron$);

select cron.schedule('public-feed-enqueue', '0 5 * * *', $cron$ select public.enqueue_public_feed_jobs(); $cron$);
