-- Thought leadership: every person's look is brought onto the current look learning (owner, 8 Dec 2026).
--
-- Improving how a person's look is learned (#155: own graphics only, the AI photo style) did nothing for the people
-- already learned until someone pressed "Read posts again". Each learned look now records the learning's version
-- (tl_people.look->'version', LOOK_VERSION in supabase/functions/_shared/design-prompts/personLook.ts; a look with no
-- version is version 1).
--
-- enqueue_tl_look_upgrades(p_version) queues, for each ready, active person at a client whose tab and spend are on,
-- while spend is approved globally, whose look is older than p_version and who has no read or learning open:
--   - a look-only learning (tl_learn) when their post images are kept from the last read
--     (bucket design-references, <client>/people/<person>/sources/), or
--   - a look-only read (tl_read) when none are kept; the read keeps them and queues the learning.
-- Payload { person_id, only: "look", upgrade: true, scheduled: true }. The learning writes the look alone (voice,
-- topics, dates and status stay), then remakes the images the app made for the person's open pieces in the new look.
-- The person's status is never set to reading. A person with nothing usable gets an empty look of the version, so the
-- sweep reaches each person once per version.
--
-- Cost, once per person per version: the look call (tl.look, about $0.06), a read when no images are kept (Apify,
-- about $0.18), and about $0.13 per remade image (post.image). Nothing is spent while spend is off.
--
-- tl-look-upgrade: every day at 05:50 UTC, ahead of the 06:05 plan extension and the 06:20 drafting sweep. A later
-- LOOK_VERSION needs a migration that schedules this again with the new number (a test checks the newest one).
--
-- Additive, and safe to run twice.

create or replace function public.enqueue_tl_look_upgrades(p_version integer)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_person record;
  v_kind text;
  v_count integer := 0;
  v_rows integer;
begin
  if coalesce((select s.value from public.app_settings s where s.key = 'tl_spend_approved'), 'false') <> 'true' then
    return 0;
  end if;
  for v_person in
    select p.id, p.client_id
      from public.tl_people p
      join public.clients c on c.id = p.client_id
     where p.archived_at is null
       and p.status = 'ready'
       and c.archived_at is null
       and c.thought_leadership_enabled
       and c.tl_spend_allowed
       and (case when coalesce(p.look->>'version', '') ~ '^[0-9]+$' then (p.look->>'version')::integer else 1 end) < p_version
       and not exists (select 1 from public.scheduled_jobs j
                        where j.kind in ('tl_read', 'tl_learn') and j.payload->>'person_id' = p.id::text
                          and j.status in ('queued', 'running'))
     order by p.client_id, p.id
  loop
    v_kind := case when exists (select 1 from storage.objects o
                                 where o.bucket_id = 'design-references'
                                   and o.name like v_person.client_id::text || '/people/' || v_person.id::text || '/sources/%')
                   then 'tl_learn' else 'tl_read' end;
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at, payload)
    values (v_kind, v_person.client_id, v_kind || ':' || v_person.id || ':look_upgrade:' || gen_random_uuid(), 50, now(),
            jsonb_build_object('person_id', v_person.id, 'only', 'look', 'upgrade', true, 'scheduled', true))
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end loop;
  return v_count;
end $$;
revoke all on function public.enqueue_tl_look_upgrades(integer) from public, anon, authenticated;
grant execute on function public.enqueue_tl_look_upgrades(integer) to service_role;

select cron.schedule('tl-look-upgrade', '50 5 * * *', $cron$ select public.enqueue_tl_look_upgrades(2); $cron$);
