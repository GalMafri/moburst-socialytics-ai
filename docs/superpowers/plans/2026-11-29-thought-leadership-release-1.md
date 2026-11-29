# Thought leadership, release 1 (drafting) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: draft, written before the spec is approved so the review skills can test the design against the code. Not to be executed until Lital approves the spec.

**Goal:** Release 1 of the Thought leadership tab: people, reading their LinkedIn posts, learning their voice, look, performance and topics, a proof library, a rolling plan, drafts with images and an originality check, editing and in-app approval. Nothing posts to LinkedIn.

**Architecture:** One new edge function, `thought-leadership`, holds every action and job mode, in small files by responsibility. It reuses `_shared/voice/voice.ts` (pure prompt and parse functions), `_shared/apify/client.ts` (start-then-look), `_shared/net/firecrawl.ts`, `_shared/anthropic.ts`, and calls `generate-post-image` as the project. The scheduled-jobs worker hands `tl_*` jobs to the function (`runElsewhere`). Tables are readable by the company and staff, written only by the function.

**Tech Stack:** Supabase Postgres + RLS, Deno edge functions, React 18 + Vite + TanStack Query + shadcn/ui, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-thought-leadership-design.md`

## Global Constraints

- Every paid call goes through `paid.fetch` or `_shared/anthropic.ts` with `costCtx({ clientId: <the person's client>, feature, actor, executionId })`. Features: `tl.read`, `tl.voice`, `tl.topics`, `tl.look`, `tl.proof`, `tl.plan`, `tl.draft`, `tl.article`, `tl.check`; images keep `post.image` inside `generate-post-image`. Never `clientId: null`.
- Model for every Claude call: `claude-opus-5-5` (`COPY_MODEL` in `_shared/voice/load.ts`), already priced.
- New Apify actor `harvestapi/linkedin-profile-posts` listed in `APIFY_ACTORS.owned` before any code runs it.
- No new code in `_shared` beyond the job kinds; `_shared` is 3,714,870 bytes and the limit is 4,000,000 bytes per function (`supabase/tests/_shared/packaging.test.ts`).
- `thought-leadership` is listed in `INTERNAL_ONLY` (`supabase/functions/api/internal-only.ts`) with the reason "new feature; public actions come later".
- Screen copy: plain words, no em dashes, no on-screen note about the tool's own state or limits (hide what cannot work, log the reason).
- No cron in this release: the weekly plan's enqueuer exists but nothing schedules it until Lital says yes to the ongoing spend.
- Tests: `nice -n 19 npx vitest run <path> --pool=forks --poolOptions.forks.singleFork=true`. One test run at a time.
- Commit after every task, message in plain words, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A person with 0 to 4 usable posts (new to LinkedIn, or only reposts): the read succeeds, the voice falls back to profile plus company voice, drafts still come out. Test in Task 5 and Task 6.
2. LinkedIn profile URLs in every form people paste (`https://linkedin.com/in/x/`, `https://www.linkedin.com/in/x?utm=…`, `https://il.linkedin.com/in/x`, a percent-encoded non-Latin slug, a company URL by mistake): one stored slug, the company URL refused. Test in Task 4.
3. Double clicks and retries: two "New image" or "Draft now" clicks start one paid run, not two. Test in Task 10 and Task 11.
4. A company with no case studies on its site: the plan never invents a result; pieces rest on the person's own stated experience (their posts and profile) instead. Test in Task 8 and Task 9.
5. A client user of another company, or any client user while the switch is off: sees nothing and can do nothing. Test in Task 3 and Task 12.

---

### Task 1: Migration and its test

**Files:**
- Create: `supabase/migrations/20261130090000_thought_leadership.sql`
- Test: `supabase/tests/thought-leadership/migration.test.ts`

**Interfaces:**
- Produces: tables `tl_people`, `tl_person_posts`, `tl_reads`, `tl_proof`, `tl_pieces`, `tl_piece_versions` with the columns in spec section 10, plus `tl_people.auto_draft boolean not null default true` (spec 8.5) and `client_id` on every child table (Step 3); `clients.thought_leadership_enabled`; SQL function `public.tl_visible(_client_id uuid) returns boolean` (true when `can_access_client(_client_id)` and (`is_moburst_staff()` or the client's switch is on)); SQL function `public.enqueue_tl_plan_jobs() returns integer` (one `tl_plan` job per ready, non-archived, auto-draft person in an enabled client, deduped per ISO week); job kinds `tl_read`, `tl_plan`, `tl_draft`, `tl_proof`.

- [ ] **Step 1: Write the failing test** `migration.test.ts`, reading the file as text like `supabase/tests/social-read/migration.test.ts`:
  - `is additive and safe to run twice`: no `drop table|drop column|truncate|delete from`; every `create table` and `create index` uses `if not exists`; `add column if not exists thought_leadership_enabled boolean not null default false`.
  - `lets the company and staff read and only the service role write`: `revoke all on public.%I from anon, authenticated`, `grant select on public.%I to authenticated`, no `grant (insert|update|delete) … to authenticated`; each of the six tables has a select policy using `public.tl_visible(`.
  - `keeps OAuth sessions and demo rows out`: each table has the three `"OAuth sessions cannot …"` restrictive policies and `"Demo rows are for admins only"` using `public.is_demo_client(client_id)` (child tables through their person's client).
  - `adds the four job kinds and schedules nothing`: `array['tl_plan', 'tl_proof', 'tl_read', 'tl_draft']` appended as in `20261126180000_social_reads.sql`; no `cron.schedule`; no `insert into public.scheduled_jobs` outside `enqueue_tl_plan_jobs`.
  - `dedupes pieces and posts`: `unique (client_id, linkedin_slug)` on `tl_people`, `unique (person_id, key)` on `tl_person_posts`.
- [ ] **Step 2: Run it, expect FAIL** (file missing).
- [ ] **Step 3: Write the migration.** Child tables without `client_id` (`tl_person_posts`, `tl_reads`, `tl_piece_versions`) carry `client_id` too, filled by the function, so every policy is one `tl_visible(client_id)` call. (Plan's call: simpler and faster policies than joins.)
- [ ] **Step 4: Run it, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership: tables, the client switch and the job kinds".

### Task 2: Job wiring

**Files:**
- Modify: `supabase/functions/_shared/scheduled-jobs/types.ts:3-4` (add `"tl_read" | "tl_plan" | "tl_draft" | "tl_proof"` to `JobKind`)
- Modify: `supabase/functions/run-scheduled-jobs/index.ts:182` (labels) and `:293` (cases)
- Test: `supabase/tests/run-scheduled-jobs/tlHandOff.test.ts`

**Interfaces:**
- Produces: the worker calls `runElsewhere("thought-leadership", job)` for the four kinds; the function answers a `JobOutcome`.

- [ ] **Step 1: Failing test** `hands every tl_ job to thought-leadership`: read `run-scheduled-jobs/index.ts` as text; for each kind expect `case "<kind>": return runElsewhere("thought-leadership", job);` and a label entry.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Add the kinds, labels (`"thought leadership read"`, `"thought leadership plan"`, `"thought leadership draft"`, `"proof library read"`) and cases.**
- [ ] **Step 4: Run it and `supabase/tests/_shared/packaging.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "The worker hands thought leadership jobs to their own function".

### Task 3: The function's door and access rules

**Files:**
- Create: `supabase/functions/thought-leadership/index.ts`, `access.ts`, `http.ts`
- Modify: `supabase/functions/api/internal-only.ts` (add `"thought-leadership"`)
- Test: `supabase/tests/thought-leadership/access.test.ts`

**Interfaces:**
- Produces:
  - `type TlAction = "person.add" | "person.archive" | "person.update" | "person.link" | "person.read" | "proof.add" | "proof.remove" | "proof.refresh" | "plan.extend" | "piece.draft" | "piece.edit" | "piece.new_copy" | "piece.new_image" | "piece.send" | "piece.approve" | "piece.mark_posted" | "piece.discard" | "client.switch" | "estimate"`
  - `interface TlCaller { userId: string; staff: boolean; admin: boolean; viaSecret: boolean }`
  - `function allowed(action: TlAction, caller: TlCaller, ctx: { switchOn: boolean; member: boolean; canWrite: boolean; linkedUserId: string | null }): boolean`
  - `async function callerFor(req: Request, clientId: string): Promise<TlCaller>` built on `requireMember` plus a role read (`user_roles`).
  - `index.ts`: `POST {"mode":"job","job":ScheduledJob}` with the operational secret (as `social-read/index.ts`), or `POST {"action":TlAction, ...}` with a user's token.
- Rules (spec section 7, `allowed`): `client.switch` admin only. Staff need `canWrite`. A client user needs `member` and `switchOn`. `piece.approve` needs `caller.userId === linkedUserId` (staff or client). `person.read` for a client user is limited to once in 7 days (checked in Task 5, not here). OAuth tokens are already refused by `requireMember`.

- [ ] **Step 1: Failing test** `access.test.ts`, a table of cases asserting `allowed(...)`:
  - admin `client.switch` true; moburst_user `client.switch` false.
  - moburst_user with `canWrite` false: every action false.
  - client member, switch off: every action false.
  - client member, switch on: `person.add` true, `piece.approve` false when not linked, true when `linkedUserId === userId`.
  - client of another company (`member` false): false for all.
  - staff linked as the person (Moburst's own people): `piece.approve` true.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement `allowed` and `callerFor`; `index.ts` routes actions to handlers added by later tasks (unknown action → 400), maps `AuthzError` to its status, never echoes a stack.**
- [ ] **Step 4: Run it and `supabase/tests/api/actions-coverage.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership: who may do what".

### Task 4: The profile posts reader

**Files:**
- Create: `supabase/functions/thought-leadership/reader.ts`
- Create: `supabase/tests/thought-leadership/fixtures/profile-posts.json` (a payload in the actor's documented output shape: `type, id, linkedinUrl, content, author{publicIdentifier,name,info,linkedinUrl}, postedAt{date,timestamp}, postImages[{url}], document, article, repost, engagement{likes,comments,shares,reactions[]}`)
- Modify: `supabase/functions/_shared/paid/config.ts` (`APIFY_ACTORS.owned` += `{ name: "harvestapi/linkedin-profile-posts", note: "thought leadership: a person's posts" }`)
- Test: `supabase/tests/thought-leadership/reader.test.ts`

**Interfaces:**
- Produces:
  - `const POSTS_ACTOR = { id: "harvestapi~linkedin-profile-posts", name: "harvestapi/linkedin-profile-posts", timeoutSecs: 600, memoryMbytes: 512 }`
  - `function slugOf(url: string): string | null` (lowercased, decoded `/in/<slug>`; null for anything else, company URLs included)
  - `function profileUrl(slug: string): string` → `https://www.linkedin.com/in/<slug>`
  - `function postsInput(slug: string, since: string, max: number): Record<string, unknown>` (reposts off, comments and reactions scraping off)
  - `interface PersonPost { key: string; publishedAt: string; url: string | null; text: string; format: "text"|"image"|"carousel"|"video"|"link"|"article"; imageUrls: string[]; reactions: number | null; comments: number | null; reposts: number | null }`
  - `function personPosts(items: unknown[], slug: string): { posts: PersonPost[]; author: { name: string | null; headline: string | null } }` (only the person's own posts; reposts dropped)

- [ ] **Step 1: Failing tests:** `slugOf` on the five URL forms in Review Focus 2 (same slug for the first four, the percent-encoded slug decoded, `null` for `/company/acme`); `personPosts` keeps own posts, drops a repost and another author's post, maps formats, keeps every image URL, reads reactions/comments/reposts, returns the author's name and headline; an empty or error payload gives `posts: []`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, as small and import-free as `social-read/readers/linkedin.ts`.
- [ ] **Step 4: Run it and `supabase/tests/paid/cost-guard.test.ts`, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership reads a person's LinkedIn posts".

Note for the first live dry run: the fixture follows the actor's documented fields; the first real run (after Lital's yes) is compared with it, and the mapping fixed if they differ.

### Task 5: The read job

**Files:**
- Create: `supabase/functions/thought-leadership/readJob.ts`
- Test: `supabase/tests/thought-leadership/readJob.test.ts` (uses `supabase/tests/social-read/memDb.ts`)

**Interfaces:**
- Consumes: Task 4 reader; `ApifyClient` from `_shared/apify/client.ts`.
- Produces:
  - `const TL_READ_FEATURE = "tl.read"`, `FIRST_READ_DAYS = 365`, `READ_MAX_POSTS = 100`, `LOOK_AGAIN_MINUTES = 3`, `GIVE_UP_MINUTES = 60`, `RUN_RETRIES = 2`, `REFRESH_DAYS = 7`
  - `async function runTlRead(db, job: ScheduledJob, deps: { now(): Date; apify(job: ScheduledJob): ApifyClient }): Promise<JobOutcome>` (payload `{ person_id, state? }`, same start-then-look as `social-read/readJob.ts`)
  - `async function queueRead(db, personId: string, clientId: string, now: Date, by: TlCaller): Promise<{ queued: boolean; reason?: "recent_read" }>` (refuses a client user within `REFRESH_DAYS` of `last_read_at`; staff always allowed; one queued or running `tl_read` per person)
  - On success: upsert `tl_person_posts` on `(person_id, key)`, set `tl_people.headline` if empty, `last_read_at`, status `ready`, then queue the learning (Task 6) in the same job's final step.

- [ ] **Step 1: Failing tests:** start → `waiting` with `available_at` +3 min; succeeded run → posts stored and person `ready`; failed run retried twice then `tl_reads.status = 'failed'`, person `read_failed`, never zero posts written as success; missing token → `skipped` with reason; a second `queueRead` while one is queued → `queued: false`; client user refresh within 7 days → `recent_read`; a person with only reposts → `ready` with 0 posts (Review Focus 1).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Cost context `costCtx({ clientId: job.client_id, feature: TL_READ_FEATURE, actor: "schedule", executionId: job.id })` set in `index.ts` as `social-read` does.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership read job".

### Task 6: Learning (voice, performance, topics, look)

**Files:**
- Create: `supabase/functions/thought-leadership/learn/performance.ts`, `learn/voice.ts`, `learn/topics.ts`, `learn/look.ts`, `learn/run.ts`
- Test: `supabase/tests/thought-leadership/learn.test.ts`

**Interfaces:**
- Consumes: `voiceSample`, `voiceProfilePrompt`, `parseVoiceProfile`, `parseOverallVoice`, `COPY_MIN_POSTS` from `_shared/voice/voice.ts`; `anthropicMessages` from `_shared/anthropic.ts`.
- Produces:
  - `function engagement(p: PersonPost): number | null` = reactions + 2 × comments + 3 × reposts (null when all three are null)
  - `interface Performance { median: number | null; top: PersonPost[]; bottom: PersonPost[]; byFormat: Record<string, number>; byLength: Record<"short"|"medium"|"long", number>; notes: string[] }` from `function performanceOf(posts: PersonPost[]): Performance` (top and bottom fifth by engagement relative to the median; bands short < 400 chars, long > 1200)
  - `async function learnVoice(db, person, posts, cost): Promise<PlatformVoice | null>` (fewer than `COPY_MIN_POSTS` usable posts → null, and the draft step uses profile plus `loadClientVoice` instead)
  - `async function learnTopics(db, person, performance, pillars, trends, cost): Promise<Array<{ topic: string; why: string; pinned: boolean }>>` (4 to 8; keeps topics people pinned; never brings back a dropped one)
  - `async function learnLook(db, person, imageUrls: string[], cost): Promise<{ summary: string; reference_paths: string[] } | null>` (at most 8 images copied to `design-references/people/<personId>/`; none → null)
  - `async function runLearning(db, personId, deps): Promise<void>` writes `voice`, `performance`, `topics`, `look` on `tl_people`.
  - Trends input: read from what Trends already stored for LinkedIn (the builder finds the table in `_shared/trends`), no Apify run.

- [ ] **Step 1: Failing tests:** `engagement` weights; `performanceOf` on a fixed list gives the expected top, bottom and bands; `learnVoice` with 3 posts returns null and makes no model call; with 10 posts sends one call whose prompt contains the posts' text and parses the answer; `learnTopics` keeps a pinned topic and excludes a dropped one; `learnLook` with no images returns null and copies nothing.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, model calls through an injected `ask(cost, body)` so tests use a fake.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership learns a person's voice, look, topics and what performs".

### Task 7: Proof library

**Files:**
- Create: `supabase/functions/thought-leadership/proof/discover.ts`, `proof/read.ts`, `proof/job.ts`
- Test: `supabase/tests/thought-leadership/proof.test.ts`

**Interfaces:**
- Consumes: `searchWeb`, `scrapeMarkdown` from `_shared/net/firecrawl.ts`.
- Produces:
  - `async function discoverPages(clientSite: string, cost): Promise<string[]>` (`searchWeb` with `site:<domain> case study OR results OR customer story OR press`, own-domain URLs only, at most 15)
  - `interface ProofFact { claim: string; quote: string }`
  - `async function readProof(url: string, cost, ask): Promise<{ title: string; published_on: string | null; facts: ProofFact[] } | null>` (scrape, one Claude call extracting facts, then **drops every fact whose `quote` is not a verbatim substring of the page text**)
  - `async function runProofJob(db, job, deps): Promise<JobOutcome>` (payload `{ client_id, urls?: string[] }`; writes `tl_proof` rows; `manual_url` kind for a URL a person added)
- Persons' own experience as proof (Review Focus 4): a person's own post or profile counts as a proof item of kind `own_post` / `own_profile`, created on the fly in Task 8 from `tl_person_posts`, never written to `tl_proof`. (Plan's call; see the spec change note at the end.)

- [ ] **Step 1: Failing tests:** `readProof` keeps a fact whose quote is in the page and drops one whose quote is not; a page that fails to scrape gives null; `discoverPages` drops other domains and caps at 15; `runProofJob` with a person-added URL writes `manual_url`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership builds a proof library from the company's own pages".

### Task 8: The plan

**Files:**
- Create: `supabase/functions/thought-leadership/plan/prompt.ts`, `plan/plan.ts`
- Test: `supabase/tests/thought-leadership/plan.test.ts`

**Interfaces:**
- Produces:
  - `const DEFAULT_CADENCE = { posts_per_week: 2, articles_per_month: 1 }`, `PLAN_WEEKS = 4`
  - `function usedAngles(posts: PersonPost[], pieces: Array<{ angle: string | null; topic: string | null }>): string[]`
  - `function planPrompt(input: { person; voice; performance; topics; proof: ProofOption[]; used: string[]; slots: Array<{ kind: "post"|"article"; date: string }> }): string`
  - `type ProofOption = { ref: string; kind: "site_page"|"case_study"|"manual_url"|"own_post"|"own_profile"; title: string; url: string | null; facts: ProofFact[] }`
  - `function parsePlan(text: string, slots, proof: ProofOption[]): Array<{ kind; planned_for; topic; angle; why_now; proof_ref }>` (drops an item whose `proof_ref` is not in `proof`)
  - `async function runPlanJob(db, job, deps): Promise<JobOutcome>` (fills open slots for the next `PLAN_WEEKS` weeks only; writes `tl_pieces` with status `idea`; `proof_id` set for `tl_proof` refs, own-post refs stored in `check.proof_ref`)

- [ ] **Step 1: Failing tests:** slots for 4 weeks at the default cadence are 8 posts and 1 article; `planPrompt` contains every used angle and every proof fact's claim; `parsePlan` drops an item citing an unknown proof ref; with an empty proof library the options still include the person's own posts (Review Focus 4); a second run with no open slots writes nothing.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership plans pieces four weeks ahead".

### Task 9: Drafting and the originality check

**Files:**
- Create: `supabase/functions/thought-leadership/draft/prompt.ts`, `draft/originality.ts`, `draft/draft.ts`
- Test: `supabase/tests/thought-leadership/draft.test.ts`

**Interfaces:**
- Consumes: `voicePromptBlock` from `_shared/voice/voice.ts`; `loadClientVoice` from `_shared/voice/load.ts` (fallback voice).
- Produces:
  - `function overlap(a: string, b: string, n = 5): number` (share of a's word n-grams found in b, 0 to 1)
  - `const OVERLAP_LIMIT = 0.2` (plan's call, tested)
  - `function draftPrompt(piece, person, voiceBlock: string, proof: ProofOption, examples: PersonPost[]): string`
  - `function checkPrompt(draft, proof: ProofOption, used: string[]): string` and `function parseCheck(text: string): { new_view: boolean; figures_backed: boolean; sounds_like: boolean; notes: string[] }`
  - `async function runDraft(db, pieceId: string, deps): Promise<"drafted" | "already">` (status `idea` → `drafting` → `draft`, guarded by an update `where status = 'idea'` so a second call returns `already`; at most one rewrite for overlap and one for a failed check; stores `check`)
  - `async function runDraftJob(db, job, deps): Promise<JobOutcome>` (pieces 10 days out or less)
  - Post output: `hook, body, hashtags (0 to 3)`. Article output: `title, standfirst, sections[{heading, body}]`.

- [ ] **Step 1: Failing tests:** `overlap` of identical text 1, unrelated 0; a draft above `OVERLAP_LIMIT` against a past post triggers exactly one rewrite; a failed check triggers one rewrite, then the piece is stored with the failed notes; a figure in the draft not present in the proof facts makes `figures_backed` false in the stored check; a second `runDraft` on the same piece returns `already` and makes no model call (Review Focus 3).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership drafts posts and articles and checks them for originality".

### Task 10: Images through the existing pipeline

**Files:**
- Modify: `supabase/functions/generate-post-image/index.ts` (read optional `person_look` from the body; pass it to `resolveBrandContext`)
- Modify: `supabase/functions/_shared/design-prompts/resolveBrand.ts:75-110` (an optional `personLook?: { summary: string; referencePaths: string[] }` argument that, when present, replaces the client's references and synthesis; nothing else changes)
- Create: `supabase/functions/thought-leadership/images.ts`
- Test: `supabase/tests/thought-leadership/images.test.ts`, `supabase/tests/_shared/resolveBrandPersonLook.test.ts`

**Interfaces:**
- Produces:
  - `async function makeImage(db, piece, person, deps: { call: typeof callFunction; env: CallEnv; actAs: string }): Promise<{ image_url: string } | { busy: true }>` (one in flight per piece via `image_job_id` claim; decodes the returned `data:` URL and stores it at `generated-media/<clientId>/tl/<pieceId>-<n>.png`; public URL into `tl_pieces.image_url`)
  - Body sent: `{ client_id, platform: "linkedin", format: piece.kind === "article" ? "article_cover" : "single_image", prompt, post: { copy }, person_look }`

- [ ] **Step 1: Failing tests:** `resolveBrandContext` without `personLook` returns exactly what it returned before for a fixed client row (snapshot of the current output); with `personLook` the references are the person's paths and the synthesis is the summary; `makeImage` stores the decoded image and sets `image_url`; two concurrent `makeImage` calls produce one `generate-post-image` call and one `{ busy: true }`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Check first which `format` values `platformDesignSpec` accepts for `linkedin`; use the closest existing one for an article cover rather than adding a format. (Builder confirms.)
- [ ] **Step 4: Run them and the existing `generate-post-image` tests, expect PASS.**
- [ ] **Step 5: Commit** "A thought leadership piece gets an image in the person's own look".

### Task 11: Piece actions and the estimate

**Files:**
- Create: `supabase/functions/thought-leadership/actions/people.ts`, `actions/pieces.ts`, `actions/proof.ts`, `actions/estimate.ts`
- Test: `supabase/tests/thought-leadership/actions.test.ts`

**Interfaces:**
- Produces handlers for every `TlAction` in Task 3, each `(db, caller, body) => Promise<Response-body>`:
  - `person.add {client_id, linkedin_url, role?, linked_user_id?}` → `{ person }`, refuses a URL `slugOf` rejects and a duplicate slug in the client; queues the first read.
  - `person.link {person_id, user_id}`: the user must be able to access the client.
  - `piece.edit {piece_id, body|sections|title|hook}` → new `tl_piece_versions` row, `edited_by`; an approved piece edited by someone else goes back to `waiting_approval`.
  - `piece.send` → `waiting_approval`; `piece.approve` → `approved` (only the linked user; drafted and last edited by the person themself counts as approved on send).
  - `piece.new_copy {piece_id, note?}` and `piece.new_image` reuse Task 9 and Task 10 with their double-click guards; the note feeds the person's `preferences`.
  - `piece.mark_posted {piece_id, url}` → `published` with `published_url` (must be a `linkedin.com` URL).
  - `estimate {client_id}` → per person and in total: posts to read (from Apify's actor price, unit USD 0.002 a post, marked as an estimate), expected Claude calls for the first learning and plan, and the monthly cost at the default cadence, each Claude call priced from `_shared/cost/pricing.ts` with a fixed token assumption per call kind documented in the file. Spends nothing.

- [ ] **Step 1: Failing tests:** each handler's happy path; `person.add` with a company URL → 400; duplicate slug → 409; approval by a non-linked user → 403; edit after approval by staff → back to `waiting_approval`; `mark_posted` with a non-LinkedIn URL → 400; `estimate` makes no paid call (the fake `paid` records zero calls) and returns a total.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** "Thought leadership: editing, approval, posting by hand and a spend estimate".

### Task 12: Screens

**Files:**
- Modify: `src/components/layout/AppSidebar.tsx:30-45` (entry after Calendar), `src/App.tsx` (routes `/thought-leadership`, `/clients/:id/thought-leadership`, `/clients/:id/thought-leadership/:personId`), `src/lib/navigationSection.ts`
- Create: `src/hooks/useThoughtLeadership.ts`, `src/pages/ThoughtLeadershipIndex.tsx`, `src/pages/ClientThoughtLeadership.tsx`, `src/pages/ThoughtLeadershipPerson.tsx`, `src/components/thought-leadership/PieceEditor.tsx`, `PeopleList.tsx`, `VoiceAndTopics.tsx`, `AddPersonDialog.tsx`, `ClientSwitch.tsx` (admin, in client setup)
- Test: `src/test/thoughtLeadership/*.test.tsx`

**Interfaces:**
- Consumes: the function's actions through `supabase.functions.invoke("thought-leadership", { body: { action, ... } })`; table reads through the supabase client (RLS does the scoping).
- Produces: `useThoughtLeadershipVisible(): boolean` (staff: true; client user: true when any of their clients has the switch on).

- [ ] **Step 1: Failing tests:**
  - sidebar shows "Thought leadership" to staff, to a client user whose client has the switch on, and not to one whose client has it off (Review Focus 5);
  - the piece editor shows Approve only to the linked person, "Send to <first name>" to others;
  - the article editor has Copy article and Open LinkedIn's editor, and a link field;
  - no rendered text matches `/[—–]/`, and no text mentions the tool's own state ("not configured", "unavailable", "limit").
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, following the Calendar section's index-then-client pattern and the Intercept design system already used.
- [ ] **Step 4: Run them, then `npx tsc --noEmit -p tsconfig.app.json`, expect PASS.**
- [ ] **Step 5: Commit** "The Thought leadership section".

### Task 13: Whole-branch checks

- [ ] **Step 1:** `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true`. Expected: only the 5 failures already on main (trend themes, strategy edit sheet, usage tables), none new.
- [ ] **Step 2:** `npx tsc --noEmit -p tsconfig.app.json` and `npm run lint`: no new errors.
- [ ] **Step 3:** Commit any fix, then hand over to superpowers:requesting-code-review.

---

## Spec change this plan needs

Review Focus 4 adds a proof kind the spec does not have: a piece may rest on the person's own stated experience (one of their posts or their profile) when the company's pages give nothing to cite. Without it, a client with no case studies on its site gets no plan at all. The spec's section 8.4 should say so before approval.
