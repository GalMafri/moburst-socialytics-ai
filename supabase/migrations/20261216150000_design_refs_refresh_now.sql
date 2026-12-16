-- "Check posts now" on Client setup (16 Dec 2026, design:
-- docs/superpowers/specs/2026-12-16-design-refs-check-now-design.md).
--
-- Runs a client's design references check now instead of waiting for the
-- weekly one. Only Moburst staff who can reach the client may, never a
-- connected app. A press while a check is running is refused (55P03), so the
-- button can say it did not start: the step is running and was claimed in
-- the last 30 minutes, or it is a check that needs more than one run and its
-- next run is due within the last 30 minutes or later. A run that died or a
-- check that stalled can be started again. The check itself is queued through
-- lifecycle_request, the path the weekly check and the setup page already
-- use; it spends what the weekly check spends, recorded under the client as
-- brand.references.

create or replace function public.design_refs_refresh(p_client uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.is_oauth_session() then
    raise exception 'Connected apps can read Socialytics but cannot change it.' using errcode = '42501';
  end if;
  if not (public.is_moburst_staff() and public.can_access_client(p_client)) then
    raise exception 'Only the Moburst team can check this client''s posts.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.client_lifecycle_steps s
     where s.client_id = p_client and s.step = 'design_refs'
       and ((s.status = 'running' and s.attempted_at >= now() - interval '30 minutes')
         or (s.status = 'waiting' and s.result ->> 'waiting_for' = 'in_progress'
             and coalesce(s.next_attempt_at, s.attempted_at) >= now() - interval '30 minutes'))
  ) then
    raise exception 'A check of this client''s posts is already running.' using errcode = '55P03';
  end if;
  perform public.lifecycle_request(p_client, 'design_refs');
end $$;

revoke all on function public.design_refs_refresh(uuid) from public, anon;
grant execute on function public.design_refs_refresh(uuid) to authenticated;
