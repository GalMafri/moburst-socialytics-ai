-- A page Sprout no longer lists is not a Sprout page (Lital, 9 Dec 2026: "socialytics should auto use sprout when it's
-- connected to that client in the main dashboard, but if it's not, it should auto-scrape the linkedin"). Until now nothing
-- marked a client's page that left Moburst's Sprout account, so the client still counted as in Sprout (client_in_sprout)
-- and its Sprout reads were refused (Wendover, 8 Dec 2026).
--
-- From now on the weekly Sprout run switches such a page off and writes when it left (left_sprout_at), and switches it
-- back on when Sprout lists it again (run-scheduled-jobs/leftSprout.ts). This marks the pages that already left: an
-- active page of a client that is not a demo copy, assigned before the last finished weekly run of the past 8 days, that
-- no such run listed (the same rule as the nightly sprout_disconnected check, 20261208210000_live_checks.sql).
-- Additive, and safe to run twice.

alter table public.sprout_profiles add column if not exists left_sprout_at timestamptz;

update public.sprout_profiles sp
   set is_active = false, left_sprout_at = now()
  from public.clients c
 where c.id = sp.client_id
   and sp.is_active and c.demo_job_id is null
   and exists (select 1 from public.scheduled_jobs j
                where j.kind = 'sprout_onboarding' and j.status = 'done' and j.finished_at > now() - interval '8 days'
                  and j.finished_at > coalesce(sp.assigned_at, '-infinity'::timestamptz))
   and not exists (select 1 from public.scheduled_jobs j,
                          jsonb_array_elements(coalesce(j.result -> 'results', '[]'::jsonb)) r,
                          jsonb_array_elements(coalesce(r -> 'profiles', '[]'::jsonb)) pr
                    where j.kind = 'sprout_onboarding' and j.status = 'done' and j.finished_at > now() - interval '8 days'
                      and pr ->> 'id' = sp.sprout_profile_id::text);
