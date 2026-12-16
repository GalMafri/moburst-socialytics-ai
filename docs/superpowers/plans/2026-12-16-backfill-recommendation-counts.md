# Correct the stored recommendation counts of old reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Every completed social report made since 19 Oct 2026 that stores `data_counts.total_recommendations` as 0 because of the calendar bug (fixed for new reports by PR #199) stores what its page shows today.

**Architecture:** One recorded migration. It counts the way PR #199's rule counts (`recommendationCount` in `supabase/functions/_shared/reports/reportTrends.ts`), written in SQL because a migration cannot run TypeScript. A CI test runs the SQL and the TypeScript on the same reports and requires equal counts. The migration keeps each report id with its old and new value in a table, and a copy of that record is committed in `docs/data-fixes/`.

**Tech Stack:** PostgreSQL (PGlite in tests), vitest on GitHub CI.

**Spec:** the owner's "Yes, correct them" (relayed 16 Dec 2026) and PR #199 ("Stored recommendations count: what the report recommends, as the page counts it").

## Global Constraints

- Only `report_data.data_counts.total_recommendations` changes, and only on reports created on or after 2026-10-19, `status = 'completed'`, storing the number 0 with `content_calendar_days` 0 (the bug's signature). No other field and no other report.
- The new value is the page's `counts.recommendations`: competitive takeaways, pillar recommendations (the newest confirmed insights row's where it has any) and trend recommendations (the period's stored themes, the report's industry analysis, or its own TikTok and Instagram opportunities). It excludes the endorsed competitor gaps the page adds on top, as PR #199's stored figure does.
- A report whose lists hold something the SQL rule does not read (an item that is not text) is left as it is and recorded as skipped.
- Nothing runs on the laptop. Tests run on CI. Nothing is pressed on the live site.

## Review Focus

- A takeaway or recommendation made only of sentences about the team's review is not counted, as the page does not show it; one that also holds a real sentence is counted.
- Insights rows: the newest confirmed row wins; a row of another kind, or one with an empty recommendations list, leaves the report's own pillar recommendations.
- Stored themes count only for weeks that start inside the report's period, from done or partial weeks, not dismissed, for the report's own client.
- A report whose correct count is 0 is left unchanged.
- Running the migration twice changes nothing the second time.

## Preview (SELECT only, 16 Dec 2026)

46 completed reports since 19 Oct 2026 store 0. One more since then (15 Dec) already stores 4 (PR #199). One report before 19 Oct stores 0 and is out of scope. Insights rows are all of kind social. No takeaway, recommendation or opportunity in scope is made only of review sentences.

### Task 1: SQL rule with TypeScript parity (tests first)
- Test: `supabase/tests/migrations/recommendationCountsBackfill.test.ts`, "matches the TypeScript rule".
- `public.rc_backfill_count(report_id uuid) returns integer` (null when a list holds an item the rule does not read), with helpers `rc_kept(text)` and `rc_counted(text)`.

### Task 2: Recorded backfill
- Test: same file, "corrects", "keeps the record", "undo restores", "second run changes nothing".
- `public.recommendation_count_backfill (report_id, old_value, new_value, outcome, recorded_at)`; the `do` step updates `report_data` with `jsonb_set` on that one path; helpers are dropped at the end.

### Task 3: Record in the repo
- `docs/data-fixes/2026-12-16-recommendation-counts.csv`: report id, old value, new value, written from the preview and checked against the read-back after the migration applies.
