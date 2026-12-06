-- supabase/migrations/20261206120000_calendar_move_post_with_story.sql
--
-- QA 2 Dec 2026, C1-05. Move in a post's panel changed only the post's row
-- (an update of calendar_posts from the browser). Its Story (the post whose
-- story_of is this post's key, same client) stayed on the old day, and a post
-- moved to another week lost its "Story" chip, since a week's board finds a
-- post's Story among that week's rows. Delete already takes both
-- (calendar_delete_post). Now Move calls one function, calendar_move_post,
-- that in one transaction moves the post and its Story to the new date and
-- marks both as worked on (touched_at), as the browser's update did for the
-- post, so a newer plan keeps them.
--
-- Nothing else changes: posting times, designs and design requests stay as
-- they were. Moving a Story on its own moves only the Story. The caller must
-- be able to write the client's calendar, as the table's own policy required,
-- and a connected app cannot call it. Asked again (a press sent twice) it
-- finds the post already there; a post that is gone is left alone.
--
-- Additive and safe to run twice.

create or replace function public.calendar_move_post(p_post uuid, p_date date)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_post calendar_posts;
begin
  if public.is_oauth_session() then
    raise exception 'Connected apps can read Socialytics but cannot change it.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Choose the date to move the post to.' using errcode = '22004';
  end if;
  select * into v_post from calendar_posts where id = p_post for update;
  if v_post.id is null then
    return;
  end if;
  if not public.can_write_client(v_post.client_id) then
    raise exception 'You cannot change this client''s calendar.' using errcode = '42501';
  end if;

  update calendar_posts cp set post_date = p_date, touched_at = now()
   where cp.id = v_post.id or (cp.client_id = v_post.client_id and cp.story_of = v_post.post_key);
end $$;

revoke all on function public.calendar_move_post(uuid, date) from public, anon;
grant execute on function public.calendar_move_post(uuid, date) to authenticated, service_role;
