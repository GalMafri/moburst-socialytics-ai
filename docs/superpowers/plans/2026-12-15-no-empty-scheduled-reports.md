# No empty scheduled social reports: implementation plan (parts A and B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A demo copy gets no scheduled social report, and a scheduled social report for a month with no posts and no stored trends is not made, retried or alerted.

**Architecture:** The dispatch (`run-scheduled-jobs/dispatch.ts`) ends a demo copy's scheduled social occurrence before it starts, next to the strategy-only gate. The social pipeline stops a scheduled run at `stored_trends` with a `SelectionFact` whose message starts with `no_activity`; the dispatch's `watch` reads that outcome and closes the occurrence instead of retrying.

**Tech Stack:** Deno edge functions in TypeScript, tested with vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-no-empty-scheduled-reports-design.md`. Part C (the recommendations counter) gets its own plan and pull request after this one merges.

## Global Constraints

- Nothing runs on the laptop: no vitest, tsc, deno check, builds or scripts. Tests run on GitHub CI only (push the branch, read `gh pr checks`).
- Branch `fix/no-empty-scheduled-reports`; one pull request for A and B.
- Never edit `supabase/functions/_shared/api` or `supabase/functions/_shared/cost`.
- No API route or schema change, so no `npm run api:gen`.
- Copy in code (reasons, last results): no em dashes, plain words.
- Scheduled runs only; manual runs, the demo's own report, competitive reports and replays are unchanged.

## Review Focus

1. A demo copy's manual run (the demo's own report goes through `run-report`, a manual dispatch): must still start. Test in Task 1.
2. A scheduled run with posts but no trends, or trends but no posts: must still make the report. Tests in Task 2.
3. A no-activity stop found a day or more after the first run: must not post the "report is late" Slack alert. Test in Task 3.
4. A stopped run whose outcome merely mentions activity (any other stop reason): must still be retried as today. Covered by the existing "runs the report again when the run stopped" test, kept green in Task 3.
5. A dry run meeting a demo copy: must change nothing. Test in Task 1.

---

### Task 1: The dispatch skips a demo copy's scheduled social occurrence

**Files:**
- Modify: `supabase/functions/run-scheduled-jobs/dispatch.ts`
- Test: `supabase/tests/run-scheduled-jobs/dispatch.engine.test.ts` (new `describe` after "a set reported from the public profile reads")

**Interfaces:**
- Produces: `export const DEMO_COPY_JOB_REASON = "A demo copy gets no scheduled social report; the demo makes its own."` in `dispatch.ts`.

- [ ] **Step 1: Write the failing tests** in a `describe("a demo copy's social schedule (15 Dec 2026)")`, each with `w.store.client` answering `{ id, name: "Fixture", archived_at: null, demo_job_id: "demo-1" }`:
  - `"ends the scheduled occurrence quietly, starts nothing, and moves the schedule on"`: `harness(w, "app")`, `run(job("social"))` → `toMatchObject({ status: "skipped", reason: DEMO_COPY_JOB_REASON })`; `h.starts` length 0; `w.writes` contains `"close sched-social"` and nothing matching `/insert social|note /`; `w.tables.schedules[0].next_run_at` not `DUE`.
  - `"still starts the demo's own report, a manual run"`: `job("social", { schedule_id: null, payload: { run: "manual", kind: "social", range: { start: "2026-11-01", end: "2026-11-30" }, requested_at: DUE, requested_by: "user-1" } })` → `h.starts` length 1.
  - `"changes nothing on a dry run"`: deps with `dryRun: true` (add a `dryRun?: boolean` option to `harness` that spreads `{ dryRun: true }` into the deps) → status `"skipped"`, reason starts with `"dry run: "`, `w.writes` empty.

- [ ] **Step 2: Commit the tests and push; read CI fail on these three** (`gh pr checks` on the draft PR opened in Task 2's step 2, or `gh run list --branch fix/no-empty-scheduled-reports`). Expected: `DEMO_COPY_JOB_REASON` is not exported / status is `waiting`.

- [ ] **Step 3: Implement** in `runDispatch`, directly before the strategy-only gate: when `!job.report_id && !competitive && !manual && client.demo_job_id`, return `{ status: "skipped", reason: "dry run: " + DEMO_COPY_JOB_REASON }` on a dry run; otherwise `await noRedoComes(runs, d)`, `store.close(schedule, moved ? schedule.next_run_at : deadline)` and `{ status: "skipped", reason: DEMO_COPY_JOB_REASON }`. No retries. Add one comment line naming Natural Intelligence and Aranelli, 7 Dec 2026.

- [ ] **Step 4: Push; CI green on the three tests and the rest of `dispatch.engine.test.ts` and `dispatch.test.ts`.**

- [ ] **Step 5: Commit** `dispatch.ts` and the test by path.

### Task 2: The social pipeline stops a scheduled run with nothing in it

**Files:**
- Create: `supabase/functions/_shared/pipelines/social/noActivity.ts`
- Modify: `supabase/functions/_shared/pipelines/definitions/social.ts` (the `stored_trends` step)
- Test: `supabase/tests/_shared/pipelines/definitions/social.test.ts` (new `describe` at the end)

**Interfaces:**
- Produces (in `noActivity.ts`):
  - `export const NO_ACTIVITY = "no_activity";`
  - `export function postsInPeriod(aggregate: unknown): number`: the sum of `platform_breakdown[].post_count`; 0 for `{ skipped: true }` or anything without a breakdown.
  - `export function noActivityMessage(start: string, end: string): string`: `"no_activity: no posts were published on the client's Sprout accounts from ${start} to ${end}, and no industry trends are stored for that period, so no report was made."`
  - `export function isNoActivity(outcome: string | null | undefined): boolean`: true when the outcome starts with `"no_activity:"`.
- Consumes: `SelectionFact(code, message)` from `_shared/pipelines/types.ts`.

- [ ] **Step 1: Write the failing tests** in `describe("a scheduled month with nothing in it (15 Dec 2026, Answerburst)")`. Add a `quiet` option to `deps()` that makes the Sprout stub answer `[{ data: [] }]` for the `posts` and `previous_posts` reads (profiles still answer, as Answerburst's three accounts did). `scheduled = { ...todaysRequest(), scheduled: true }`.
  - `"stops after the trends step, before any analysis or deck"`: `run({ mode: "app", reportStatus: "running", request: scheduled, deps: deps({ calls, quiet: true }) })` → `[...new Set(steps)]` equals `["start", "brief", "combine", "sprout", "stored_trends"]`; `calls.gamma` empty; the run row in `db.tables.report_pipeline_runs` has `status: "stopped"` and `isNoActivity(outcome)` true; `db.tables.reports[0].report_data` still `{}`.
  - `"makes the report when trends are stored for the month"`: same, plus `tables: TREND_TABLES()`, synthesis `WITH_TRENDS` → `driven.outcome.status` `"done"`.
  - `"makes the report when the month has posts"`: scheduled request, normal deps (Moburst's posts), no trend tables → `"done"`.
  - `"makes the report a person asked for"`: `todaysRequest()` (no `scheduled`), `quiet: true`, no trend tables → `"done"`.
  - Unit: `postsInPeriod({ skipped: true }) === 0`, `postsInPeriod({ platform_breakdown: [{ post_count: 0 }, { post_count: 3 }] }) === 3`, `isNoActivity("no_activity: x") === true`, `isNoActivity("Step fetch did not finish") === false`, `isNoActivity(null) === false`.

- [ ] **Step 2: Push the tests with Task 1's; open the draft PR** (`gh pr create --draft`, body ending with the Claude Code line). CI fails on these (the module does not exist).

- [ ] **Step 3: Implement** `noActivity.ts`, then in `stored_trends`, after `ctx.payloads.put(KEPT.trends, ...)`: when `requestOf(ctx).scheduled === true`, `!replayOf(ctx)`, `postsInPeriod(await need(ctx, "sprout.aggregate")) === 0`, and `!(kept.trends?.themes.length || kept.trends?.posts.length)`, throw `new SelectionFact(NO_ACTIVITY, noActivityMessage(start, end))` with the same `start`/`end` the step passes to `readStoredTrends`.

- [ ] **Step 4: Push; CI green** on the new tests and the whole of `social.test.ts`.

- [ ] **Step 5: Commit** the three files by path.

### Task 3: The dispatch closes a no-activity occurrence instead of retrying it

**Files:**
- Modify: `supabase/functions/run-scheduled-jobs/dispatch.ts` (`RunEnd`, `PLAIN_REASONS`, `watch`)
- Test: `supabase/tests/run-scheduled-jobs/dispatch.engine.test.ts` (inside "app: the in-app pipeline makes the report")

**Interfaces:**
- Consumes: `isNoActivity` from Task 2.
- Produces: `RunEnd` gains `"no_activity"`; `PLAIN_REASONS.no_activity = "nothing was posted and no trends were stored in the period"`.

- [ ] **Step 1: Write the failing test** `"closes the occurrence, with no retry and no alert, when the month had nothing in it"`: `alert = vi.fn(async () => true)`; `harness(w, "app", { alert, appRun: () => ({ status: "stopped", heartbeat_at: NOW.toISOString(), outcome: "no_activity: no posts were published ..." }) })`; first lease starts; at `minutes(26 * 60)` the second lease → `status: "skipped"`; `w.writes` contains `"drop reports social-1"` and `"advance sched-social"`; `w.tables.schedules[0].last_result` equals `"No report for 2026-10-01 to 2026-10-31: no posts and no industry trends in the period."`; `next_run_at` not `DUE`; `alert` not called; `(out.result as any).runs.at(-1).end === "no_activity"`.

- [ ] **Step 2: Push; CI fails** (status `queued`).

- [ ] **Step 3: Implement** in `watch`, in the in-app branch before the `[why, end]` choice: when `app?.status === "stopped" && isNoActivity(app.outcome)`, close the open run (`ended_at`, `outcome: "stopped"`, `end: "no_activity"`), `noRedoComes`, `store.dropReport(table, reportId)`, and unless dry run `store.advance(schedule, moved ? schedule.next_run_at : followingRun(schedule, occurrence, now), lastResult)` where `lastResult` uses `period()`'s start and end; `d.saveJob({ phase: null, report_id: null, result: keep() })`; return `{ status: "skipped", reason: lastResult, result }`. No `alertIfLate`.

- [ ] **Step 4: Push; CI green** on the whole suite (`npx vitest run` in CI), including the existing "runs the report again when the run stopped" test.

- [ ] **Step 5: Commit** by path; mark the PR ready.

### Task 4: Ship

- [ ] Merge the PR after green CI (`gh pr merge --squash`).
- [ ] Ask the Lovable agent (`send_message`) to deploy the `run-scheduled-jobs` function (the pipelines run inside it). No migration in this change.
- [ ] Verify the deploy: read production with `query_database` that tomorrow's 07:15 run ends any demo copy's due social job as skipped with `DEMO_COPY_JOB_REASON` (or, until one is due, that no new social report row appears for a demo copy).
- [ ] No site bundle change, so no `deploy_project` publish is needed for this PR.
