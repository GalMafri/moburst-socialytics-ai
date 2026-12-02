-- QA 2 Dec 2026, S1-02: a deck records how many people's versions of the
-- strategy it was asked with, beside the newest one's time (edits_at).
-- "Go back to the written version" deletes a person's version, so the newest
-- time can stay the same or move backwards while the page changed; with the
-- count, the page sees that the deck holds wording it no longer shows and
-- offers "Make a new deck". Decks asked for before this have no count; the
-- page then compares the newest time only. Additive and safe to run again.

alter table public.content_strategy_exports add column if not exists edits_count integer;
comment on column public.content_strategy_exports.edits_count is 'How many people''s versions of the strategy (content_strategy_edits) there were when the deck was asked for; null for decks asked for before 2 Dec 2026.';

create or replace function public.strategy_deck_request(p_client uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_written timestamptz;
  v_edits timestamptz;
  v_count integer;
  v_name text;
  v_row public.content_strategy_exports%rowtype;
begin
  if public.is_oauth_session() then
    raise exception 'Connected apps can read Socialytics but cannot change it.' using errcode = '42501';
  end if;
  if not (public.is_moburst_staff() and public.can_access_client(p_client)) then
    raise exception 'Only Moburst staff can make a strategy deck.' using errcode = '42501';
  end if;
  select written_at into v_written from public.content_strategies where client_id = p_client;
  if v_written is null then
    raise exception 'The client has no strategy yet.' using errcode = '22023';
  end if;
  select * into v_row from public.content_strategy_exports where client_id = p_client and status in ('queued', 'making') limit 1;
  if found then
    return to_jsonb(v_row) - 'file_id';
  end if;
  select max(edited_at), count(*) into v_edits, v_count from public.content_strategy_edits where client_id = p_client;
  select nullif(btrim(split_part(coalesce(nullif(btrim(pr.display_name), ''), nullif(btrim(pr.email), ''), u.email::text, ''), '@', 1)), '')
    into v_name
    from auth.users u
    left join public.profiles pr on pr.user_id = u.id
   where u.id = auth.uid();
  insert into public.content_strategy_exports (client_id, strategy_written_at, edits_at, edits_count, requested_by, requester_name)
  values (p_client, v_written, v_edits, v_count, auth.uid(), coalesce(v_name, ''))
  returning * into v_row;
  insert into public.scheduled_jobs (kind, client_id, payload, dedupe_key, priority, available_at)
  values ('strategy_deck', p_client, jsonb_build_object('export_id', v_row.id), 'strategy_deck:' || v_row.id, 20, now());
  return to_jsonb(v_row) - 'file_id';
end $$;
revoke all on function public.strategy_deck_request(uuid) from public, anon;
grant execute on function public.strategy_deck_request(uuid) to authenticated;
