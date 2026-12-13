# Satellite publisher: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the Satellites tool links a Satellite site through the Socialytics API, and Socialytics then reads the site's brand, plans each week of posts from the site's own articles, makes the designs, and serves the posts for review, publishing and result reporting.

**Architecture:** a Satellite site is a client with `clients.satellite_site_id` set, plus a `satellite_sites` row for its settings and setup state. It is left out of every social sweep the way `tl_only` clients are. A new edge function `satellite` runs two job kinds (`satellite_setup`, `satellite_pack`) and the admin spend actions. The week planner gets a Satellite branch where it gathers evidence and writes its prompt. The public API gets `/v1/satellite/*` routes (`routes-satellite.ts`), reachable only by a key whose company list holds `satellites`.

**Tech Stack:** Deno edge functions (TypeScript), Postgres (pg_cron; PGlite in tests), React 18 + TanStack Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-satellite-publisher-design.md` (direction approved by Lital, 9 Dec 2026).

## Global Constraints

- `SATELLITE_SCOPE_SLUG = "satellites"`. `SATELLITE_PLATFORMS = ["Facebook", "Instagram", "X", "LinkedIn", "Threads", "Pinterest"]`. `DEFAULT_TIMEZONE = "America/New_York"`.
- Defaults on link: `posts_per_week` 3, `review_required` true. Caps default `{"sites": 10, "posts_per_week": 5, "platforms": 4}` in `app_settings.satellite_caps`. Spend switch `app_settings.satellite_spend_approved`, default `'false'`.
- Articles: published, `created_at` in the last 30 days, not used by the site in the last 60 days (`calendar_posts.raw->'article'->>'article_id'`). Score `sessions_14d + max(0, 10 - age_days)`, ties to the newer. Body text cut to 4,000 characters.
- Reference images: newest featured images of articles from the last 60 days, at most 8, at least 3; stored as JPEG at `design-references/<client_id>/satellite/<media_id>.jpg`.
- Formats planned: `image` or `carousel` only. No video in this release.
- Pack job: at most 6 design starts per run; checks every 10 minutes; gives up waiting after 3 hours.
- Monday run: cron `satellite-weeks` at `30 7 * * 1`.
- Routes that start paid work answer 409 with code `spend_off` and the message "Satellite publishing is off in Socialytics." while the switch is off.
- Every paid call keeps its existing feature label and passes the Satellite client's id. No new provider, no new model.
- New secrets `SATELLITES_API_URL`, `SATELLITES_API_TOKEN` go in `NOT_PAID_SECRETS`. Auth header: `Authorization: Bearer <token>`, set in one constant.
- Never edit `supabase/functions/_shared/api` or `_shared/cost`.
- Migrations: `YYYYMMDDHHMMSS_snake_case.sql`, additive and idempotent, header comment citing the spec; every new table gets the three restrictive "OAuth sessions cannot insert / update / delete" policies (`supabase/tests/mcp/schema-guards.test.ts`); functions end with `revoke all ... from public, anon, authenticated` and a `grant execute ... to service_role`. Copy each migration to `drizzle/migrations/` with the next number and add its `_journal.json` entry, as earlier migrations were.
- After any API change: `npm run api:gen` and commit what it writes.
- Tests one file at a time: `npx vitest run <file>`. Before the last commit: `npx vitest run` and `npx tsc --noEmit -p tsconfig.app.json`.
- Comments, commit messages, API copy and docs: no em dashes, plain words.

## Calls this plan makes where the spec is silent

- **Where the exclusion lives:** `clients.satellite_site_id` (nullable integer, unique where not null). SQL filters add `and c.satellite_site_id is null` next to `not c.tl_only`.
- **Calendar for Satellites:** `calendar_request_week` keeps working for them but queues no `voice_profile` job (they have no posts to learn a voice from).
- **Key reach:** `api/index.ts` `clientsForScope` reports a Satellite client's company as `satellites`, so a key with `company_slugs: ["satellites"]` reaches each site from the moment it is linked. `GET /v1/clients` leaves Satellite clients out for any key without that reach.
- **Who the jobs act as:** `satellite_sites.linked_by`, the key's owner at link time (`actingUserOf`).
- **The callback is signed with the linking key's hash**, kept in `satellite_sites.callback_key_hash`.
- **Approval is stored per post** in `satellite_post_reviews` with the design iteration id and the post's `updated_at` it saw, so status is computed, never stored.
- **A Satellite client's pages:** `ClientAccessGate` sends any page other than the calendar to `/clients/:id/calendar`.

## Review Focus

1. **A Satellite client must never get a social job.** A job of another kind queued for it by anything (an old trigger, a person) ends skipped in the worker. Test in Task 3.
2. **The Satellites key must reach Satellite clients only.** A key with `company_slugs: ["satellites"]` gets 404 on a normal client's post and `GET /v1/clients` lists Satellite clients only; any key without that reach gets 403 on `/v1/satellite/*`. Test in Task 10.
3. **An approval must not outlive a change.** Approve, then edit the copy or get a new design: status is `needs_review`. Test in Task 9.
4. **No article, no model call.** A site with no eligible article closes the week with "No new articles to post about this week." and `anthropicMessages` is never called. Test in Task 6.
5. **Spend off means no spend.** With the switch off, `satellite_setup` and `satellite_pack` end skipped before any paid call, the Monday function queues nothing, and the paid routes answer 409 `spend_off`. Tests in Tasks 2, 7, 8 and 10.

---

### Task 1: Tables, columns and settings

**Files:**
- Create: `supabase/migrations/20261213120000_satellite_sites.sql` (+ drizzle copy)
- Modify: `src/integrations/supabase/types.ts` (new column and tables), `supabase/functions/_shared/scheduled-jobs/types.ts:3-5`
- Test: `supabase/tests/migrations/satelliteSites.test.ts`

**Interfaces:**
- Produces:
  - `clients.satellite_site_id integer` + unique index `clients_satellite_site_id_key on clients (satellite_site_id) where satellite_site_id is not null`.
  - `satellite_sites(client_id uuid pk references clients on delete cascade, site_id integer not null unique, domain text not null, platforms text[] not null default '{}', posts_per_week smallint not null default 3 check (posts_per_week between 1 and 14), review_required boolean not null default true, paused boolean not null default false, callback_url text check (callback_url is null or callback_url like 'https://%'), callback_key_hash text, setup_status text not null default 'queued' check (setup_status in ('queued','running','ready','failed')), setup_error text, setup_at timestamptz, linked_by uuid not null, linked_at timestamptz not null default now(), updated_at timestamptz not null default now())`.
  - `satellite_post_reviews(client_id uuid not null references clients on delete cascade, post_id uuid references calendar_posts(id) on delete cascade primary key, decision text not null check (decision in ('approved','rejected')), note text, iteration_id uuid, copy_at timestamptz not null, decided_at timestamptz not null default now())`.
  - `satellite_post_results(post_id uuid primary key references calendar_posts(id) on delete cascade, client_id uuid not null references clients on delete cascade, status text not null check (status in ('posted','failed','skipped')), post_url text, error text, posted_at timestamptz, reported_at timestamptz not null default now())`.
  - RLS on all three: select for `is_moburst_staff()`; no insert/update/delete for `authenticated` (service role writes); the three OAuth restrictive policies.
  - `app_settings` rows `satellite_spend_approved = 'false'` and `satellite_caps = '{"sites":10,"posts_per_week":5,"platforms":4}'`, inserted `on conflict (key) do nothing`.
  - `scheduled_jobs_kind_check` rebuilt from the current definition plus `satellite_setup`, `satellite_pack` (the method of `20261130090000_thought_leadership.sql:477-485`); partial unique index `scheduled_jobs_one_open_satellite on scheduled_jobs (client_id, kind) where kind in ('satellite_setup','satellite_pack') and status in ('queued','running')`.
  - `JobKind` gains `"satellite_setup" | "satellite_pack"`.

- [ ] **Step 1: Write the failing test** `satelliteSites.test.ts` in the PGlite style of `supabase/tests/migrations/tlOnlyClients.test.ts`: apply the base migrations the file builds on, then this one twice. Tests:
  - `it("lets two clients have no site id and refuses a second client with the same site id")`: insert two clients with null, then two with `24`; expect the second to fail with code `23505`.
  - `it("refuses a callback that is not https")`: insert `callback_url 'http://x'`, expect check violation.
  - `it("starts Satellite spending off with the default caps")`: `select value from app_settings where key = 'satellite_spend_approved'` is `'false'`; caps parse to `{ sites: 10, posts_per_week: 5, platforms: 4 }`.
  - `it("takes the two new job kinds and only one open job of each per client")`: insert two queued `satellite_pack` jobs for one client, expect `23505`.
  - `it("carries the OAuth restrictive policies on every new table")`: query `pg_policies` for the three names on each table.
- [ ] **Step 2:** `npx vitest run supabase/tests/migrations/satelliteSites.test.ts`. Expected: FAIL, file not found.
- [ ] **Step 3:** Write the migration and the drizzle copy; add the kinds to `JobKind`; add the column and the three tables to `types.ts` by hand in the generated shape.
- [ ] **Step 4:** Run the test and `npx vitest run supabase/tests/mcp/schema-guards.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add Satellite site tables, job kinds and spend settings"`.

### Task 2: Leave Satellite clients out of social work in SQL, and the Monday run

**Files:**
- Create: `supabase/migrations/20261213120100_satellite_exclusions.sql` (+ drizzle copy)
- Test: `supabase/tests/migrations/satelliteExclusions.test.ts`

**Interfaces:**
- Consumes: Task 1 tables.
- Produces:
  - The newest definitions (find each with `grep -l "create or replace function public.<name>" supabase/migrations/*.sql | sort | tail -1`) of `enqueue_scheduled_report_jobs`, `scheduled_report_gaps`, `enqueue_trend_refresh_jobs`, `enqueue_public_feed_jobs`, `create_default_report_schedules`, `lifecycle_on_client_change`, `clients_archive_schedules` and the live checks function of `20261208210000_live_checks.sql`, restated with `and c.satellite_site_id is null` (or `IF NEW.satellite_site_id IS NOT NULL THEN RETURN NEW`) wherever they skip a `tl_only` client, and nothing else changed.
  - `calendar_request_week` restated so a Satellite client is allowed and no `voice_profile` job is queued for it.
  - `public.satellite_spend_on() returns boolean` (`app_settings.satellite_spend_approved = 'true'`).
  - `public.enqueue_satellite_weeks() returns integer`: 0 when `satellite_spend_on()` is false; else for each `satellite_sites` row with `not paused`, `setup_status = 'ready'` and an active client, calls `calendar_request_week(client_id, <next Monday>, 'monday', linked_by)` and counts. Cron `satellite-weeks` `30 7 * * 1` calling it.

- [ ] **Step 1: Write the failing test**, text half in the style of `tlOnlyClients.test.ts` (each restated function equals its latest earlier definition plus only the Satellite condition), then PGlite:
  - `it("queues no monthly report, trend, feed or lifecycle work for a Satellite client")`: seed one normal and one Satellite client, run each enqueue function, assert rows only for the normal one.
  - `it("plans a Satellite week without a voice profile job")`: `select calendar_request_week(<sat>, '2026-12-14', 'button', null)`; one `week_plan` job, zero `voice_profile`.
  - `it("queues nothing on Monday while Satellite spending is off")`: `enqueue_satellite_weeks()` returns 0.
  - `it("plans next week for ready, unpaused sites once spending is on")`: set the switch `'true'`; one ready, one paused, one queued site; returns 1 and one `calendar_plans` row with `trigger = 'monday'`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Write the migration and its drizzle copy.
- [ ] **Step 4:** Run it, plus `supabase/tests/migrations/tlOnlyClients.test.ts`, `supabase/tests/migrations/liveChecks.test.ts` and `supabase/tests/migrations/rpcDeclared.test.ts`. Expected: PASS. If a later TL test compares against "the latest definition", point it at the new file.
- [ ] **Step 5: Commit** `git commit -m "Keep Satellite clients out of social sweeps and plan their weeks on Mondays"`.

### Task 3: Leave Satellite clients out in the functions and the app

**Files:**
- Create: `supabase/functions/run-scheduled-jobs/satellite.ts`, `supabase/functions/_shared/satellite/constants.ts`
- Modify: `supabase/functions/run-scheduled-jobs/index.ts:251,319`, `supabase/functions/social-read/plan.ts:174-176`, `supabase/functions/_shared/socialytics-api/actions.ts:154-160`, `supabase/functions/_shared/socialytics-api/store.ts` (`CLIENT_COLUMNS`, `listClients`), `supabase/functions/api/index.ts:93-96`, `supabase/functions/mcp/tasks.ts:267`, `src/lib/activeClients.ts`, `src/components/clients/ClientAccess.tsx`, `src/components/dashboard/AdminDashboard.tsx:198,222`
- Test: `supabase/tests/run-scheduled-jobs/satellite.test.ts`, `supabase/tests/api/satelliteReach.test.ts`, `src/test/clients/clientAccess.test.tsx` (add cases)

**Interfaces:**
- Produces:
  - `constants.ts`: `SATELLITE_SCOPE_SLUG`, `SATELLITE_PLATFORMS`, `DEFAULT_TIMEZONE` (values in Global Constraints); `type SatellitePlatform`.
  - `satellite.ts`: `SATELLITE_JOB_REASON = "This is a Satellite site, so only its calendar and Satellite work run."`; `runsForSatellite(kind: string): boolean` (true for `week_plan`, `week_revise`, `week_moments`, `satellite_setup`, `satellite_pack`); `isSatellite(db, clientId): Promise<boolean>`; `skipSatellite(db, run)` wrapping like `skipTlOnly`.
  - `mustClient` refuses report and competitor actions for a Satellite client with 409 "<name> is a Satellite site, so reports and competitor work do not run for it."; drafting, design and calendar actions still pass.
  - `clientsForScope` returns `company_slug: satellite_site_id != null ? SATELLITE_SCOPE_SLUG : company_slug`.
  - `store.listClients` leaves out `satellite_site_id is not null` unless `scope` covers only Satellite clients (decided by the caller passing `f.satellite: boolean`, set in `routes-read.ts` from the key's reach).
  - `fetchActiveClients(columns, ids, { includeTlOnly, includeSatellites })` leaves out Satellite clients by default.
  - `ClientAccess` `Access` gains `"satellite"`; the gate redirects to `/clients/:id/calendar` unless on the calendar.

- [ ] **Step 1: Write the failing tests:**
  - `satellite.test.ts`: `it("skips a Satellite client's social_read job before it runs")` (run mock never called, outcome `{ status: "skipped", reason: SATELLITE_JOB_REASON }`); `it("runs its week_plan and satellite_pack jobs")`.
  - `satelliteReach.test.ts` (route harness of `supabase/tests/api/actions.test.ts`): `it("gives a satellites key the Satellite clients only")`; `it("lists no Satellite client to a key for all companies")`; `it("refuses a social report for a Satellite client with 409")`.
  - `clientAccess.test.tsx`: `it("sends a Satellite client's analytics page to its calendar")`.
- [ ] **Step 2:** Run each. Expected: FAIL.
- [ ] **Step 3:** Implement as listed. In `run-scheduled-jobs/index.ts` wrap the same way `skipTlOnly` is wrapped at both call sites.
- [ ] **Step 4:** Run the three tests and `supabase/tests/run-scheduled-jobs/tlOnly.test.ts`, `supabase/tests/social-read/plan.test.ts`, `supabase/tests/api/actions.test.ts`, `src/test/thoughtLeadership/adminDashboardTlOnly.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Keep Satellite clients out of social jobs, actions and client lists"`.

### Task 4: Satellites and WordPress readers

**Files:**
- Create: `supabase/functions/_shared/satellite/satellitesApi.ts`, `supabase/functions/_shared/satellite/wordpress.ts`
- Modify: `supabase/functions/_shared/paid/config.ts` (`NOT_PAID_SECRETS`)
- Test: `supabase/tests/_shared/satellite/satellitesApi.test.ts`, `supabase/tests/_shared/satellite/wordpress.test.ts`

**Interfaces:**
- Produces (`satellitesApi.ts`, `fetchImpl` injected, base URL and token from `Deno.env`):
  - `interface SatelliteSite { site_id: number; domain: string; site_name: string; niche: string | null; language: string | null; status: string }`
  - `interface SatelliteArticle { article_id: number; title: string; slug: string; canonical_url: string; category: string | null; created_at: string; published_at: string | null; wp_post_id: number | null }`
  - `const SATELLITES_AUTH = (token: string) => ({ Authorization: \`Bearer ${token}\` })`
  - `getSite(siteId: number, f?: Fetch): Promise<SatelliteSite | null>`
  - `recentArticles(domain: string, sinceDay: string, f?: Fetch): Promise<SatelliteArticle[]>` (`date_field=created_at`, `status=published`, follows `meta.has_more` / `meta.next_offset`, `limit=500`)
  - `sessionsByPath(domain: string, fromDay: string, toDay: string, f?: Fetch): Promise<Map<string, number>>` (sums `traffic.total.sessions` per `path`, drops `/`)
  - `class SatellitesError extends Error { code: "not_configured" | "unreachable" | "refused" }`
- Produces (`wordpress.ts`, all through `fetchPublic` from `_shared/net/safeUrl.ts`):
  - `interface WpArticle { excerpt: string; text: string; featuredMediaId: number | null }`
  - `readWpPost(domain: string, wpPostId: number, f?: Fetch): Promise<WpArticle | null>` (HTML stripped to text, entities decoded, `text` cut to 4,000 characters)
  - `featuredImageUrl(domain: string, mediaId: number, f?: Fetch): Promise<string | null>`
- `NOT_PAID_SECRETS` entries: `SATELLITES_API_URL: "Moburst's Satellites API address, not a paid provider"`, `SATELLITES_API_TOKEN: "Moburst's own Satellites API token, not metered"`.

- [ ] **Step 1: Write the failing tests** with a stub fetch replaying the trimmed real records from the spec:
  - `it("reads one site by id")`, `it("pages through articles until has_more is false")`, `it("sums sessions per path across days and leaves out the home page")`, `it("throws not_configured with no token")`, `it("sends the token as a bearer")`.
  - `it("turns a post's rendered HTML into plain text of at most 4000 characters")` (input with `&#8217;`, `<strong>`), `it("answers null for a post WordPress does not have")`, `it("reads a featured image's source_url")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep the Satellites base URL only in `SATELLITES_API_URL` (no host literal in code).
- [ ] **Step 4:** Run both and `supabase/tests/paid/cost-guard.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Read Satellite sites, articles, traffic and WordPress posts"`.

### Task 5: Picking the week's articles

**Files:**
- Create: `supabase/functions/_shared/satellite/articles.ts`
- Test: `supabase/tests/_shared/satellite/articles.test.ts`

**Interfaces:**
- Consumes: Task 4 readers.
- Produces:
  - `interface PickedArticle extends SatelliteArticle { sessions: number; score: number }`
  - `pickArticles(articles: SatelliteArticle[], sessions: Map<string, number>, usedIds: Set<number>, n: number, today: string): PickedArticle[]` (pure; constraints in Global Constraints; path is `/${slug}/`)
  - `interface ArticleMaterial { article: PickedArticle; excerpt: string; text: string; imageUrl: string | null }`
  - `articleMaterial(domain: string, picked: PickedArticle[], want: number, deps: { readWpPost; featuredImageUrl }): Promise<ArticleMaterial[]>` (in order, skipping an article whose post cannot be read, until `want` are read)
  - `articleEvidence(m: ArticleMaterial[]): EvidenceItem[]` (ids `A1..An`, kind `"article"`, `text` = title, category, excerpt, body; `link` = canonical_url; `date` = created_at day; `metric: "sessions_14d"`, `value` = sessions)
  - `usedArticleIds(db, clientId, today): Promise<Set<number>>` (60-day window)

- [ ] **Step 1: Write the failing tests:**
  - `it("ranks by 14-day sessions plus a freshness bonus, newer first on a tie")` with exact scores.
  - `it("leaves out articles used in the last 60 days and articles older than 30 days")`.
  - `it("takes the next article when one cannot be read from WordPress")`.
  - `it("numbers evidence A1.. and links each to its canonical URL")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Add `"article"` to `EvidenceItem.kind` in `_shared/calendar/evidence.ts:64`.
- [ ] **Step 4:** Run it and `supabase/tests/_shared/calendar/evidence.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Pick each week's Satellite articles by traffic and freshness"`.

### Task 6: The week planner's Satellite branch

**Files:**
- Create: `supabase/functions/_shared/satellite/weekPrompt.ts`, `supabase/functions/_shared/satellite/gather.ts`
- Modify: `supabase/functions/_shared/calendar/runWeek.ts:723,770,786,837-841` and `CLIENT_COLUMNS`, `supabase/functions/_shared/calendar/weekPlan.ts` (`parseWeekPlan`, `buildReason`), `supabase/functions/_shared/calendar/reasonText.ts` (`ReasonType`, `wordReason`), `src/lib/calendarPosts.ts` reason labels
- Test: `supabase/tests/_shared/satellite/weekPrompt.test.ts`, `supabase/tests/_shared/satellite/gather.test.ts`, `supabase/tests/_shared/calendar/runWeek.satellite.test.ts`

**Interfaces:**
- Consumes: Task 5.
- Produces:
  - `satelliteGather(admin: Db, client: Record<string, any>, now: Date, opts: { week: string }, deps?: GatherDeps): Promise<Gathered>`: rhythm one `RhythmLine` per `satellite_sites.platforms` entry with `perWeek = min(posts_per_week, materials)`, `days: []`, `time: null`; `evidence` from `articleEvidence`; `avoid` = titles used in 60 days; every other field empty.
  - `NO_ARTICLES_REASON = "No new articles to post about this week."`
  - `satelliteWeekPrompt(c: WeekContext): string`, with the rules of spec section 3 and the same reply contract as `weekPrompt`, except `"format":"image|carousel"` and `"reason_type":"article"`.
  - `ReasonType` gains `"article"`; `wordReason` gives "From the article: <title>".
  - `parseWeekPlan` accepts `reason_type: "article"` when the post cites exactly one `A` id; the parsed post gets `raw: { article: { article_id, title, url } }` from that evidence item; a post citing none or several is refused like a post with no evidence.
  - `runWeekPlan`: `client.satellite_site_id` picks `satelliteGather` and `satelliteWeekPrompt`; zero materials closes the plan `failed` with `NO_ARTICLES_REASON` and returns `{ status: "skipped" }` before any model call; after `markReady` for a Satellite client it inserts a `satellite_pack` job `{ client_id, payload: { plan_id }, dedupe_key: \`satellite_pack:${plan.id}\`, priority: 30 }`, ignoring a duplicate.

- [ ] **Step 1: Write the failing tests:**
  - `weekPrompt.test.ts`: `it("asks for one post per article per platform, facts only from the article, in the site's language")` (asserts the prompt contains `A1`, the language line, "image|carousel", and a line forbidding first-person and named staff); `it("never offers performance, competitor or trend as a reason")`.
  - `gather.test.ts`: `it("gives each platform posts_per_week posts when there are enough articles")`, `it("gives fewer when fewer articles can be read")`.
  - `runWeek.satellite.test.ts` (mocks of `runWeek.test.ts`): `it("closes a week with no articles and makes no model call")` (Review Focus 4); `it("writes each post with its article and queues one pack job")`; `it("refuses a post that cites no article")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Add `satellite_site_id` to `CLIENT_COLUMNS`. Keep the non-Satellite path byte for byte (no reordering).
- [ ] **Step 4:** Run the three and `supabase/tests/_shared/calendar/runWeek.test.ts`, `weekPlan.test.ts`, `reasonText.test.ts`, `copyChecks.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Plan Satellite weeks from the site's articles"`.

### Task 7: The `satellite` function and brand setup

**Files:**
- Create: `supabase/functions/satellite/index.ts`, `supabase/functions/satellite/setup.ts`, `supabase/functions/_shared/satellite/spend.ts`
- Modify: `supabase/config.toml` (`[functions.satellite]`, `verify_jwt = false`), `supabase/functions/run-scheduled-jobs/index.ts` (`case "satellite_setup": case "satellite_pack": return runElsewhere("satellite", job);`), `supabase/functions/api/internal-only.ts` (`satellite: "Satellite jobs and the admin spend card; the Satellites tool uses /v1/satellite/* instead"`)
- Test: `supabase/tests/satellite/setup.test.ts`, `supabase/tests/_shared/satellite/spend.test.ts`

**Interfaces:**
- Consumes: Tasks 4 and 5, `researchBrand`, `fetchSiteHtml`, `derivePillars`, `logoPng`, `pickBackground`, `placementFor`, `learnBrandStyle`, `writeClientFields`, `callPicture(admin, "transcode", ...)`, RPC `lifecycle_write_design_settings`.
- Produces:
  - `spend.ts`: `interface SatelliteCaps { sites: number; posts_per_week: number; platforms: number }`; `spendOn(db): Promise<boolean>`; `capsOf(db): Promise<SatelliteCaps>`; `SPEND_OFF = "Satellite publishing is off in Socialytics."`.
  - `setup.ts`: `runSatelliteSetup(db: Db, job: ScheduledJob, deps?: SetupDeps): Promise<JobOutcome>`. Order of spec section 2. Spend off: `{ status: "skipped", reason: SPEND_OFF }` before any read. Sets `satellite_sites.setup_status` `running`, then `ready` (with `setup_at`) or `failed` with `setup_error` (fewer than 3 images: "The site has fewer than 3 article images to design from."). Brand and pillars written with `writeClientFields(db, id, fields, "lifecycle", sources)`. Cost contexts: `{ clientId, feature: "brand.research" | "brand.pillars" | "brand.style", actor: "schedule", executionId: job.id }`.
  - `index.ts`: `POST {action: "run_job", job}` with the server secret (as `thought-leadership-jobs` does) dispatching `satellite_setup` and `satellite_pack`; `POST {action: "spend.get" | "spend.set", on?, caps?}` admin only (`requireStaff` + admin role), writing `app_settings` as `thought-leadership/actions/admin.ts:59` does.

- [ ] **Step 1: Write the failing tests:**
  - `setup.test.ts` (fake db, injected deps): `it("does nothing and spends nothing while Satellite spending is off")`; `it("stores up to 8 article images as JPEG references and confirms the design settings")` (asserts paths `<client>/satellite/<id>.jpg`, the RPC args, `setup_status = 'ready'`); `it("ends needs-attention with fewer than 3 images")`; `it("keeps a tone a person set")`.
  - `spend.test.ts`: `it("reads the switch and caps, with defaults when a row is missing")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and `supabase/tests/_shared/configEntries.test.ts`, `supabase/tests/_shared/functionCallers.test.ts`, `supabase/tests/_shared/packaging.test.ts`, `supabase/tests/api/actions-coverage.test.ts`, `supabase/tests/paid/cost-guard.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Set up a Satellite site's brand, references and design settings from its website"`.

### Task 8: Designs for the week and the `week.ready` callback

**Files:**
- Create: `supabase/functions/satellite/pack.ts`
- Test: `supabase/tests/satellite/pack.test.ts`

**Interfaces:**
- Consumes: `makeActionDeps(db, env).call("design-request", body, actAs)`, `deliverOnce(url, payload, keyHash)` from `_shared/api/callback.ts`, Task 7 `spendOn`.
- Produces: `runSatellitePack(db: Db, job: ScheduledJob, deps?: PackDeps): Promise<JobOutcome>`:
  1. Spend off or site paused: `skipped`.
  2. Posts of `payload.plan_id` with no `design_requests` row: start up to 6 with `{ action: "create", client_id, calendar_post_key: post_key, platform, format, post_copy: copy }` acting as `linked_by`; more left: `{ status: "queued", deferred: true, available_at: now + 1 minute }`.
  3. All started: any request still `preparing`: `queued`, `available_at: now + 10 minutes`, until 3 hours after the job's `created_at`.
  4. Then, with a `callback_url`, one `deliverOnce` of `{ event: "week.ready", site_id, week_start, posts: [{ id, status }] }`; `done` with `{ posts, with_design, without_design, notified }`.

- [ ] **Step 1: Write the failing tests:** `it("starts at most 6 designs a run and comes back for the rest")`; `it("waits for open requests, then calls back once")` (asserts the payload and that `deliverOnce` got the stored key hash); `it("finishes without calling back when the site has no callback URL")`; `it("spends nothing while Satellite spending is off")`; `it("stops waiting after 3 hours and reports the posts with no design")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; wire `pack.ts` into `index.ts`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Make the designs for a Satellite week and tell Satellites when it is ready"`.

### Task 9: Post status and the Satellite store

**Files:**
- Create: `supabase/functions/_shared/satellite/status.ts`, `supabase/functions/_shared/socialytics-api/satellite-store.ts`
- Test: `supabase/tests/_shared/satellite/status.test.ts`, `supabase/tests/_shared/socialytics-api/satellite-store.test.ts`

**Interfaces:**
- Produces:
  - `type SatellitePostStatus = "designing" | "no_design" | "needs_review" | "ready" | "rejected" | "posted" | "post_failed" | "skipped"`
  - `satellitePostStatus(i: { postUpdatedAt: string; selected: { id: string; media_urls: string[] } | null; openRequest: boolean; review: { decision: "approved" | "rejected"; iteration_id: string | null; copy_at: string } | null; result: { status: "posted" | "failed" | "skipped" } | null; reviewRequired: boolean }): SatellitePostStatus` (order of spec section 5; a review counts only when `iteration_id === selected?.id` and `copy_at === postUpdatedAt`)
  - `satellite-store.ts` `makeSatelliteStore(db): SatelliteStore` with: `reachesSatellites(auth: AuthContext): Promise<boolean>` (admin, or the key's `api_keys.company_slugs` holds `SATELLITE_SCOPE_SLUG`); `sites()`, `site(siteId)`, `clientOfSite(siteId)`, `linkSite(row)`, `updateSite(siteId, patch)`, `unlinkSite(siteId)`; `posts(f: { siteId?: number; status?: SatellitePostStatus; from?: string; to?: string }, page)`, `post(id)`; `review(postId, decision, note)`; `result(postId, body)`. Post reads join the selected `post_iterations` (`is_selected`, not archived, with media), the open `design_requests`, the review and the result, then compute status.

- [ ] **Step 1: Write the failing tests:**
  - `status.test.ts`, one `it` per row of the spec's status table, plus `it("puts an approved post back to needs_review after a copy edit")` and `it("... after a new design")` (Review Focus 3).
  - `satellite-store.test.ts` with `supabase/tests/support/dbFake.ts`: `it("filters posts by status after computing it")`, `it("answers false reach for a key without the satellites company")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Work out each Satellite post's status"`.

### Task 10: API routes for sites and brand

**Files:**
- Create: `supabase/functions/_shared/socialytics-api/routes-satellite.ts`
- Modify: `supabase/functions/api/openapi.ts:69` (add `...satelliteRoutes(deps.satellite)` before `extraRoutes`), `supabase/functions/api/index.ts` (build `makeSatelliteStore(db)` and the action deps), `supabase/functions/api/schemas.ts`, `supabase/functions/_shared/socialytics-api/serializers.ts`
- Test: `supabase/tests/api/satelliteSites.test.ts`

**Interfaces:**
- Consumes: Tasks 7 and 9.
- Produces: `satelliteRoutes(deps: SatelliteRouteDeps): Route[]` with `SatelliteRouteDeps = { store: SatelliteStore; satellites: { getSite }; spendOn(): Promise<boolean>; caps(): Promise<SatelliteCaps>; queueJob(kind, clientId, payload): Promise<void>; call(name, body, actAs): Promise<CallResult>; actingUser(auth): Promise<string | null> }`. The site and brand routes of the spec table, each `auth: "key"`, scope as listed, every handler first `if (!(await store.reachesSatellites(ctx.auth))) throw forbidden("This route is for the Satellites key.")`.
  - `POST /v1/satellite/sites`: validates `site_id` (integer), `platforms` (non-empty subset of `SATELLITE_PLATFORMS`, at most `caps.platforms`), `posts_per_week` (1..`caps.posts_per_week`), linked sites under `caps.sites`; spend off: 409 `spend_off`; reads the site from Satellites (404 "No Satellite site <id>."); an already linked site answers 200 with it; else inserts the client (`name`, `website_url: https://<domain>`, `language`, `timezone` (the body's, else `DEFAULT_TIMEZONE`), `satellite_site_id`, `created_by`) and the `satellite_sites` row with `callback_key_hash = ctx.auth.keyHash`, queues `satellite_setup`, answers 201. A `clients_one_per_brand` refusal answers 409 with its message.
  - `PATCH /v1/satellite/sites/:site_id` takes `platforms`, `posts_per_week`, `review_required`, `paused`, `timezone` (written to `clients.timezone`) and `callback_url`, each optional, under the same caps.
  - Schemas: `SatelliteSite` (`site_id, client_id, domain, name, language, status ("setting_up"|"ready"|"needs_attention"|"paused"), setup_error, platforms, posts_per_week, review_required, timezone, callback_url, linked_at, last_week {week_start, status} | null`), `SatelliteSiteList`, `SatelliteBrand` (`logo_url, colors {primary, secondary, accent}, font, tone_of_voice, pillars [{name, description}], reference_images [url]`), `LinkSatelliteSiteInput`, `UpdateSatelliteSiteInput`, `UpdateSatelliteBrandInput`. No internal names (`schemas.test.ts`).

- [ ] **Step 1: Write the failing tests** (harness of `supabase/tests/api/actions.test.ts`, fake store): `it("refuses a key without the satellites company with 403")` (Review Focus 2); `it("links a site, queues setup and answers 201")`; `it("answers the same site when it is linked twice")`; `it("refuses a platform outside the list and a pace above the cap")`; `it("answers 409 spend_off while spending is off")` (Review Focus 5); `it("pauses a site")`; `it("archives the client on unlink")`; `it("saves a tone and pillars a person set")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Then `npm run api:gen`.
- [ ] **Step 4:** Run it and `supabase/tests/api/schemas.test.ts`, `api-docs.test.ts`, `openapi.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** with the generated files: `git commit -m "Add the Satellite site and brand API"`.

### Task 11: API routes for weeks and posts

**Files:**
- Modify: `supabase/functions/_shared/socialytics-api/routes-satellite.ts`, `supabase/functions/api/schemas.ts`, `supabase/functions/_shared/socialytics-api/serializers.ts`, `docs/api/CONSUMERS.md` (the Satellites key: company `satellites`, scopes read and run, owner Asif's team)
- Test: `supabase/tests/api/satellitePosts.test.ts`

**Interfaces:**
- Produces the week and post routes of the spec table:
  - `POST /v1/satellite/sites/:site_id/weeks` calls `calendar-posts {action: "plan_next_week", client_id, week?}` acting as the key's user; answers 202 `{ plan_id, week }`.
  - `PATCH /v1/satellite/posts/:id` calls `calendar-posts {action: "save_copy", client_id, calendar_post_key, post_copy, hashtags?, cta?, source: "calendar"}`.
  - `POST .../approve` and `.../reject {note?}` write `satellite_post_reviews` with the current selected iteration id and the post's `updated_at`; approving a post with no design answers 409 "There is no design to approve yet.".
  - `POST .../redesign {note?}` calls `design-request {action: "create", ..., note}`; an open request answers 409 "A design is already being made.".
  - `POST .../rewrite {note}` calls `regenerate-post-copy` then `calendar-posts save_copy` with `source: "regeneration"` and the note.
  - `POST .../results {status, post_url?, posted_at?, error?}` upserts `satellite_post_results`; `post_url` must be https.
  - Schemas: `SatellitePost` (`id, site_id, client_id, week_start, post_date, posting_time, timezone, platform, format, copy, hashtags, cta, link, media_urls, status, article {article_id, title, url} | null, review {decision, note, decided_at} | null, result {status, post_url, posted_at, error} | null, updated_at`), `SatellitePostList`, and one input schema per write.

- [ ] **Step 1: Write the failing tests:** `it("lists ready posts for one site between two dates")`; `it("approves the current design and copy")`; `it("refuses to approve a post with no design")`; `it("refuses a redesign while one is open")`; `it("answers 409 spend_off for redesign and rewrite while spending is off, and still takes results")`; `it("stores a posted result with its URL")`; `it("plans a week now")`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Then `npm run api:gen`.
- [ ] **Step 4:** Run it and the API guard tests of Task 10. Expected: PASS.
- [ ] **Step 5: Commit** with the generated files: `git commit -m "Add the Satellite week and post API"`.

### Task 12: Admin card for Satellite spending

**Files:**
- Create: `src/components/settings/SatelliteSpendCard.tsx`, `src/hooks/useSatelliteSpend.ts`
- Modify: `src/pages/Settings.tsx` (render the card when `isAdmin`)
- Test: `src/test/settings/satelliteSpendCard.test.tsx`, `src/test/buttons/settingsSatellite.buttons.test.tsx`

**Interfaces:**
- Consumes: `satellite` function actions `spend.get` (answers `{ on, caps, linked_sites }`) and `spend.set` (`{ on?, caps? }`).
- Produces: a card titled "Satellite publishing" with a switch ("Satellite spending is on" / "off"), three number fields (sites, posts per platform per week, platforms per site) and Save; the count of linked sites; Save held with `why="Nothing changed yet."` when nothing changed. Refusals show in the app's `NOT_YET` line.

- [ ] **Step 1: Write the failing tests:** `it("shows the switch off and the default caps")`; `it("saves new caps")`; `it("is not shown to staff who are not admins")`; buttons test with `pressEvery` for `hang` and `fail` modes, asserting `silent`, `unannounced` and `unsaid` are empty.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement (hook in the `useThoughtLeadership.ts` pattern: TanStack Query read, `functions.invoke` write, invalidate on success).
- [ ] **Step 4:** Run them and `src/test/buttons/disabledReason.test.ts`, `src/test/noOrphanModules.test.ts`, `supabase/tests/api/actions-coverage.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Let admins turn Satellite spending on and set its caps"`.

### Task 13: Integration guide and the full check

**Files:**
- Create: `docs/SATELLITES-INTEGRATION.md`

**Interfaces:** none new.

- [ ] **Step 1:** Write the guide for Asif's team: the key (how an admin makes it: tool key, scopes read and run, company `satellites`), the flow (link, wait for `ready`, plan or wait for Monday, review, pull `status=ready`, post, report results), the callback and how to check its signature, the 409 `spend_off` answer, the caps, and one request and response example per route copied from `docs/api/REFERENCE.md`. List the four open questions from the spec.
- [ ] **Step 2:** Run `npx vitest run`. Expected: PASS (all guard tests included).
- [ ] **Step 3:** Run `npx tsc --noEmit -p tsconfig.app.json` and, if Deno is installed, `deno check supabase/functions/satellite/index.ts supabase/functions/api/index.ts`. Expected: no errors.
- [ ] **Step 4: Commit** `git commit -m "Add the Satellites integration guide"`.

## Release (after review, with Lital's go-ahead)

The order matters. The functions and the published site read `clients.satellite_site_id` and `satellite_post_reviews.copy_hash`. Deployed before the migrations, they break every job and every client list.

1. **Before the Satellites key is made:** run `select count(*) from clients where company_slug = 'satellites'` (the Lovable connector's `query_database`). It must be 0: every Satellite client counts as company `satellites` for the key's reach, and a real client already under that slug would be reached by the Satellites key too. Do not make the key until it is 0.
2. Open a PR from `feat/satellite-publisher`; merge when CI passes. The code syncs into Lovable; nothing is live yet.
3. **Migrations first.** Ask the Lovable agent (`send_message`) to apply, in this order, `20261213120000_satellite_sites.sql`, `20261213120100_satellite_exclusions.sql` and `20261213120200_satellite_review_copy_hash.sql`. Then confirm the columns exist with `query_database`:
   `select table_name, column_name from information_schema.columns where table_schema = 'public' and ((table_name = 'clients' and column_name = 'satellite_site_id') or (table_name = 'satellite_post_reviews' and column_name = 'copy_hash') or (table_name = 'satellite_sites' and column_name = 'site_id'));`
   Expected: 3 rows. Stop here until they are there.
4. **Then the functions.** Ask the Lovable agent to deploy `satellite`, `api`, `run-scheduled-jobs`, `social-read`, `mcp`, `calendar-posts` and `claude-direct`. These are the functions whose own code, or the shared code they run, changed on this branch (`git diff --stat 2ea4f6e9..HEAD -- supabase/functions`, followed through each function's imports with `deno info`). The other functions that import a changed shared file only take types, a comment, `formatKind` or the `NOT_PAID_SECRETS` list, none of which changed what they do, so they can wait for their next deploy.
5. **Then the secrets.** Set `SATELLITES_API_URL` and `SATELLITES_API_TOKEN` once Asif gives them.
6. **Publish the site last** with `deploy_project` (no name), and check the live bundle changed.
7. Make the Satellites key (tool key, scopes `read` and `run`, company `satellites`). Turn Satellite spending on, link one pilot site with `posts_per_week` 1, and check setup, one plan, its designs and the API answers. Then link the other four.
