# Thought leadership look upgrade: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every person's look carries the version of the learning that made it; a daily job brings anyone below the current version up to it (look only) and remakes their system-made images in drafts and pieces waiting for approval.

**Architecture:** `LOOK_VERSION` lives in `_shared/design-prompts/personLook.ts` and is stamped by the learn job's look stage. The read keeps post images in `people/<id>/sources/`. `tl_learn` gains a look-only mode (`only: "look"`), and with `upgrade: true` it queues `tl_image` remakes after storing the look. A SQL function on a daily cron finds people below the version and queues a look-only learn (images kept) or a read that leads to one.

**Tech Stack:** Deno edge functions (TypeScript), Postgres (pg_cron, PGlite in tests), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-tl-look-upgrade-design.md` (approved by Lital, 8 Dec 2026).

## Global Constraints

- `LOOK_VERSION = 2`. A look with no `version` is version 1.
- Cron `tl-look-upgrade` at `50 5 * * *` (05:50 UTC).
- Remake only pieces with `image_source = 'generated'`, status `draft` or `waiting_approval`, `date_passed = false` and `planned_for` null or not before today. Never `approved`, `published`, `discarded`, `idea`, or an uploaded image.
- Remake style: `photo` when the look has `photo_style` and no `synthesis`, else `card`.
- Remake jobs use the tag `look_upgrade`, so the 5-a-day `piece.new_image` limit (tag `TAG.newImage`) never counts them.
- An upgrade writes `tl_people.look` only: voice, topics, performance, angles_built_at, last_good_read_at, status and the plan stay as they are.
- Nothing on screen about upgrades (no note, badge or banner). No frontend change.
- No new paid call site: the read (Apify), look (Claude, `tl.look`) and image (`post.image`) calls already go through the paying desk.
- Tests one file at a time: `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true <file>`. Type checks: `npx tsc --noEmit -p tsconfig.app.json` and `deno check supabase/functions/thought-leadership-jobs/index.ts`.
- Before release, check no other session is changing these files (the API session) and that `origin/main` has not moved under the branch.
- Writing in comments and commit messages: no em dashes, plain words.

## Calls this plan makes where the spec is silent

- **One open upgrade per person** comes from the indexes that already exist (`scheduled_jobs_one_open_tl_read`, `scheduled_jobs_one_open_tl_learn`) plus the sweep's own check for an open read or learning. A new index on `payload.upgrade` would add nothing.
- **The sweep finds kept images in `storage.objects`**, so the database decides read or learning without an extra column.
- **An upgrade read does not set the person to "reading"**, so their page does not change while it runs. The read still saves the posts it fetched, as any read does.
- **A remake that fails keeps the old image** (Review Focus 1).
- `remake.ts` takes `PersonLook` with `import type` from `learnJob.ts`, so the two files do not load each other.

## Review Focus

1. **A remake that fails must keep the old image.** `noImage` sets `image_source = 'none'`, which hides the image the person already had. For a `tl_image` job with `upgrade: true` every failure path puts `image_source` back to `'generated'` (the old `image_path` is untouched). Test in Task 4.
2. **A person LinkedIn gives no images for must not be read every day forever.** When a look-only learning finds no images and the person's look is below the version, it stores `{ version, synthesis: null, reference_paths: [] }`, so the next day's sweep skips them. Test in Task 1.
3. **A transient failure must not wipe a current look.** A full learning (not an upgrade) that finds no images while the look is already current keeps the look as it is (today's behaviour). Test in Task 1.
4. **The SQL version and `LOOK_VERSION` must never drift.** A test reads the newest migration that schedules `tl-look-upgrade` and checks its version argument equals `LOOK_VERSION`, so bumping the version fails until a migration reschedules. Test in Task 5.
5. **An upgrade must not collide with a read the team started.** The sweep skips a person with any open `tl_read` or `tl_learn`; the existing `scheduled_jobs_one_open_tl_read` / `_tl_learn` indexes stop a second one. Test in Task 5.

---

### Task 1: Version stamp on every learned look

**Files:**
- Modify: `supabase/functions/_shared/design-prompts/personLook.ts` (add the constant beside `MIN_GRAPHICS`)
- Modify: `supabase/functions/thought-leadership-jobs/learn/learnJob.ts` (`PersonLook`, `lookStage`)
- Test: `supabase/tests/thought-leadership/learn.test.ts`

**Interfaces:**
- Produces: `export const LOOK_VERSION = 2;` in `personLook.ts`; `PersonLook.version: number`; `lookVersion(look: unknown): number` exported from `personLook.ts` (returns `look.version` when it is a positive integer, else 1, and 1 for null).

- [ ] **Step 1: Write the failing tests** in `learn.test.ts`, inside the existing look describe block:
  - `"stamps the learning's version on the look"`: run a learning over two graphics; expect `person.look.version` toBe `LOOK_VERSION`.
  - `"stores an empty versioned look when the images give no style"`: one graphic plus templates (today's "null look" case); expect `look` toEqual `{ version: LOOK_VERSION, synthesis: null, reference_paths: [], mix: { graphics: 1, photos: 0, templates: 2 } }`. Update the old test that expected `null`.
  - `"an older look with no images to read is replaced by an empty versioned one"`: person with `look: { synthesis: {...}, reference_paths: ["a"] }` (no version), empty image folder; expect `look` toEqual `{ version: LOOK_VERSION, synthesis: null, reference_paths: [] }` and `"a"` removed from storage.
  - `"a current look with no images to read is kept"`: person with `look.version = LOOK_VERSION`, empty folder; expect `look` unchanged.
  - In a new `lookVersion` test: `lookVersion(null)` 1, `lookVersion({})` 1, `lookVersion({ version: 2 })` 2, `lookVersion({ version: "2" })` 1.
- [ ] **Step 2: Run** `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true supabase/tests/thought-leadership/learn.test.ts`. Expected: the five new cases FAIL.
- [ ] **Step 3: Implement.** In `lookStage`: when no image is readable, store the empty versioned look if `lookVersion(person.look) < LOOK_VERSION`, else go to finish unjudged as today. When the parse gives neither graphics nor photo style, the look is `{ version, synthesis: null, reference_paths: [], mix }` instead of null. Every stored look carries `version: LOOK_VERSION`.
- [ ] **Step 4: Run** the same file. Expected: PASS. Also run `personLook`'s users: `supabase/tests/thought-leadership/resolveBrandPerson.test.ts` and `src/test/.../personPage.test.tsx` (an empty versioned look shows no graphic or photo style). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Thought leadership: every learned look carries the learning's version"`.

### Task 2: The read keeps the post images

**Files:**
- Modify: `supabase/functions/thought-leadership-jobs/readJob.ts` (`images()` stage folder)
- Modify: `supabase/functions/thought-leadership-jobs/learn/learnJob.ts` (`lookStage` folder; stop removing the sources)
- Test: `supabase/tests/thought-leadership/readJob.test.ts`, `supabase/tests/thought-leadership/learn.test.ts`

**Interfaces:**
- Produces: `export const SOURCES = (clientId: string, personId: string) => \`${clientId}/people/${personId}/sources\`` in `readJob.ts`, imported by `learnJob.ts`. Bucket stays `design-references`; at most `MAX_LOOK_IMAGES` (8) files.

- [ ] **Step 1: Write the failing tests.**
  - `readJob.test.ts` `"keeps the post images in the person's sources folder, replacing the last read's"`: storage holds `c1/people/p1/sources/old.png`; after a read with 3 images, the folder lists exactly `0.*, 1.*, 2.*` and no `old.png`.
  - `learn.test.ts` `"learns from the kept sources and leaves them in place"`: images in `sources/`; after the look stage the same files are still there and the look was learned from them.
- [ ] **Step 2: Run** both files one at a time. Expected: FAIL (folder is `candidates`, learn removes them).
- [ ] **Step 3: Implement** with `SOURCES` in both places; remove the two `removeFiles(... candidates ...)` calls in `lookStage`.
- [ ] **Step 4: Run** both files. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Thought leadership: the read keeps a person's post images for later learning"`.

### Task 3: Look-only learning, reached from a read or directly

**Files:**
- Modify: `supabase/functions/thought-leadership-jobs/learn/learnJob.ts` (`CARRIED`, start stage, `finish`)
- Modify: `supabase/functions/thought-leadership-jobs/readJob.ts` (`CARRIED`, the learn payload it queues)
- Test: `supabase/tests/thought-leadership/learn.test.ts`, `supabase/tests/thought-leadership/readJob.test.ts`

**Interfaces:**
- Consumes: `LOOK_VERSION`, `lookVersion` (Task 1); `SOURCES` (Task 2).
- Produces: payload keys `only: "look"` and `upgrade: true` carried by `tl_read` and `tl_learn`. Task 4 hooks into the look-only finish through `queueRemakes` (called only when `base.upgrade === true`).

- [ ] **Step 1: Write the failing tests.**
  - `learn.test.ts` `"a look-only learning changes the look and nothing else"`: person with voice, topics, performance, angles_built_at, last_good_read_at and status `ready`; job `{ person_id, only: "look" }`; expect exactly one Claude call (feature `tl.look`), the look stamped with `LOOK_VERSION`, every other listed column unchanged, and no `tl_plan` job even though the person has no pieces.
  - `learn.test.ts` `"a look-only learning whose look stage fails keeps the old look"`: Claude fails until `max_attempts`; expect `look` unchanged and the job `done`.
  - `readJob.test.ts` `"a look-only read passes only and upgrade to the learning it queues"`: job `{ person_id, only: "look", upgrade: true, scheduled: true }`; the queued `tl_learn` payload toEqual `{ person_id, scheduled: true, only: "look", upgrade: true }`.
- [ ] **Step 2: Run** each file. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `"only"` and `"upgrade"` to both `CARRIED` lists and to the keys the read copies into the learn payload. A learning with `only === "look"` and no state starts at stage `look`. Its finish writes only `look` (when `"look" in state`), removes the earlier look's files, and calls `queueRemakes` (Task 4) when `upgrade === true`; it does not touch voice, topics, performance, dates or status, and queues no plan. Result: `{ look_only: true, graphics, remade }`.
- [ ] **Step 4: Run** each file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Thought leadership: a learning can change the look only"`.

### Task 4: Remake the person's images after an upgrade

**Files:**
- Create: `supabase/functions/thought-leadership-jobs/learn/remake.ts`
- Modify: `supabase/functions/thought-leadership-jobs/learn/learnJob.ts` (call it from the look-only finish)
- Modify: `supabase/functions/thought-leadership-jobs/imageJob.ts` (`CARRIED` adds `"upgrade"`; `noImage` keeps the old image for an upgrade)
- Test: `supabase/tests/thought-leadership/remake.test.ts` (new), `supabase/tests/thought-leadership/image.test.ts`

**Interfaces:**
- Produces: `export async function queueRemakes(db: Db, person: { id: string; client_id: string }, look: PersonLook | null, now: Date): Promise<number>`; `export const REMAKE_TAG = "look_upgrade"`.
- Each queued job: `queueJob(db, "tl_image", person.client_id, { piece_id, person_id, scheduled: true, upgrade: true, ...(photo ? { style: "photo" } : {}) }, now, REMAKE_TAG)`, then `image_source = 'pending'` on that piece where it is still `'generated'` (queue first, then set the row, as everywhere else).

- [ ] **Step 1: Write the failing tests.**
  - `remake.test.ts` `"remakes drafts and waiting pieces with a system image that are not past their date"`: pieces for p1 covering each case: draft/generated/future (yes), waiting_approval/generated/null date (yes), approved/generated, published/generated, discarded/generated, idea/none, draft/uploaded, draft/generated/date_passed true, draft/generated/planned yesterday, and a draft of another person. Expect the return value 2, two `tl_image` jobs with dedupe keys containing `:look_upgrade:`, and exactly those two pieces `pending`.
  - `remake.test.ts` `"asks for a photo only when the person has a photo style and no card style"`: look `{ synthesis: null, photo_style: {...} }` gives `style: "photo"`; look with both gives no style key.
  - `remake.test.ts` `"a piece with an open image job is left alone"`: an open `tl_image` for the piece; expect 0 queued and `image_source` still `generated`.
  - `image.test.ts` `"a remake that fails keeps the image the piece had"`: payload `{ piece_id, person_id, scheduled: true, upgrade: true }`, piece `pending` with an `image_path`, generate-post-image fails at the last attempt; expect `image_source` `generated` and `image_path` unchanged. Same for the no-acting-user path.
  - `image.test.ts` `"a remake of a waiting piece stays waiting"`: R22 with `scheduled: true`; status stays `waiting_approval`.
- [ ] **Step 2: Run** each file. Expected: FAIL (`remake.ts` missing; `noImage` sets `none`).
- [ ] **Step 3: Implement** `queueRemakes` (filter `planned_for` in code: memDb has no `or`), wire it into the look-only finish, and give `noImage` a `keep: boolean` that writes `'generated'` instead of `'none'`; every caller passes `payload.upgrade === true`.
- [ ] **Step 4: Run** `remake.test.ts`, `image.test.ts`, `learn.test.ts` one at a time. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Thought leadership: an upgraded look remakes the person's draft images"`.

### Task 5: The daily upgrade sweep

**Files:**
- Create: `supabase/migrations/20261208090000_tl_look_upgrade.sql`
- Test: `supabase/tests/migrations/tlLookUpgrade.test.ts` (PGlite, modelled on `tlPlanSchedule.test.ts`)

**Interfaces:**
- Consumes: `LOOK_VERSION` (Task 1); `SOURCES` path shape (Task 2); payload keys `only`, `upgrade` (Task 3).
- Produces: `public.enqueue_tl_look_upgrades(p_version integer) returns integer` (security definer, `search_path = public`, execute for `service_role` only); `cron.schedule('tl-look-upgrade', '50 5 * * *', $cron$ select public.enqueue_tl_look_upgrades(2); $cron$)`.

Function rules: return 0 unless `app_settings.tl_spend_approved = 'true'`. For each person `archived_at is null`, `status = 'ready'`, client not archived with `thought_leadership_enabled` and `tl_spend_allowed`, `coalesce((look->>'version')::int, 1) < p_version` (a non-numeric version counts as 1), and no open (`queued`, `running`) `tl_read` or `tl_learn` for the person: insert `tl_learn` when `storage.objects` has a file in bucket `design-references` under `<client>/people/<person>/sources/`, else `tl_read`; payload `{ person_id, only: "look", upgrade: true, scheduled: true }`; dedupe key `<kind>:<person>:look_upgrade:<uuid>`; priority 50; `on conflict do nothing`. Returns how many were queued.

- [ ] **Step 1: Write the failing tests** (setup adds `create schema storage; create table storage.objects (bucket_id text, name text);`, `tl_people.look jsonb`, and the `one_open_tl_read` / `one_open_tl_learn` indexes):
  - `"runs every day at 05:50 UTC, before the plan extension"`: cron row `{ schedule: "50 5 * * *", command: contains "enqueue_tl_look_upgrades(" }`.
  - `"queues a look-only read for a ready person below the version, and a look-only learning when their images are kept"`.
  - `"skips people at the version, not ready, archived, at a client with the tab or spend off, and everyone while spend is not approved"`.
  - `"never queues a second upgrade, nor one beside a read or learning already open"`: run twice, expect the second run to queue 0; a person with an open manual `tl_read` gets none.
  - `"the scheduled version is the current LOOK_VERSION"`: find the newest migration file whose text schedules `'tl-look-upgrade'`, take the integer in `enqueue_tl_look_upgrades(N)`, expect N toBe `LOOK_VERSION`.
  - The migration runs twice without error.
- [ ] **Step 2: Run** `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true supabase/tests/migrations/tlLookUpgrade.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3: Write the migration** with a header comment saying what it does, why (owner, 8 Dec 2026), its cost, and that a later `LOOK_VERSION` needs a migration that reschedules with the new number.
- [ ] **Step 4: Run** the test. Expected: PASS. Then run `supabase/tests/thought-leadership/migration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** the migration, the test, and the design doc: `git commit -m "Thought leadership: a daily sweep brings every person's look to the current learning"`.

### Task 6: Release and live check

- [ ] **Step 1:** Run every test file this plan touched one at a time, then `npx tsc --noEmit -p tsconfig.app.json` and `deno check supabase/functions/thought-leadership-jobs/index.ts`. Expected: all pass, no type errors.
- [ ] **Step 2:** Push the branch, open the PR (`gh pr create`), and wait for CI with a background `gh pr checks` loop. Expected: green.
- [ ] **Step 3:** `gh pr merge <N> --squash --delete-branch`; wait for Lovable `list_edits` to show the commit.
- [ ] **Step 4:** Lovable `send_message`: apply migration `20261208090000_tl_look_upgrade.sql` and deploy `thought-leadership-jobs`. Confirm with `query_database`: `select jobname, schedule from cron.job where jobname = 'tl-look-upgrade'` gives `50 5 * * *`, and `select proname from pg_proc where proname = 'enqueue_tl_look_upgrades'` gives one row.
- [ ] **Step 5:** `deploy_project`; curl the three addresses (socialytics.moburst.ai, moburst-socialytics-ai.lovable.app, socialytics.moburst.com) and confirm each serves the same `index-*.js` as before (no frontend change).
- [ ] **Step 6:** After the next 05:50 UTC run, check with `query_database`: upgrade jobs per person (`payload->>'upgrade' = 'true'`) done, `tl_people.look->>'version' = '2'` for every ready person at an active client, `tl_image` jobs with dedupe key `%:look_upgrade:%` done, and cost rows under `tl.read`, `tl.look`, `post.image`. Open Jonathan Wolf's 15 Dec piece and confirm its image was remade (no white border).
