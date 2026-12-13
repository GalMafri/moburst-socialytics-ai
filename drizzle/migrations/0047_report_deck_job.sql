do $$
declare
  v_def text;
  v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.scheduled_jobs'::regclass and conname = 'scheduled_jobs_kind_check';
  select array_agg(distinct k order by k) into v_kinds from (
    select m[1] as k from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') as m
    union
    select btrim(e) from unnest(string_to_array(substring(coalesce(v_def, '') from '\{([a-z_,]*)\}'), ',')) as e
  ) kinds where k ~ '^[a-z_]+$';
  v_kinds := array(select distinct k from unnest(coalesce(v_kinds, '{}'::text[]) || array['report_deck']) as k order by k);
  alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
  execute format('alter table public.scheduled_jobs add constraint scheduled_jobs_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

create unique index if not exists scheduled_jobs_one_open_report_deck
  on public.scheduled_jobs ((payload->>'report_id'))
  where kind = 'report_deck' and status in ('queued', 'running');

create or replace function public.report_deck_queue(p_report uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_client uuid;
begin
  select r.client_id into v_client from reports r join clients c on c.id = r.client_id
   where r.id = p_report and r.status in ('complete', 'completed') and c.archived_at is null;
  if v_client is null then return; end if;
  insert into scheduled_jobs (kind, client_id, payload, dedupe_key, priority, available_at, max_attempts)
  values ('report_deck', v_client, jsonb_build_object('report_id', p_report),
          'report_deck:' || p_report || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
          75, now(), 12)
  on conflict do nothing;
end $$;

revoke all on function public.report_deck_queue(uuid) from public, anon, authenticated;
grant execute on function public.report_deck_queue(uuid) to service_role;

create or replace function public.report_deck_write(p_report uuid, p_patch jsonb, p_gamma_url text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update reports
     set report_data = coalesce(report_data, '{}'::jsonb) || p_patch,
         gamma_url = coalesce(p_gamma_url, gamma_url)
   where id = p_report;
end $$;

revoke all on function public.report_deck_write(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.report_deck_write(uuid, jsonb, text) to service_role;