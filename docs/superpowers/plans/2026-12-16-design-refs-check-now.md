# Check posts now: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can run a client's design references check now from Client setup, and the weekly check runs on the 7th day.

**Architecture:** A staff-only database function `design_refs_refresh` guards and calls the existing `lifecycle_request`; the Brand references card gets a button that calls it and follows the check. `decide` gets a small allowance before each period's mark.

**Tech Stack:** Postgres (PGlite in tests), React + Vitest, Deno edge code tested with Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-design-refs-check-now-design.md`

## Global Constraints

- Tests run on GitHub CI only, never on the laptop. No `npm run api:gen` (no API change).
- Never edit `_shared/api` or `_shared/cost`.
- Copy: "Check posts now"; turned off while a check runs, `why` = "A check is running now."; refused press: `NOT_YET.start` ("Not started yet."); cost tip: "Uses AI when there are new posts: about $0.06 a check, $0.25 at most, charged to this client."
- No em dashes in any copy.

## Review Focus

- A check stuck `waiting` for `in_progress` long ago: the server must not refuse forever (only `next_attempt_at` within 30 minutes or later counts).
- A staff member without access to the client: refused.
- A connected app (OAuth session): refused before anything else (`schema-guards.test.ts`).
- Half-day steps (`refreshDays: 0.5`): the allowance is a tenth of the period, so they never run hours early.
- The card for a client with nothing to show still renders nothing (no lone button).

---

### Task 1: Refresh allowance in `decide`

**Files:** Modify `supabase/functions/_shared/lifecycle/policy.ts`; Test `supabase/tests/_shared/lifecycle/policy.test.ts`

- [ ] Test "takes a weekly refresh at the daily run closest to its mark (Moburst, 16 Dec 2026)": `decide(row({ done_at: "2026-12-09T07:18:02Z" }), "k1", { refreshDays: 7 }, new Date("2026-12-16T07:15:00Z"))` is `{ due: true, force: true, why: "refresh" }`; at `2026-12-15T07:15:00Z` it is `{ due: false, why: "current" }`.
- [ ] Test: a half-day step done 10 hours ago is current; done 11 hours ago is due (`refreshDays: 0.5`).
- [ ] Test: a waiting row with `attempted_at: "2026-12-09T07:18:02Z"`, `next_attempt_at: "2026-12-16T07:18:02Z"` is due at `2026-12-16T07:15:00Z` (recheck); a failed row with a 60-minute retry is not due 10 minutes after the failure.
- [ ] Push, confirm red on CI.
- [ ] Implement: `export const EARLY_SHARE = 0.1; export const EARLY_MAX_MS = 12 * 3_600_000;` and `early(spanMs) = Math.min(spanMs * EARLY_SHARE, EARLY_MAX_MS)`. Refresh: due when elapsed `>= period - early(period)`. Recheck and retry: due when `now >= next_attempt_at - early(next_attempt_at - attempted_at)`.

### Task 2: `design_refs_refresh`

**Files:** Create `supabase/migrations/20261216150000_design_refs_refresh_now.sql`; Test `supabase/tests/migrations/designRefsRefreshNow.test.ts`

- [ ] PGlite test with stubs (`is_oauth_session`, `is_moburst_staff`, `can_access_client` read `current_setting('test.*')`; `lifecycle_request` records its call in a table), migration applied twice. Cases: staff with access queues one request for `design_refs`; client user refused (42501); staff without access refused; OAuth refused; running in the last 30 minutes refused (55P03) and nothing queued; running 40 minutes ago queues; waiting `in_progress` with `next_attempt_at` in a minute refused; waiting `in_progress` with `next_attempt_at` 2 hours ago queues; done queues.
- [ ] Implement the function as the spec says; `revoke all ... from public, anon; grant execute ... to authenticated`.

### Task 3: The button

**Files:** Modify `src/components/onboarding/AutomaticBrandReferences.tsx`, `src/test/automaticBrandReferencesUi.test.tsx`; Create `src/test/buttons/automaticBrandReferences.buttons.test.tsx`

- [ ] UI tests: the button calls `rpc('design_refs_refresh', { p_client: 'client-1' })`; while the step is `running` it is disabled with `why` "A check is running now."; a refused press shows "Not started yet."; opening the page calls no rpc. The old "has no button to refresh" test becomes "starts nothing when the page opens".
- [ ] Press test: `pressEvery` over the card mounted with a done step and a library, backends `hang` and `fail`; no silent, unannounced or unsaid press.
- [ ] Implement: `refresh = async () => { clear(); const { error } = await sendQuietly(() => rpc('design_refs_refresh', { p_client }), { again: writeResendable }); if (error) { say(NOT_YET.start); return; } setWaitFrom(...); void readStep(); }`, button `onClick={refresh}` (returns its promise), `disabled={polling}`, `why={polling ? 'A check is running now.' : null}`, info tip beside it, `NotYet` line under the badges.

### Task 4: Ship

- [ ] Green CI, independent review, PR, merge.
- [ ] Ask the Lovable agent to apply `20261216150000_design_refs_refresh_now.sql` and deploy `run-scheduled-jobs` (the policy change); `deploy_project`; confirm the live bundle has "Check posts now". Look only; no press without the owner's yes. Do not trigger Moburst.
