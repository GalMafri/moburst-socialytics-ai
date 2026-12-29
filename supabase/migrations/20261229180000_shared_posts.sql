-- One post for Facebook and Instagram (spec: docs/superpowers/specs/2026-12-29-shared-post-and-reference-choice-
-- design.md, part B; approved by Lital, 29 Dec 2026).
--
--   1. calendar_posts.also_on: the other platform a post goes out on. Null on every post for one platform. A trigger
--      clears a value that cannot be (another platform, a Story), so no writer can leave one behind. The archive has
--      the column too: a deleted or stopped post is copied there by name.
--   2. calendar_post_share: share a post, or take that back until it is sent to the other page. Anyone who can work
--      on the client's posts, as "Add a Story".
--   3. clients.share_meta_posts: weekly plans share the client's Instagram posts with Facebook. Off to start.
--   4. scheduled_posts: one send at a time for each post and page, so the two pages of one post do not hold each other.
--
-- Release order: this migration, then the functions, then the site. Additive and safe to run again.

alter table public.calendar_posts add column if not exists also_on text;
alter table public.calendar_posts_archive add column if not exists also_on text;
comment on column public.calendar_posts.also_on is 'The other platform the post goes out on: Facebook for an Instagram post, Instagram for a Facebook post. Null for a post on one platform.';

alter table public.clients add column if not exists share_meta_posts boolean not null default false;
comment on column public.clients.share_meta_posts is 'Weekly plans make one post for Instagram and Facebook instead of one for each.';

create or replace function public.calendar_posts_also_on() returns trigger
language plpgsql set search_path = public as $$
declare
  v_other text := case lower(trim(new.platform)) when 'instagram' then 'Facebook' when 'facebook' then 'Instagram' end;
begin
  if new.also_on is not null then
    new.also_on := case when lower(trim(new.also_on)) = lower(v_other)
                         and new.story_of is null
                         and coalesce(new.format, '') !~* '^\s*((instagram|facebook|ig|fb)\s+)?stor(y|ies)\s*$'
                        then v_other end;
  end if;
  return new;
end $$;

drop trigger if exists calendar_posts_also_on on public.calendar_posts;
create trigger calendar_posts_also_on before insert or update on public.calendar_posts
  for each row execute function public.calendar_posts_also_on();

-- The post's other platform once it is shared, null once it is not.
create or replace function public.calendar_post_share(p_post uuid, p_on boolean)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_post public.calendar_posts;
  v_also text;
begin
  if public.is_oauth_session() then
    raise exception 'Connected apps can read Socialytics but cannot change it.' using errcode = '42501';
  end if;
  select * into v_post from public.calendar_posts where id = p_post for update;
  if v_post.id is null or not (public.can_write_client(v_post.client_id) or public.is_client_member(v_post.client_id)) then
    raise exception 'You cannot change this post.' using errcode = '42501';
  end if;
  if not coalesce(p_on, false) and v_post.also_on is not null and exists (
    select 1 from public.scheduled_posts
     where client_id = v_post.client_id and calendar_post_key = v_post.post_key
       and lower(platform) = lower(v_post.also_on)
       and status in ('sending', 'asked', 'unconfirmed', 'scheduled', 'sent_now', 'published')
  ) then
    raise exception 'This post was already sent to %.', v_post.also_on using errcode = '55000';
  end if;
  update public.calendar_posts
     set also_on = case when p_on then case lower(trim(platform)) when 'instagram' then 'Facebook' when 'facebook' then 'Instagram' end end,
         touched_at = now()
   where id = v_post.id
  returning also_on into v_also;
  if p_on and v_also is null then
    raise exception 'Only Facebook and Instagram posts can be shared.' using errcode = '22023';
  end if;
  return v_also;
end $$;

revoke all on function public.calendar_post_share(uuid, boolean) from public, anon;
grant execute on function public.calendar_post_share(uuid, boolean) to authenticated, service_role;

create unique index if not exists scheduled_posts_one_held_page
  on public.scheduled_posts (client_id, calendar_post_key, coalesce(profile_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status in ('sending', 'asked', 'unconfirmed') and calendar_post_key is not null;
drop index if exists public.scheduled_posts_one_held;
