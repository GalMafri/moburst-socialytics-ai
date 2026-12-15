# Refused writes that say nothing: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A press whose write the server refuses says "Not ... yet." next to the control, instead of changing nothing the person can see.

**Architecture:** Each place gets the app's own state line (`NOT_YET`, `NotYet`, `useNotYet` in `src/components/ui/not-yet.tsx`). The Remove on a learning returns its promise so the button turns busy, and its hook reports whether the delete was accepted.

**Tech Stack:** React, Testing Library, vitest.

**Spec:** QA report of 15 Dec 2026, findings C-V1, C-V2, D4, TL7.

## Global Constraints

- Lines come from `NOT_YET`: "Not saved yet." and "Not removed yet." No error text, no ids.
- A `Button` whose `onClick` returns its promise turns busy by itself (CLAUDE.md, Buttons).
- Tests are written first and watched failing on CI. Nothing runs on the owner's laptop.

## Findings and causes

- **C-V1** `src/pages/CompetitiveReportView.tsx` `castVote`: a refused vote is caught and only `console.warn`ed, so Implement, Not for us and Restore change nothing visible.
- **C-V2** same page, Remove on a learning: `onClick={() => void removeLearning(l.id)}` drops the promise (no busy state) and `useCompetitiveLearnings.remove` never looks at the delete's error, so a refusal is silent.
- **D4** `src/components/reports/calendar/ContentIdeasTab.tsx`: the approve chip's `onError` only `console.warn`s. The chip flips back with nothing said.
- **TL7** Checked, no change: Trends we track and Client notes already show "That change is not saved yet." on a refusal, and the Proof library Remove is disabled while busy and toasts the refusal (`useTlAction`). The QA entry overstated this one.

## Review Focus

- A vote refused for one suggestion must not leave its line on another suggestion's card.
- A second press after a refusal clears the old line first.
- Remove on a learning that is accepted shows no line and the row goes away.

### Task 1: Competitive page vote and Remove

**Files:** modify `src/pages/CompetitiveReportView.tsx`, `src/hooks/useInsightFeedback.ts`. Test: `src/test/competitive/refusedWritesSaySo.test.tsx`, `src/test/competitive/learningRemove.test.ts`.

- [ ] Write the failing tests (vote refused shows "Not saved yet." in that card; Remove refused shows "Not removed yet."; Remove pending is `aria-busy`; the hook's `remove` resolves false when the delete errors and true when it does not).
- [ ] Watch them fail on CI.
- [ ] `remove(id): Promise<boolean>` in the hook; the page keeps the failed gap text and shows `<NotYet>` in its card; Remove returns its promise and says `NOT_YET.remove` on false.
- [ ] Watch them pass on CI.

### Task 2: Approve chip

**Files:** modify `ContentIdeasTab.tsx`. Test: `src/test/calendar/approveRefusedSaysSo.test.tsx`.

- [ ] Failing test: a refused approval write shows "Not saved yet." and the chip reads "Mark as approved" again.
- [ ] `onError` sets a state line; the next press clears it; it renders above the board.
- [ ] Green on CI.
