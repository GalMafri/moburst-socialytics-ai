-- Thought leadership performance (Lital, 23 Dec 2026): each person's LinkedIn results are read again every week, and a
-- post written in Socialytics is tied to its piece.
--
-- tl_person_posts.piece_id: the piece a LinkedIn post was written from, set by the read (thought-leadership-jobs/results.ts).
--
-- enqueue_tl_result_reads() queues, for each ready, active person at a client whose tab and spend are on, while spend is
-- approved globally, with no read or learning open and no results worked out in the last 3 days, a results read:
-- payload { person_id, only: "results", scheduled: true }. It reads the last 180 days (no profile, no images), then the
-- learning names the topics of new posts and works out what performs. The person's status, read dates, voice, topics and
-- look are never changed. The daily plan and the drafts read the result.
--
-- tl-weekly-results: Mondays at 04:20 UTC, ahead of the 06:05 plan extension and the 06:20 drafting sweep.
-- Cost: a few cents per person per week (Apify, tl.read), and a Claude call (tl.angles) only when there are new posts.
--
-- Additive, and safe to run twice.

alter table public.tl_person_posts add column if not exists piece_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.tl_person_posts'::regclass and conname = 'tl_person_posts_piece_fk') then
    alter table public.tl_person_posts add constraint tl_person_posts_piece_fk
      foreign key (piece_id, client_id) references public.tl_pieces(id, client_id) on delete set null (piece_id);
  end if;
end $$;
create unique index if not exists tl_person_posts_piece on public.tl_person_posts (piece_id) where piece_id is not null;
comment on column public.tl_person_posts.piece_id is 'The thought leadership piece this post was written from, when the read recognized it (by its link or its words).';

create or replace function public.enqueue_tl_result_reads()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_person record;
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
       and coalesce(p.performance->>'built_at', '') < to_char((now() at time zone 'utc') - interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS')
       and not exists (select 1 from public.scheduled_jobs j
                        where j.kind in ('tl_read', 'tl_learn') and j.payload->>'person_id' = p.id::text
                          and j.status in ('queued', 'running'))
     order by p.client_id, p.id
  loop
    insert into public.scheduled_jobs (kind, client_id, dedupe_key, priority, available_at, payload)
    values ('tl_read', v_person.client_id, 'tl_read:' || v_person.id || ':results:' || gen_random_uuid(), 50, now(),
            jsonb_build_object('person_id', v_person.id, 'only', 'results', 'scheduled', true))
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end loop;
  return v_count;
end $$;
revoke all on function public.enqueue_tl_result_reads() from public, anon, authenticated;
grant execute on function public.enqueue_tl_result_reads() to service_role;

select cron.schedule('tl-weekly-results', '20 4 * * 1', $cron$ select public.enqueue_tl_result_reads(); $cron$);
