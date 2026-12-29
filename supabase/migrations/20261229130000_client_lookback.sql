-- How far back a client's past posts count (spec: docs/superpowers/specs/2026-12-29-slides-claude-context-lookback-
-- design.md, part 3; Social AI sync, 23 Dec 2026).
--
--   1. clients.posts_lookback_months: 1, 2, 3, 6 or 12 months, 3 to start (the 90 days every client had). The writing
--      style, its example posts and the artwork read this period; performance figures stay on 90 days.
--   2. client_lookback_set: staff change it on Client setup, and the posts are read again right away. The writing style
--      is one voice_profile job (about $0.10), the artwork is the client's own design references check.
--
-- Additive and safe to run again.

alter table public.clients add column if not exists posts_lookback_months smallint not null default 3;
alter table public.clients drop constraint if exists clients_posts_lookback_months_check;
alter table public.clients add constraint clients_posts_lookback_months_check check (posts_lookback_months in (1, 2, 3, 6, 12));
comment on column public.clients.posts_lookback_months is 'How many months back the client''s past posts count for its writing style, example posts and artwork. Performance figures stay on 90 days.';

create or replace function public.client_lookback_set(p_client uuid, p_months integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_before integer;
  v_voice boolean;
begin
  if public.is_oauth_session() then
    raise exception 'Connected apps can read Socialytics but cannot change it.' using errcode = '42501';
  end if;
  if not (public.is_moburst_staff() and public.can_access_client(p_client)) then
    raise exception 'Only the Moburst team can change this.' using errcode = '42501';
  end if;
  if p_months is null or p_months not in (1, 2, 3, 6, 12) then
    raise exception 'Choose 1, 2, 3, 6 or 12 months.' using errcode = '22023';
  end if;
  select posts_lookback_months, social_voice is not null into v_before, v_voice from public.clients where id = p_client for update;
  if not found then
    raise exception 'That client is not here.' using errcode = 'P0002';
  end if;
  if v_before = p_months then
    return p_months;
  end if;
  update public.clients set posts_lookback_months = p_months where id = p_client;
  -- A job that has not started reads the period when it runs, so one waiting job is enough. A client with no writing
  -- style yet gets its first one with its first plan, from this period.
  if v_voice and not exists (select 1 from public.scheduled_jobs where client_id = p_client and kind = 'voice_profile' and status = 'queued') then
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at)
    values ('voice_profile', p_client, 'voice_profile:' || p_client || ':lookback:' || p_months || ':' || gen_random_uuid(), 14, now());
  end if;
  perform public.lifecycle_request(p_client, 'design_refs');
  -- A check already running was started for the old period, and the request above leaves it alone. This look comes after
  -- it: the period is part of what the check is keyed on, so it runs again for the new one, and otherwise nothing does.
  perform public.lifecycle_enqueue(p_client, 30::smallint, now() + interval '10 minutes');
  return p_months;
end $$;

revoke all on function public.client_lookback_set(uuid, integer) from public, anon;
grant execute on function public.client_lookback_set(uuid, integer) to authenticated;
