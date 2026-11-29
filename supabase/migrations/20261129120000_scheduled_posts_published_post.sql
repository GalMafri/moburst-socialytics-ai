-- The Sprout post a sent post was found as (run-scheduled-jobs/sentPosts.ts,
-- P61-03): its link (or profile and time) and when it went out. A published
-- post is given to one sent post only, so a later sweep never marks a second
-- one with it (QA hunt 29 Nov 2026, SP-1). Safe to apply twice.

alter table public.scheduled_posts add column if not exists published_post text;
alter table public.scheduled_posts add column if not exists published_at timestamptz;
comment on column public.scheduled_posts.published_post is 'The Sprout post this sent post was found as: its link, else its profile and time. Set with status published by the sent-posts sweep.';
comment on column public.scheduled_posts.published_at is 'When the profile published this post, from Sprout. Set with status published by the sent-posts sweep.';
