# Thought leadership: every person's look stays on the current learning, and their images follow

Date: 8 Dec 2026. Owner: Lital.

## Why

PR #155 changed how a person's look is learned: each image is a graphic, a photo or a template, a graphic style needs two of the person's own graphics, and photos get a photo style and a shape. People added before it keep looks learned the old way until someone re-reads them by hand, one at a time. The owner ruled that out ("these are not structural solutions"): the system brings every existing and new person onto the current learning by itself, and remakes their images automatically (owner, 8 Dec 2026, "Remake automatically").

## Goals

- Every person's look records the version of the learning that made it. When the learning changes, the version goes up and every person is upgraded by the system, with no button and no per-person step.
- An upgrade changes the look only: the voice, topics, plan and drafts stay as they are.
- After a look is upgraded, the person's images made by the system are remade with the new look.
- Future upgrades cost one Claude call per person, with no new LinkedIn read.

## Non-goals

- No change to how a look is learned (that is #155).
- No remake when only the image prompt changes and the look does not (a separate decision if it comes up).
- Nothing on screen about upgrades: no note, badge or banner.

## Anti-goals

- Spending when the client's tab or spend is off, or global spend is not approved.
- Replacing an image a person or the team uploaded.
- Touching a piece that is posted, discarded or past its date.
- Two upgrades of the same person running at once.

## Approaches considered

1. **Version stamp and a daily upgrade job (chosen).** The look carries `version`; a daily job finds people below the current version and queues a look-only upgrade. Upgrades happen within a day of a release, for every person, at about 10 cents each.
2. **Periodic re-read of everyone (every 4 weeks).** Also keeps voice and topics fresh, but a logic change takes up to a month to reach people and it re-learns the voice too, which the owner did not ask for. Recurring cost.
3. **Upgrade on demand when an image is asked for.** The first press after a release waits minutes for a LinkedIn read, and people nobody opens stay stale.

## Design

**Version.** `LOOK_VERSION = 2` in `_shared/design-prompts/personLook.ts`. The learning writes `look.version = LOOK_VERSION`. A look with no version is version 1. A person who was read and has no look at all (nothing usable found) stores `look = { version, synthesis: null, reference_paths: [] }`, so "learned under v2, found nothing" is told apart from "never upgraded".

**Kept images.** The read stores the post images it fetches in `people/<id>/sources/` and keeps them (at most 8, replaced on each read), instead of deleting the candidates after learning. The look stage learns from `sources/`.

**Look-only learning.** `tl_learn` takes `only: "look"`: it runs the look stage and its finish writes only `look` (and removes the old look's files), leaving voice, topics, performance, angles and the plan untouched, and queues no plan.

**Daily upgrade.** A SQL function `enqueue_tl_look_upgrades()` on a daily cron (`tl-look-upgrade`, 05:50 UTC, before the plan extension at 06:05), the same shape as `enqueue_tl_plan_jobs`. For each person who is ready, active, at a client with the thought leadership tab and spend on, while spend is approved globally, and whose look version is below `LOOK_VERSION`:
- with kept images: a `tl_learn` job with `{ person_id, only: "look", upgrade: true }`;
- without (everyone today): a `tl_read` job with `{ person_id, only: "look", upgrade: true }`, which reads the posts and images and then queues the look-only learning.
At most one open upgrade per person (a unique index on open jobs with `payload.upgrade`). A job that fails is tried again the next day.

**Automatic remake.** When a look-only learning with `upgrade: true` stores the new look, it queues a `tl_image` job for each of the person's pieces that:
- has an image made by the system (`image_source = 'generated'`);
- is a draft or waiting for approval (not approved, posted or discarded);
- is not past its date.
The style is a designed card, or an AI photo when the person has a photo style and no graphic style. The piece is marked pending as `piece.new_image` does. These jobs are the system's own: they do not count against the 5-a-day limit for a piece.

## Calls made by the builder (Lital may correct these)

- **Approved pieces are not remade.** An approved image is the one the person signed off; remaking it would silently send the piece back to waiting for approval. Drafts and pieces waiting for approval are remade.
- Ideas have no image and are not touched; their image is made with the draft, which already uses the new look.
- The upgrade runs daily at 05:50 UTC.

## Cost

About $0.045 for a read (Apify) and $0.06 for the look learning (Claude), per person, once per learning version; then about $0.06 per person for later versions. Each remade image is one Gemini image, the same as pressing New image. Recorded under the existing features `tl.read`, `tl.look` and `post.image`.

## Tests

- The daily function queues an upgrade only for ready people below the version at clients with the tab and spend on, never two at once.
- The look-only learning leaves voice, topics and plan unchanged and stamps the version.
- The read keeps its images in `sources/`; a later look-only learning needs no read.
- The remake covers drafts and waiting pieces with generated images, and skips approved, posted, discarded, past-date and uploaded ones.
