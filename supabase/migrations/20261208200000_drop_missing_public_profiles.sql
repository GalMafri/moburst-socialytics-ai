-- A client's profile list (client_public_profiles) kept a handle the reads
-- found does not exist when no other handle replaced it (Olo, 8 Dec 2026: its
-- list still named the Instagram handle olo_skiptheline, while the reads use
-- the account connected in Sprout). From now on the lifecycle and the reads
-- take such a row off the list (_shared/strategy/profiles.ts syncProfiles,
-- social-read/ownSearch.ts). This takes off the ones already there: rows the
-- app wrote (rivaliq, website, search) whose handle the reads recorded as not
-- found. A person's entry and a removed profile stay. Safe to apply twice.

delete from public.client_public_profiles p
 where p.source in ('rivaliq', 'website', 'search')
   and exists (
     select 1 from public.social_profiles s
      where s.client_id = p.client_id
        and s.competitor_id is null
        and s.platform = p.platform
        and lower(ltrim(s.handle, '@')) = lower(ltrim(p.handle, '@'))
        and s.confirmed_reason = 'profile_not_found'
   );
