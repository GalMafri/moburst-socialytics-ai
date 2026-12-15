# Edit report overwrite and the Analytics recommendations count: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Edit report never wipes what the person did not touch or saves a period that makes no sense, and Analytics counts recommendations as each report page does.

**Architecture:** The Edit dialog reads the report as it is when it opens, sends only the fields the person changed, and holds Save with a reason when nothing changed or the period is cleared or reversed. Analytics reads the shown insights of the reports in its window in one query and passes each report's row to `reportCounts`.

**Tech Stack:** React, TanStack Query, Testing Library, vitest.

**Spec:** QA report of 15 Dec 2026: R3, R7.

## Global Constraints

- Client-facing copy: no developer words. Edit report is an admin dialog.
- Tests first, watched failing on CI. Nothing runs on the owner's laptop. Nothing written to production.
- `supabase/functions/_shared/reports/shownFields.ts` is the one reader of shown insights; the new plural read uses its `SHOWN_INSIGHT_COLUMNS` and `ShownInsightsRow`, and never fails its reader.

## Causes (systematic-debugging, phase 1)

- **R3** `ReportActions.tsx:74-76` sets the dialog fields once from props; nothing syncs them. A deck link that arrives after the page mounted is not in the field, and Save writes `gamma_url: null`. Save also sends all three fields every time and accepts a cleared or reversed period.
- **R7** `AIDeepInsights.tsx:140` calls `reportCounts(rd, null, trends)`; the report page passes the insights row (`ReportView.tsx:431`). A report whose recommendations live in its insights row counts 0 on Analytics and N on its page.

## Review Focus

- A person who changes only the end date does not touch the link or the start date in the write.
- A report that never had dates can still have its link edited.
- Analytics holds the Recommendations tile while the insights read is pending, and falls back to each report's own figures when the read fails or hangs (the same wait as the themes).
- A report with no insights row counts as before.

### Task 1: R3 (ReportActions)
Files: modify `src/components/reports/ReportActions.tsx`. Test: `src/test/reports/reportEditDialog.test.tsx`.
- [ ] Failing tests: link that arrived late survives; only changed fields are sent; Save held with a reason for nothing changed, a cleared date, a reversed period.
- [ ] Implement; green.

### Task 2: R7 (Analytics)
Files: modify `src/hooks/useReportInsights.ts` (add `useReportsInsights`), `src/components/analytics/AIDeepInsights.tsx`. Test: `src/test/analytics/reportInsightsCounts.test.tsx`.
- [ ] Failing tests: insights recommendations are counted; the tile is held while the read is pending; a failed read falls back to own figures.
- [ ] Implement; green.
