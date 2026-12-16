# Five open QA bugs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix TL5, R12, C-R4 and C-R2 from the 15 Dec 2026 QA report, and find the cause of T2 or say it is unconfirmed.

**Architecture:** Four small, separate changes in `src/`, each pinned by a test written first. T2 is an investigation; nothing changes for it unless the cause is confirmed.

**Tech Stack:** React, TanStack Query, vitest on GitHub CI.

**Spec:** the owner's go-ahead "Yes, fix them" (relayed 16 Dec 2026) and `qa-report-2026-12-15.md` (shared notes).

## Global Constraints

- Nothing run on the laptop; tests on CI only. Nothing pressed on the live site. Nothing written to production.
- Buttons: a press that starts work returns its promise (busy state); a disabled button carries `why`.
- C-R2 replaces a silence the tests pinned: that test changes, with the reason in the PR.

## Review Focus

- TL5: the hook's busy flag must not stay stuck if the read hangs (capped wait).
- TL5: callers that `await run()` and then close a dialog now wait for the read; the answer they get is unchanged.
- C-R4: staff still see the Suggested tests section and the hidden count; the section numbers on the page rail agree with what is drawn.
- C-R2: the sentence shows only once the next-run read has finished, never flashes while it loads; it never says "set up".

### Task 1: TL5 (hook and schedule switches)
- Test: `src/test/thoughtLeadership/actionBusyUntilRefetch.test.tsx`, `src/test/qa/reportScheduleSwitchBusy.test.tsx`.
- `useTlAction.run` waits for the invalidation to land (capped) before `setBusy(null)`. `ReportScheduleManager` (now exported for the test) returns the invalidation from `onSettled`.

### Task 2: R12
- Test: `src/test/qa/openAndDownloadBusy.test.tsx`. `DeckRow` Open and the API page Download return their promises.

### Task 3: C-R4
- Test: `src/test/competitive/clientFacing.test.tsx` (the old assertion that a client sees "No suggestions to show" is replaced). The Suggested tests section and its rail entry need a visible suggestion, or staff with hidden ones.

### Task 4: C-R2
- Test: `src/test/competitive/reportPolling.test.tsx`. `CompetitiveSnapshot` shows "No competitive analysis yet" with "It appears here once one is ready." when no report is ready and nothing is scheduled.

### Task 5: T2 (investigation)
- Findings only. No change unless the cause is confirmed.
