# Thought leadership, release 1 (drafting) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: draft, revised after three design reviews. Not to be executed until Lital approves the spec.

**Goal:** Release 1 of the Thought leadership tab: people, linking, reading their LinkedIn posts, learning, a proof library, planning, drafting with originality and figure checks, images, editing, in-app approval, mark as posted, a spend estimate. Nothing posts to LinkedIn; no cron.

**Architecture:** One new edge function, `thought-leadership`, holds user actions (signed-in sessions only) and job modes (operational secret only). Every long step is a scheduled job handed over by `run-scheduled-jobs` (`runElsewhere`), with at most one model call or one Apify look per run and its state in `payload.state`, as `social-read/readJob.ts`. Buttons queue jobs and return 202. Tables are company- and staff-readable, written only by the function.

**Tech Stack:** Supabase Postgres + RLS, Deno edge functions, React 18 + Vite + TanStack Query + shadcn/ui, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-thought-leadership-design.md`

## Global Constraints

- Paid calls only via `paid.fetch` or `_shared/anthropic.ts`, with `costCtx({ clientId: <person's client>, feature, actor, executionId: job.id })`. Features: `tl.read`, `tl.voice`, `tl.angles`, `tl.topics`, `tl.look`, `tl.proof`, `tl.plan`, `tl.draft`, `tl.article`, `tl.check`, `tl.preferences`; images keep `post.image`. Never `clientId: null`.
- Every paid path first calls `spendOn(db, clientId)` (`app_settings.tl_spend_approved` and `clients.tl_spend_allowed` both true); false → the job ends `skipped`, reason `spend_off`. User actions while spend is off queue nothing paid; `spend.switch` on queues what is waiting.
- Every job kind's dedupe key is `<kind>:<ref>:<fresh uuid>`; the partial unique indexes do the deduping. Every stage keeps `person_id` / `piece_id` in the payload it returns (the worker replaces the payload).
- Worker semantics (`run-scheduled-jobs/worker.ts`, lease migration `20261113103000`): a job that looks again later returns `{ status: "queued", available_at, deferred: true }` (as `social-read/readJob.ts:167-168`), never `waiting`, which the lease never hands out; a stage that moves on returns `resetAttempts: true` (as `_shared/pipelines/runner.ts:275`), since a job is closed as failed after `max_attempts + 1` leases. "Open" means `queued` or `running`, in the indexes and the sweep.
- Every job run and every user action starts with `sweepStuck(db, clientId, now)`; the person page also calls the no-spend `client.sweep` action when it opens, so a dead job never leaves a screen showing work in progress.
- Model calls set `waitMs: PERSON_WAIT_MS` (110,000) and a bounded `max_tokens`.
- Model: `claude-opus-5-5` (`COPY_MODEL`). At most one model call per job run.
- `harvestapi/linkedin-profile-posts` in `APIFY_ACTORS.owned` with its pinned Apify id (look it up; check `cost_unclaimed_runs` first) before any code runs it.
- `_shared` gains only the job kinds (3,714,870 of 4,000,000 bytes used).
- `thought-leadership` in `INTERNAL_ONLY`; `[functions.thought-leadership] verify_jwt = false` in `supabase/config.toml`; CORS like the other browser-called functions.
- The client of every action comes from the row acted on, never the body; every other id in the body must belong to that client.
- Screen copy: plain words, no em dashes, no note about the tool's own state.
- Limits: 10 active people per client, 20 proof URLs added per client per day, 5 New copy and 5 New image per piece per day; for client users: read refresh once per 7 days since `last_good_read_at`, proof refresh once per 7 days per client, plan extension once a day per person.
- Claims: `claim_job_id` plus `claimed_at` (the pattern of `_shared/calendar/runWeek.ts:418-433`); taken over only when the claiming job is no longer open.
- Tests: `nice -n 19 npx vitest run <path> --pool=forks --poolOptions.forks.singleFork=true`, one run at a time.
- Commit after each task, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A person with 0 to 4 usable posts, or only photos: read succeeds, voice falls back (first person kept), no person style, images use the company look. Tests in Tasks 5 and 6.
2. Every LinkedIn URL form people paste, a percent-encoded slug, a company URL by mistake, re-adding an archived person. Tests in Tasks 4 and 11.
3. Double clicks and dead runs: two clicks start one job; a run that dies mid-draft, mid-read or mid-image is released by the sweep, and a person's edit is never overwritten by a running draft. Tests in Tasks 2, 9 and 11.
4. A company with no case studies: pieces rest on the person's own post or are opinion pieces with no figures; no invented result. Tests in Tasks 8 and 9.
5. Cross-company and switch-off access, and self-approval: a client user can never act on another company's rows, set a link, or approve as someone else. Tests in Tasks 3, 11 and 12.

---

### Task 1: Migration and its test

**Files:**
- Create: `supabase/migrations/20261130090000_thought_leadership.sql`
- Test: `supabase/tests/thought-leadership/migration.test.ts`

**Interfaces:**
- Produces: the tables, columns, unique `(id, client_id)` pairs and composite keys of spec section 10 (plus `(current_version_id)` and `(approved_version_id)` referencing `tl_piece_versions(id)`, with the version's piece checked in code); `public.tl_visible(_client_id uuid) returns boolean`; `public.user_can_access_client(_user uuid, _client uuid) returns boolean` (service role only); trigger `clients_tl_admin_only` `before insert or update` (refuses a non-default or changed `thought_leadership_enabled` / `tl_spend_allowed` unless `is_admin()` or `auth.uid() is null`); `app_settings` row `tl_spend_approved = 'false'` if absent; job kinds `tl_read`, `tl_learn`, `tl_proof`, `tl_plan`, `tl_draft`, `tl_image`, `tl_pref`; partial unique indexes `scheduled_jobs_one_open_tl_read` / `_tl_learn` / `_tl_plan` / `_tl_pref` on `(payload->>'person_id')`, `_tl_draft` / `_tl_image` on `(payload->>'piece_id')`, `_tl_proof` on `(client_id)`, each `where kind = '<kind>' and status in ('queued','running')`; `public.enqueue_tl_plan_jobs()` and `public.enqueue_tl_draft_jobs()` returning integer, revoked from public, anon, authenticated, granted to service_role.

- [ ] **Step 1: Failing test**, reading the file as text like `supabase/tests/social-read/migration.test.ts`:
  - `is additive and safe to run twice` (no drops; `if not exists` everywhere).
  - `lets the company and staff read and only the service role write`: select-only grants; a `tl_visible(` select policy on every table but `tl_reads`, whose policy uses `public.is_moburst_staff() and public.can_access_client(`.
  - `keeps rows under their own client`: every composite key of spec section 10 present (person, piece, proof, own post); every `references public.clients` has `on delete cascade`.
  - `keeps OAuth sessions and demo rows out` (three restrictive OAuth policies and the demo policy per table).
  - `lets only an admin turn the switches` (the trigger is `before insert or update`, covers both columns, checks `public.is_admin()` and lets `auth.uid() is null` through).
  - `adds seven job kinds, one open job each, and schedules nothing`: the seven kinds appended as in `20261126180000_social_reads.sql`; the seven partial unique indexes; no `cron.schedule`; enqueuers and `user_can_access_client` revoked from `public, anon, authenticated`.
  - `starts with spend off`: `tl_spend_approved` inserted as `'false'` with `on conflict do nothing`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership: tables, switches and job kinds".

### Task 2: Job wiring, config and shared helpers

**Files:**
- Modify: `supabase/functions/_shared/scheduled-jobs/types.ts:3-4`, `supabase/functions/run-scheduled-jobs/index.ts:182` (labels), `:293` (cases), `supabase/config.toml`
- Create: `supabase/functions/thought-leadership/jobs.ts`
- Test: `supabase/tests/thought-leadership/jobs.test.ts`

**Interfaces:**
- Produces:
  - `type TlJobKind = "tl_read" | "tl_learn" | "tl_proof" | "tl_plan" | "tl_draft" | "tl_image" | "tl_pref"`
  - `function dedupeKey(kind: TlJobKind, ref: string): string` (`<kind>:<ref>:<crypto.randomUUID()>`; the partial index does the deduping)
  - `async function queueJob(db, kind: TlJobKind, clientId: string, payload: Record<string, unknown>, at: Date): Promise<{ queued: boolean; jobId?: string }>` (a unique violation on the open-job index → `queued: false`)
  - `async function spendOn(db, clientId: string): Promise<boolean>`
  - `async function stillRunnable(db, job: ScheduledJob, need: { autoDraft?: boolean }): Promise<null | "spend_off" | "switch_off" | "archived" | "client_mismatch" | "auto_draft_off">`
  - `async function claim(db, pieceId: string, jobId: string, now: Date): Promise<boolean>` (succeeds when unclaimed, already claimed by `jobId`, or claimed by a job that is no longer open, as a compare-and-swap on the old `claim_job_id`; stores `status_before_claim`)
  - `async function sweepStuck(db, clientId: string, now: Date): Promise<{ pieces: number; people: number; images: number }>` (pieces in `drafting` whose `claim_job_id` is not open → `status_before_claim`; people in `reading` with no open read or learn job → `read_failed`; pieces with `image_source = 'pending'` and no open image job → `none`; `pending` proof rows with no open proof job → queue `tl_proof` when `spendOn`; `candidates/` folders of people not `reading` → deleted)

- [ ] **Step 1: Failing tests:** each kind has a label and `case "<kind>": return runElsewhere("thought-leadership", job);` in `run-scheduled-jobs/index.ts`; `queueJob` twice for the same person returns `queued: false` the second time (memDb models the index); two dedupe keys for the same ref differ; `stillRunnable` returns each reason, including `spend_off` when only the client's spend is off; `claim` by a second job fails while the first is open and succeeds once it is failed; `sweepStuck` releases each stuck case (piece, person, image, pending proof, leftover candidates) and leaves live ones alone; a multi-stage fake job of 8 stages finishes without being closed for attempts, because each stage returns `resetAttempts: true`; `config.toml` has the entry (and `supabase/tests/_shared/configEntries.test.ts` passes).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and `packaging.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership jobs: wiring, one open job each, claims and run-time checks".

### Task 3: The function's door and access rules

**Files:**
- Create: `supabase/functions/thought-leadership/index.ts`, `access.ts`, `http.ts`
- Modify: `supabase/functions/api/internal-only.ts`
- Test: `supabase/tests/thought-leadership/access.test.ts`

**Interfaces:**
- Produces:
  - `type TlAction = "person.add" | "person.archive" | "person.restore" | "person.update" | "person.link" | "person.linkable_users" | "person.read" | "person.delete" | "proof.add" | "proof.remove" | "proof.refresh" | "plan.extend" | "piece.draft" | "piece.edit" | "piece.new_copy" | "piece.new_image" | "piece.upload_image" | "piece.send" | "piece.approve" | "piece.mark_posted" | "piece.discard" | "client.switch" | "spend.switch" | "client.sweep" | "estimate"`
  - `interface TlCaller { userId: string; staff: boolean; admin: boolean }`
  - `interface Target { clientId: string; personId?: string; pieceId?: string; linkedUserId: string | null; switchOn: boolean }`
  - `async function targetOf(db, action: TlAction, body: Record<string, unknown>): Promise<Target>` (reads `client_id` from the person, piece or proof row; only `person.add`, `proof.add`, `client.switch`, `estimate` take `client_id` from the body; every other id in the body is checked against `clientId`, else 404)
  - `async function callerFor(req: Request, clientId: string): Promise<TlCaller>` (refuses the operational secret header with 403; otherwise `requireMember` plus a `user_roles` read)
  - `function allowed(action: TlAction, caller: TlCaller, t: Target & { member: boolean; canWrite: boolean }): boolean`
- Rules: `client.switch`, `spend.switch`, `person.delete` admin only; `person.link`, `person.linkable_users`, `estimate` staff; `client.sweep` anyone who can see the client (no spend); `piece.approve` only `caller.userId === t.linkedUserId`; `piece.mark_posted` staff (unlinked person) or the linked person; other actions: staff, or a client member with `switchOn`. Link targets are checked in Task 11.

- [ ] **Step 1: Failing tests:** the table of cases (admin, staff, client member switch on/off, linked person, another company's member, an OAuth token refused by `requireMember`); a body naming company A's `client_id` with company B's `piece_id` → 404; a request with the operational secret on any user action → 403; a client member calling `person.link` → false; a client member calling `piece.mark_posted` for an unlinked person → false.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `index.ts`: `{"mode":"job","job":...}` requires the secret (as `social-read/index.ts`); `{"action":...}` requires a session; CORS; unknown action 400; never echo a stack.
- [ ] **Step 4: Run them and `supabase/tests/api/actions-coverage.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership: who may do what, resolved from the row".

### Task 4: The profile posts reader

**Files:**
- Create: `supabase/functions/thought-leadership/reader.ts`, `supabase/tests/thought-leadership/fixtures/profile-posts.json`
- Modify: `supabase/functions/_shared/paid/config.ts` (`APIFY_ACTORS.owned`)
- Test: `supabase/tests/thought-leadership/reader.test.ts`

**Interfaces:**
- Produces: `POSTS_ACTOR`; `slugOf(url: string): string | null`; `profileUrl(slug: string): string` (re-encodes non-Latin slugs); `postsInput(slug, since, max)`; `interface PersonPost { key; publishedAt; url; text; format: "text"|"image"|"carousel"|"video"|"link"|"article"; imageUrls: string[]; reactions: number|null; comments: number|null; reposts: number|null }`; `personPosts(items, slug): { posts: PersonPost[]; author: { name: string|null; headline: string|null } }`; `isLinkedInMediaUrl(url: string): boolean` (`media.licdn.com` and LinkedIn's other media hosts only).

- [ ] **Step 1: Failing tests:** Review Focus 2 URL forms; reposts and other authors dropped; formats mapped; author name and headline; empty or error payload → `posts: []`; `isLinkedInMediaUrl` refuses other hosts.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, import-free like `social-read/readers/linkedin.ts`.
- [ ] **Step 4: Run them and `supabase/tests/paid/cost-guard.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership reads a person's LinkedIn posts".

The fixture follows the actor's documented fields; the first live run (after Lital's yes) is compared with it and the mapping fixed if they differ.

### Task 5: The read job

**Files:**
- Create: `supabase/functions/thought-leadership/readJob.ts`
- Test: `supabase/tests/thought-leadership/readJob.test.ts` (uses `supabase/tests/social-read/memDb.ts`)

**Interfaces:**
- Consumes: Task 2 helpers, Task 4 reader, `ApifyClient`.
- Produces: `FIRST_READ_DAYS = 365`, `READ_MAX_POSTS = 100`, `LOOK_AGAIN_MINUTES = 3`, `GIVE_UP_MINUTES = 60`, `RUN_RETRIES = 2`, `MAX_LOOK_IMAGES = 8`; `async function runTlRead(db, job, deps: { now(): Date; apify(job): ApifyClient; fetchImage(url): Promise<Uint8Array | null>; storage }): Promise<JobOutcome>` (stages: start → look → store posts (upsert on `(person_id, key)`) → copy up to `MAX_LOOK_IMAGES` post images as candidates into `design-references/<clientId>/people/<personId>/candidates/` → queue `tl_learn` → done; writes `tl_reads` with `job_id`, `runs`, `usd`).

- [ ] **Step 1: Failing tests:** `stillRunnable` reasons end the job as skipped before any Apify call; start → `queued` with `available_at` +3 min and `deferred: true`, `person_id` kept in the returned payload; each stage that moves on returns `resetAttempts: true`; success stores posts, copies only LinkedIn-hosted images into `candidates/`, queues `tl_learn`, leaves the person `reading`; two failures → `read_failed`, `last_good_read_at` unchanged, no posts written; missing token → skipped; only reposts → posts 0, `tl_learn` still queued.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership read job".

### Task 6: The learning job

**Files:**
- Create: `supabase/functions/thought-leadership/learn/performance.ts`, `learn/prompts.ts`, `learn/learnJob.ts`
- Test: `supabase/tests/thought-leadership/learn.test.ts`

**Interfaces:**
- Consumes: `voiceSample`, `voiceProfilePrompt`, `parseVoiceProfile`, `parseOverallVoice`, `COPY_MIN_POSTS` (`_shared/voice/voice.ts`); `anthropicMessages`.
- Produces:
  - `engagement(p: PersonPost): number | null` (reactions + 2 × comments + 3 × reposts)
  - `performanceOf(posts: Array<PersonPost & { topic?: string }>, now: Date): { statements: Array<{ text: string; posts: number }>; enough: boolean }` (drops posts under 7 days; rolling median of the 10 nearest posts in time; log ratio; `enough` false under 15 posts; a band needs 5)
  - `async function runTlLearn(db, job, deps): Promise<JobOutcome>` with stages `voice` → `angles` (batches of 25 posts per run) → `topics` → `look` → `finish` (writes performance, sets `ready`, `last_good_read_at`, queues the first `tl_plan` when the person has no pieces); each stage one model call, skipped when not needed (voice with fewer than `COPY_MIN_POSTS`; look with no graphic images); never overwrites pinned or dropped topics, preferences or voice corrections.
  - The look stage sends the candidates in one call, which marks each `graphic` or `photo` and describes the graphics' style only, parsed into the `DesignStyleSynthesis` shape read by `_shared/design-prompts/flattenSynthesis.ts`; only graphics move to `people/<personId>/` and into `look.reference_paths`; `candidates/` is emptied; no graphics → `look = null`.
  - `async function runTlPref(db, job, deps): Promise<JobOutcome>` (merges unmerged `tl_signals` for the person with `mergePrompt` / `parseMergeOps` from `_shared/voice/voice.ts`, feature `tl.preferences`, one call; marks them merged; never touches `brand_voice_learnings`).

- [ ] **Step 1: Failing tests:** performance on fixed fixtures (7-day cut, rolling median, a viral post not setting the pattern, `enough` false at 14 posts, a band of 4 not stated); 3 posts → voice stage makes no call; angles stored per post in batches; a pinned topic kept and a dropped one never returned; look keeps two graphics and drops three photos, and only the two are referenced; look with only photos → null; `runTlPref` merges three signals in one call and writes no `brand_voice_learnings` row; a model failure → `read_failed` (never `ready` without a voice or fallback); finish queues `tl_plan` once.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, model calls through an injected `ask(cost, body)`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership learns voice, angles, topics, style and what performs".

### Task 7: Proof library

**Files:**
- Create: `supabase/functions/thought-leadership/proof/normalise.ts`, `proof/discover.ts`, `proof/proofJob.ts`
- No pricing change: the existing Firecrawl row (`resource: "*"`) prices the map.
- Test: `supabase/tests/thought-leadership/proof.test.ts`, fixtures: two real Firecrawl markdown pages saved from the first dry run, or hand-made ones with bold, links, tables, smart quotes and nbsp until then

**Interfaces:**
- Produces:
  - `normalise(s: string): string` (strip markdown emphasis, links to their text, table pipes; unify quotes and dashes; nbsp to space; collapse whitespace; lowercase)
  - `quoteFound(quote: string, page: string): boolean`
  - `ownDomain(url: string, site: string): boolean` (exact domain or subdomain; `evil-acme.com` is not `acme.com`)
  - `async function discoverPages(site: string, cost): Promise<string[]>` (Firecrawl map via `paid.fetch(cost, "firecrawl", "/v1/map", …)`, path filter `/case|customer|result|stor|press|news|blog/`, own domain only, at most 25)
  - `async function runTlProof(db, job, deps): Promise<JobOutcome>` (first stage maps the site when the job was queued for a site read, adding `pending` rows; then one stage per `pending` row of the client, oldest first: scrape → extract facts (one call) → keep facts whose quote is found → write `status = 'read'`, `facts`, `page_text` (normalised, first 50,000 characters), `outside_domain`; a failed scrape → `failed`; ends when no `pending` row is left, so rows added while it runs are read too)

- [ ] **Step 1: Failing tests:** `quoteFound` finds a quote across bold, a link, a line break and smart quotes, and refuses one that is not there; `ownDomain` cases; `discoverPages` filters and caps; a manual URL off the client's domain is stored with `outside_domain = true`; a non-http URL refused; a failed scrape marks the row `failed` and moves on; a `pending` row inserted mid-job is read before the job ends; `page_text` is stored normalised.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Page text goes into the extraction prompt inside a clearly marked source block.
- [ ] **Step 4: Run them and `cost-guard.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership builds a proof library from the company's pages".

### Task 8: The plan job

**Files:**
- Create: `supabase/functions/thought-leadership/plan/prompt.ts`, `plan/planJob.ts`
- Test: `supabase/tests/thought-leadership/plan.test.ts`

**Interfaces:**
- Produces:
  - `DEFAULT_CADENCE = { posts_per_week: 2, articles_per_month: 1 }`, `PLAN_WEEKS = 4`, `USED_ANGLES_CAP = 120`, `PROOF_PERSON_WEEKS = 8`, `PROOF_COMPANY_WEEKS = 3`, `STALE_DAYS = 7`
  - `type ProofOption = { ref: string; kind: "proof" | "own_post"; title: string; url: string | null; facts: Array<{ claim: string; quote: string }> }`
  - `openSlots(person, pieces, from: Date): Array<{ kind: "post" | "article"; date: string }>`
  - `usedAngles(input: { ownPosts; pieces; colleaguePieces; discarded }): string[]` (newest first, capped, discarded prefixed "rejected:"; colleague pieces in every status but discarded, published included)
  - `proofOptions(proof, ownPosts, recentUse, now): ProofOption[]` (drops items used by this person within 8 weeks or by the company within 3)
  - `planPrompt(...)`, `parsePlan(text, slots, options): Array<{ kind; planned_for; topic; angle; why_now; proof_ref: string | "opinion" }>` (drops unknown refs)
  - `async function runTlPlan(db, job, deps): Promise<JobOutcome>` (moves ideas and drafts older than `STALE_DAYS` past their date to `date_passed`; fills open slots; writes `idea` pieces with `proof_kind`, `proof_id` or `own_post_id`)

- [ ] **Step 1: Failing tests:** 8 posts and 1 article for 4 weeks; used angles include a colleague's and a "rejected:" line and stop at the cap; a proof item used by a colleague last week is not offered; empty proof library → options still include own posts, and "opinion" parses; an unknown ref dropped; a stale idea moved to `date_passed`; a second run with no open slots writes nothing.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership plans pieces four weeks ahead".

### Task 9: The draft job

**Files:**
- Create: `supabase/functions/thought-leadership/draft/prompt.ts`, `draft/checks.ts`, `draft/draftJob.ts`
- Test: `supabase/tests/thought-leadership/draft.test.ts`

**Interfaces:**
- Consumes: `voicePromptBlock`; `loadClientVoice` for the fallback voice; Task 2 `claim`.
- Produces:
  - `overlap(a: string, b: string, n = 5): number`, `maxOverlap(draft: string, docs: string[]): number`, `OVERLAP_LIMIT = 0.2`
  - `figuresOf(text: string): string[]` (percentages, amounts, numbers of 10 or more, normalised; years 1900 to 2100 and counts under 10 left out) and `unbackedFigures(draft: string, quotes: string[]): string[]`
  - `checkPrompt(draft, proof, used)`, `parseCheck(text): { new_view: boolean; sounds_like: boolean; notes: string[] }`
  - `async function runTlDraft(db, job, deps): Promise<JobOutcome>` stages: `claim` (Task 2 `claim` with the job id; allowed from `idea`, `draft`, `waiting_approval`, `approved`; sets `drafting`) → `write` (post: one call; article: `outline` then `sections`, two runs; snapshot proof facts on the piece) → `rules` (max overlap against own posts, the company's pieces and the proof item's `page_text`; figures) → at most one `rewrite` → `check` (separate call, isolated input) → at most one `rewrite` → `save` (new `tl_piece_versions` row, `current_version_id`, status `draft`, `image_source = 'pending'`, queue `tl_image`, release the claim)
  - Article output fields: `title`, `seo_title` (≤ 60), `seo_description` (≤ 160), `sections[{ heading, body }]` with inline proof links; the first two sentences state the claim.

- [ ] **Step 1: Failing tests:** overlap identical 1 and unrelated 0; a draft copying the proof page text above the limit → one rewrite; a percentage not in the quotes → one rewrite, then saved with the figure marked; "in 2026" and "3 lessons" are not figures; the check stage's prompt contains no plan reasoning; a claim held by an open job is not taken and one held by a failed job is; New copy on an `approved` piece claims it and saves a `draft`; an opinion piece with a percentage fails the figure rule; an article takes two write runs; SEO title over 60 is rewritten; save queues `tl_image` and keeps `piece_id` in every returned payload.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and `src/test/copyWritersUseVoice.test.ts`, expect PASS** (teach that test that a person's voice counts, if it flags the new files).
- [ ] **Step 5: Commit** "Thought leadership drafts and checks posts and articles".

### Task 10: Images

**Files:**
- Modify: `supabase/functions/generate-post-image/index.ts` (optional `person_id`), `supabase/functions/_shared/design-prompts/resolveBrand.ts:75-110` (optional `person?: { synthesis; referencePaths }` overriding the client's synthesis and references)
- Create: `supabase/functions/thought-leadership/imageJob.ts`
- Test: `supabase/tests/thought-leadership/image.test.ts`, `supabase/tests/_shared/resolveBrandPerson.test.ts`

**Interfaces:**
- Produces:
  - In `generate-post-image`: with `person_id`, load `tl_people` by id, refuse (400) unless its `client_id` equals the call's `client_id`, use its `look` and only `look.reference_paths`; brand book colour and type rules dropped only when the person has a look; the prompt gains "no realistic people, faces or events". Its first-pipeline refusal (`index.ts:232`) answers with `code: "reference_pipeline_v1"` added next to the existing message (additive).
  - `async function runTlImage(db, job, deps: { call: typeof callFunction; env: CallEnv }): Promise<JobOutcome>` (acts for the job's requesting user, or the person's `created_by` after `user_can_access_client` holds for them; calls `generate-post-image` with `person_id`, which then always uses the Gemini backend (fast, inline; Higgsfield stays for the calendar's creative plans); request timeout 120 s through a `fetchImpl` with an abort signal, leaving room to store the image before the gateway cut; decodes the `data:` URL to `generated-media/<clientId>/tl/<pieceId>-<n>.png`; sets `image_path`, `image_source = 'generated'`, a new version; `code: "reference_pipeline_v1"` → `image_source = 'none'`, logged)

- [ ] **Step 1: Failing tests:** `resolveBrandContext` without `person` returns exactly what it did before for a fixed client row (snapshot); with `person` the synthesis and paths are the person's; `generate-post-image` with a person of another client → 400; `runTlImage` stores the decoded image and makes a new version; a v1 refusal → `image_source = 'none'` and done; an approved piece getting a new image goes back to `waiting_approval` (via Task 11's version rule).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and the existing `generate-post-image` tests, expect PASS.**
- [ ] **Step 5: Commit** "A thought leadership piece gets an image in the person's graphic style".

### Task 11: Actions

**Files:**
- Create: `supabase/functions/thought-leadership/actions/people.ts`, `actions/pieces.ts`, `actions/proof.ts`, `actions/admin.ts`, `actions/estimate.ts`, `actions/limits.ts`, `actions/preferences.ts`
- Test: `supabase/tests/thought-leadership/actions.test.ts`

**Interfaces:**
- Produces one handler per `TlAction`, `(db, caller: TlCaller, target: Target, body) => Promise<unknown>`:
  - `person.add {client_id, linkedin_url, role?, expertise?, about?}`: `slugOf` or 400; archived same slug → restored; active duplicate → 409; over 10 active → 429; queues `tl_read` only when `spendOn`, and `tl_proof` too when it is the client's first person and the client has no proof; 202.
  - `person.link {person_id, user_id|null}`: a client user of that company (role `client` and `user_can_access_client(_user, _client)` true, that function reimplementing `is_client_member` for the given user, role and restricted-session checks included) may be linked by staff; a staff account only by an admin; writes `tl_person_links`; resets the person's `approved` and `waiting_approval` pieces to `draft`.
  - `person.linkable_users {person_id}`: staff only; the company's client users, plus staff accounts for an admin.
  - `person.read`: client user within 7 days of `last_good_read_at` → 429.
  - `person.delete` (admin): rows, `design-references/<clientId>/people/<personId>/`, the person's piece images.
  - `proof.refresh`: client user once per 7 days per client → 429. `plan.extend`: client user once a day per person → 429.
  - `piece.draft`, `piece.new_copy {note?}`, `piece.new_image`: limits, queue the job, 202; a note, edit, pin or drop writes a `tl_signals` row and queues `tl_pref` (no model call in the request).
  - `piece.edit`, `piece.upload_image`: refused with 409 while the piece is `drafting`; new version; when the editor is not the linked person and the piece is `approved` or `waiting_approval` → `waiting_approval`; when the editor is the linked person → `approved` at the new version.
  - `piece.send`: the linked person sending their own version → `approved` at that version; anyone else → `waiting_approval`.
  - `piece.approve`: `approved_version_id = current_version_id`.
  - `piece.mark_posted {url}`: host `linkedin.com` or `*.linkedin.com`; linked person → requires `approved_version_id = current_version_id`; unlinked → allowed, `posted_without_approval = true`.
  - `client.switch {on}` (admin): sets the column; turning it on queues `tl_proof` when `spendOn`.
  - `spend.switch {on, client_id?}` (admin): without `client_id` sets `tl_spend_approved`, with it sets `clients.tl_spend_allowed`; turning spend on queues, for the client (or, for the global switch, every client with `tl_spend_allowed`): `tl_read` for people in `new` or left `read_failed` by a `spend_off` skip, and `tl_proof` for an enabled client with no read proof or with `pending` rows.
  - `estimate {client_id}` (staff): first read, learning, proof and plan per person and the monthly cost at the default cadence, from `_shared/cost/pricing.ts` and the actor's price (USD 0.002 a post, marked as an estimate), with fixed token assumptions per call kind written in the file; makes no paid call.

- [ ] **Step 1: Failing tests:** each happy path; company URL 400; duplicate 409; 11th person 429; restore of an archived slug; `person.add` with spend off queues nothing, and `spend.switch` on then queues the read; staff linking a person to their own staff account refused, an admin allowed; a link change resetting approvals; approval then staff edit → `waiting_approval`; the person's own edit after approval → `approved` at the new version; an edit while `drafting` → 409; New image after approval → `waiting_approval`; a note writes a signal and makes no model call; mark posted for a linked person without approval → 409; `https://evil.com/linkedin.com/x` refused; sixth New copy in a day → 429; `estimate` makes zero paid calls.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership actions: people, linking, approval by version, limits, estimate".

### Task 12: Screens

**Files:**
- Modify: `src/components/layout/AppSidebar.tsx:30-45`, `src/App.tsx`, `src/lib/navigationSection.ts`, the admin client setup page (switch), `src/integrations/supabase/types.ts` (regenerated shape for the new tables)
- Create: `src/hooks/useThoughtLeadership.ts`, `src/pages/ThoughtLeadershipIndex.tsx`, `src/pages/ClientThoughtLeadership.tsx`, `src/pages/ThoughtLeadershipPerson.tsx`, `src/components/thought-leadership/{PeopleList,AddPersonDialog,PieceEditor,ArticleEditor,VoiceAndTopics,LinkPersonDialog,ThoughtLeadershipGate}.tsx`
- Test: `src/test/thoughtLeadership/*.test.tsx`

**Interfaces:**
- Consumes: actions via `supabase.functions.invoke("thought-leadership", { body: { action, ... } })`; table reads through the supabase client.
- Produces: `useThoughtLeadershipVisible(): boolean`; `ThoughtLeadershipGate` (client user on a switched-off client → redirect to their dashboard).

- [ ] **Step 1: Failing tests:** sidebar entry for staff, for a client user with the switch on, not with it off; the gate redirects; Approve only for the linked person; the link dialog only for staff; Copy article puts `text/html` (h2, p, ul, a) and a plain-text fallback on the clipboard; Download cover present; the waiting count shows; an outside-source proof shows its label; no rendered text matches `/[—–]/` or names the tool's own state.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, following the Calendar section's index-then-client pattern and the Intercept design system. Article bodies render as text, never raw HTML.
- [ ] **Step 4: Run them, then `npx tsc --noEmit -p tsconfig.app.json`, expect PASS.**
- [ ] **Step 5: Commit** "The Thought leadership section".

### Task 13: Whole-branch checks

- [ ] **Step 1:** Rebase on `origin/main` (other sessions merged migrations since this branch started); renumber the migration if a later one exists.
- [ ] **Step 2:** `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true`. Expected: only failures that are also on main, none new.
- [ ] **Step 3:** `npx tsc --noEmit -p tsconfig.app.json` and `npm run lint`: no new errors.
- [ ] **Step 4:** Hand over to superpowers:requesting-code-review for the whole branch.
