-- Competitors with no readable profile are repaired with no person asked
-- (1 Dec 2026: JustAnswer, Bigo Live and HearMe were blank in their clients'
-- reports because the handles their homepages gave do not exist, belong to
-- someone else, or were never found).
--
--   1. social_profiles.searched_at: a competitor's profile that a read found
--      missing or not the brand's (profile_not_found, no_link_to_brand,
--      name_differs) has had its real profile searched for on the web
--      (social-read/competitorSearch.ts). Searched once per wrong handle.
--   2. competitors.profile_searched_at: a competitor with no handle at all
--      was searched for on the client's read platforms (the same search).
--   3. competitors.swapped_out_at, replaced_by and replaces: a competitor of a
--      set chosen automatically (competitor_sets.confirmed_by null) that still
--      has no readable profile after its search gives its place to the next
--      proposed company of the same set (_shared/competitive/competitorSwap.ts,
--      lifecycle step competitor_swap). The place keeps passing to the next
--      proposed company until one can be read or none is left; a competitor
--      swapped out never comes back to the set. A set
--      a person chose or edited (confirmed_by set) is never swapped.
--   4. competitor_handles.source gains 'search': a handle the search found in
--      place of a wrong automatic one (no check constraint holds the column,
--      so only its comment changes).
--
-- Additive only and safe to run twice. Apply before deploying social-read and
-- run-scheduled-jobs: the read round selects social_profiles.searched_at.

alter table public.social_profiles add column if not exists searched_at timestamptz;
comment on column public.social_profiles.searched_at is 'When the competitor''s real profile on this platform was searched for because this handle was not confirmed (profile_not_found, no_link_to_brand, name_differs). Set once: the same wrong handle is never searched for again (social-read/competitorSearch.ts).';

alter table public.competitors add column if not exists profile_searched_at timestamptz;
alter table public.competitors add column if not exists swapped_out_at timestamptz;
alter table public.competitors add column if not exists replaced_by uuid references public.competitors(id) on delete set null;
alter table public.competitors add column if not exists replaces uuid references public.competitors(id) on delete set null;

comment on column public.competitors.profile_searched_at is 'When a competitor with no handle was searched for on the web on the client''s read platforms (social-read/competitorSearch.ts). Set once.';
comment on column public.competitors.swapped_out_at is 'When the system took this competitor out of an automatically chosen set because none of its profiles could be read; it is never chosen again in that set (_shared/competitive/competitorSwap.ts).';
comment on column public.competitors.replaced_by is 'The competitor that took this one''s place when it was swapped out.';
comment on column public.competitors.replaces is 'The competitor whose place this one took when it was swapped in.';

comment on column public.competitor_handles.source is 'auto = found by detect-competitor-handles; manual = entered by a person; rivaliq = RivalIQ''s record; rejected = a person removed it; search = found by the web search after a read showed the automatic handle was wrong. A refresh never overwrites a manual, rivaliq, rejected or search row.';
comment on column public.social_profiles.handle_source is 'Where the handle came from: competitor_handles.source (auto, manual, rivaliq, search) or client_public_profiles.source (website, search, person, rivaliq).';
