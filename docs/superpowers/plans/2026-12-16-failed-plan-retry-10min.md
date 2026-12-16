# Failed design plan: plan again after 10 minutes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A design request whose plan failed is planned again 10 minutes after the failure, not 30, and a plan that is only slow is not planned twice.

**Architecture:** `planStopped` (design-request) writes `error` on a request whose plan threw, and leaves `error` empty while a plan runs or when its host died. `planningStalled` (requestRules.ts) gains an optional `error` field: a request with an error is stalled after `FAILED_PLAN_MINUTES` (10); one without keeps the 30 minutes of `NO_PROGRESS_MINUTES`. The design worker's sweep reads rows idle for 10 minutes, keeps those `planningStalled` says are stalled, and clears `error` when it claims a request, so the second plan is judged on its own.

**Tech Stack:** Deno edge functions, vitest for `supabase/tests`.

**Spec:** the owner's choice "Shorten to 10 min" (relayed by the Socialytics debugging session, 16 Dec 2026); findings in `d2-planning-failed-findings.md` (shared notes).

## Global Constraints

- `_shared/api` and `_shared/cost` untouched. No paid-call change: planning itself is unchanged.
- `MAX_PLAN_ATTEMPTS` stays 3, `REQUEST_MAX_MINUTES` stays 90, `NO_PROGRESS_MINUTES` stays 30.
- No production data written by this change. Edge functions `design-worker` and `design-request` need deploying (Lovable agent).

## Review Focus

- A slow, healthy plan has `error` empty: it must still wait 30 minutes (tested).
- A second plan that is running after the first failed must not inherit the old error: the claim clears it.
- A request past planning, or not preparing, is never replanned whatever `error` says (tested).
- `week.ts` counts a failed-plan request as moving only for 10 minutes, so a client is not held for 30 (tested; the real select adds `error`).
- Not testable here: the worker's sweep itself (inside `design-worker/index.ts`); its decision is the tested `planningStalled`.

### Task 1: Rule and wiring

**Files:** Modify `supabase/functions/_shared/design/requestRules.ts`, `supabase/functions/design-worker/index.ts`, `supabase/functions/design-request/week.ts`. Test `supabase/tests/_shared/design/requestRules.test.ts`, `supabase/tests/design-request/week.test.ts`.

- [ ] Tests first (above): `FAILED_PLAN_MINUTES === 10`; error and 11 min idle is stalled, 9 is not; empty error at 11 and 29 min is not stalled, 31 is; designing or ready rows never; week holds the client for a running plan at 11 min and releases it for a failed one.
- [ ] Watch them fail on CI.
- [ ] `export const FAILED_PLAN_MINUTES = 10;` and `planningStalled(r: {status, stage, updated_at, error?: string | null}, now)`.
- [ ] Worker: select `id, plan_attempts, updated_at, error, status, stage` with `updated_at` older than 10 minutes, filter with `planningStalled`, claim with `error: null`.
- [ ] `week.ts`: add `error` to the select of preparing requests.
- [ ] CI green, independent review, merge, ask Lovable to deploy `design-worker` and `design-request`.
