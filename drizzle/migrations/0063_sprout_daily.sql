-- The Sprout run is daily (Sinéad, 9 Dec 2026: a client added to Sprout the
-- evening before was not in Socialytics; approved by Lital, 29 Dec 2026).
--
-- The clock already asks every morning (sprout-onboarding-enqueue, 06:00 UTC,
-- 20261108130100_sprout_onboarding_cron.sql). Until now the answer was yes on
-- Mondays, or after 8 days with no finished run. From now on it is yes every
-- day no run is queued or running. A run reads Sprout's lists and makes no
-- model call; only a brand that is new in Sprout becomes a client, as before.
-- At most one a day: the key is the day's. Applies twice safely.

create or replace function public.enqueue_sprout_onboarding_job(p_now timestamptz default now(), p_dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key text := 'sprout_onboarding:' || to_char((p_now at time zone 'Asia/Jerusalem')::date, 'YYYY-MM-DD');
  v_last date;
  v_due boolean;
  v_queued integer := 0;
begin
  select max((finished_at at time zone 'Asia/Jerusalem')::date) into v_last
    from public.scheduled_jobs where kind = 'sprout_onboarding' and status = 'done';
  v_due := not exists (select 1 from public.scheduled_jobs where kind = 'sprout_onboarding' and status in ('queued', 'running'));
  if v_due and not p_dry_run then
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at)
    values ('sprout_onboarding', null, v_key, 50, p_now)
    on conflict (dedupe_key) do nothing;
    get diagnostics v_queued = row_count;
  end if;
  return jsonb_build_object('dry_run', p_dry_run, 'at', p_now, 'due', v_due, 'queued', v_queued > 0,
                            'dedupe_key', case when v_due then v_key end, 'last_run', v_last);
end $$;

revoke all on function public.enqueue_sprout_onboarding_job(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.enqueue_sprout_onboarding_job(timestamptz, boolean) to service_role;
