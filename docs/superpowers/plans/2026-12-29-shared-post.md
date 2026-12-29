# One post for Facebook and Instagram: implementation plan

**Goal:** one calendar post that goes out on both Facebook and Instagram. **Spec:** `docs/superpowers/specs/2026-12-29-shared-post-and-reference-choice-design.md`, part B. Executed in one session on main (the owner's rule), tests on GitHub only, one fresh review at the end.

**Architecture:** `calendar_posts.also_on` names the second platform. `_shared/calendar/bothPages.ts` is the only place that knows which pages a post goes to; the app and the functions import it. Each page keeps its own `scheduled_posts` row.

## Constraints
- A post with `also_on` null behaves exactly as today, on every screen and in every prompt.
- Never a Story. Only Facebook with Instagram.
- Release order: migration, then functions, then the site.
- No new paid call.

## Tasks
1. **Data and rules.** Migration `20261229180000_shared_posts.sql`: `also_on` (table and archive), a trigger that clears a value that cannot be, `clients.share_meta_posts`, `calendar_post_share(p_post uuid, p_on boolean) returns text`, and one held send per post and page. `bothPages.ts`: `otherPage`, `canShare`, `pagesOf`, `pagesWords`, `isOnPage`. Tests: `supabase/tests/migrations/sharedPosts.test.ts`, `supabase/tests/_shared/calendar/bothPages.test.ts`.
2. **Sending.** `schedule-sprout-post` stores the page's own network on a shared post's row. The window sends every page not sent yet, one after another, and keeps each page's outcome. `scheduledFor(rows, post, page?)`; `sharedState(rows, post, now)`. Tests: `src/test/calendar/sharedSend.test.tsx`, `supabase/tests/schedule-sprout-post/story.test.ts`.
3. **Board and panel.** Both icons and both names; the platform filter, export and chips count a post on both; **Also post to Instagram** in the panel header; New post offers "Facebook and Instagram"; status says when only one page has it. Tests: `src/test/calendar/sharedPost.test.tsx` and the filter and export tests.
4. **Week plans.** Switch in Client setup; `shareRhythm` and `markShared`; a shared post counts for both platforms in later plans, once in a day's load. Tests: `supabase/tests/_shared/calendar/sharePlan.test.ts`.
5. **Readers.** Dashboard to-do list, approval pages, connector reads, own-design video limits, prompts for a rewrite.

## Review focus
- One page sent, the other failed, then sent again: the first page gets no second draft.
- Undo after the second page was sent: refused, with words.
- A shared post whose client has no account on one of the platforms.
- A post shared after its first page was sent.
- The migration is live before the functions are, and the site after both.
