# Reports that look empty or wrong: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A report or run page that has nothing to show says what is missing, and a delete from the report page leaves the person somewhere that exists.

**Architecture:** Small changes in the pages that draw the gaps, each with the page's own wording. No data is changed.

**Tech Stack:** React, Testing Library, vitest.

**Spec:** QA report of 15 Dec 2026: R1, R2, R4, R6, C-R1, C-R3.

## Global Constraints

- Client-facing copy: no developer words, no vendor names, no ids.
- Tests first, watched failing on CI. Nothing runs on the owner's laptop.

## Findings and causes

- **R4** `ReportView.tsx` passes no `onDeleted` to `ReportActions`, so after a delete the page refetches to nothing and shows "This report is not available". Fix: go to the client's report history.
- **R2** An empty `pillar_alignment` (two empty lists) counts as present, so the Overview shows "0 pillars well represented, 0 need attention, 0 recommendations." over an empty card. Fix: empty lists count as absent.
- **R6** "In this report" lists TikTok and Instagram trend counts from `data_counts` while the report has no trends posts of its own to show. Fix: list a count only when the section behind it exists.
- **R1** A completed report whose data holds nothing for the Overview shows a blank tab. Fix: one sentence saying so.
- **C-R1** `CompetitiveRun.tsx` hides the whole Period and Run section for a publicly read set until one profile is read, and says nothing. Fix: a status line.
- **C-R3** The competitor feed says "No post in this window is from that company on that platform" when the pull found no posts at all. Fix: say the pull found none.

## Review Focus

- A report with only recommendations (no pillar lists) still shows its pillars section.
- A report that has its own TikTok posts still lists the TikTok count.
- Delete leaves the person on the history page for the same client, and a failed delete keeps them on the report.
- The feed with a filter that matches nothing among real posts keeps its old sentence.

### Task 1: Report page (R4, R2, R6, R1)
**Files:** modify `src/pages/ReportView.tsx`. Test: `src/test/reports/reportEmptyStates.test.tsx`.
- [ ] Failing tests for each of the four; watch them fail on CI.
- [ ] Implement; watch them pass.

### Task 2: Competitive pages (C-R1, C-R3)
**Files:** modify `src/pages/CompetitiveRun.tsx`, `src/pages/CompetitiveFeed.tsx`. Tests: `src/test/competitive/runNoProfileRead.test.tsx`, `src/test/competitive/feedNoPostsPulled.test.tsx`.
- [ ] Failing tests; implement; green.
