# Stored recommendations counter: implementation plan (part C)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A monthly social report stores `data_counts.total_recommendations` as the number of actions it recommends, counted the way the report page counts them, instead of 0.

**Architecture:** The page's trend reading (`reportTrends` and its helpers) moves into `supabase/functions/_shared/reports/reportTrends.ts`, together with one new function, `recommendationCount`, that holds the counting rule. `src/lib/reportFigures.ts` re-exports the moved names and calls `recommendationCount` in `reportCounts`. The pipeline's write step (`generateRunSummary` in `social/nodes.ts`) calls the same function on the analysis it stores and the period's stored trends it already holds.

**Tech Stack:** TypeScript, Deno edge functions, vitest. Tests run on GitHub CI only.

**Spec:** `docs/superpowers/specs/2026-12-15-no-empty-scheduled-reports-design.md`, part C. Parts A and B shipped in PR #198.

## Root cause (systematic debugging, Phase 1)

Since 19 Oct 2026 the social report writes no `content_calendar` (the weekly planner makes it). `generateRunSummary` still sets `total_recommendations` to the sum of calendar posts, falling back to `presentationData.total_recommendations`, which `buildPresentationContent` hard-codes to 0 (`nodes.ts` line 1225). Both are 0, so every report since stores 0. `reportCounts` in `src/lib/reportFigures.ts` counts `shownSocial(...).takeaways.length + shownSocial(...).recommendations.length + reportTrends(...).items.length`, which is right. The wrong stored 0 reaches the public API and the Claude connector (`serializers.ts`, `store.ts`). Nothing else reads the stored figure in `src` or `supabase/functions`.

## Global Constraints

- Nothing runs on the laptop: no vitest, tsc, deno check, builds or scripts. Tests run on GitHub CI only (push the branch, read the checks).
- Never edit `supabase/functions/_shared/api` or `supabase/functions/_shared/cost`.
- No API route or schema change, so no `npm run api:gen`. The field keeps its name and type.
- `content_calendar_days: calendar.length` stays as it is (0 is correct).
- `reportTrends.ts` stays free of Deno and network imports: the page imports it.
- Reports already made keep their stored 0. Correcting them is a production database write and needs the owner's explicit approval: ask, never do it here.
- Prose in PR text and docs: no em dashes, plain words.

## Review Focus

1. A report with stored themes whose angles repeat across weeks: counted once each, as the page lists them (Task 1 test).
2. A report whose own `industry_trends_analysis` has opportunities: those replace the themes' angles in the count (Task 1 test).
3. A report with no stored trends and no analysis: counts only takeaways and pillar recommendations, never fails on a missing block (Task 2 test).
4. A report with nothing recommended: stores 0, not a fallback number (Task 2 test).
5. The stored figure and `reportCounts(...).recommendations` on the same report: equal (Task 2 parity test).

---

### Task 1: Move the trend reading into the shared folder and add the counting rule

**Files:**
- Create: `supabase/functions/_shared/reports/reportTrends.ts`
- Modify: `src/lib/reportFigures.ts`
- Test: `supabase/tests/_shared/reports/reportTrends.test.ts` (new)

**Interfaces:**
- Produces, all exported from `reportTrends.ts`: `StoredThemeLike`, `TrendItem`, `ReportTrends`, `IndustryTrendsAnalysis`, `industryTrendsAnalysis(aiAnalysis: unknown): IndustryTrendsAnalysis | null`, `reportTrends(aiAnalysis: unknown, themes: readonly StoredThemeLike[] | null | undefined, opts?: { pending?: boolean }): ReportTrends`, and the new `recommendationCount(aiAnalysis: unknown, insights: ShownInsightsRow | null, trends: ReportTrends, companyNames?: readonly string[]): number`.
- Consumes: `shownSocial` and `ShownInsightsRow` from `./shownFields.ts`.
- `reportFigures.ts` re-exports `StoredThemeLike`, `TrendItem`, `ReportTrends`, `IndustryTrendsAnalysis`, `industryTrendsAnalysis` and `reportTrends`, so every existing importer keeps working. `themesInPeriod` stays in `reportFigures.ts`.

- [ ] **Step 1: Write the failing tests** in `supabase/tests/_shared/reports/reportTrends.test.ts` (`// @vitest-environment node`, import from `../../../functions/_shared/reports/reportTrends`):
  - `reportTrends lists the stored themes' angles once each, under their titles`: themes `[{title:"A",angle:"x"},{title:"B",angle:"y"},{title:"C",angle:"x"}]` give `items` `[{text:"x",theme:"A"},{text:"y",theme:"B"}]`, `source:"industry"`, `themes:3`.
  - `reportTrends uses the analysis' opportunities over the themes' angles`: an analysis `{industry_trends_analysis:{overview:"o",opportunities_for_client:["p","q"]}}` with one stored theme gives items `[{text:"p"},{text:"q"}]`.
  - `reportTrends falls back to the report's own TikTok and Instagram opportunities`, and `holds every figure while pending` (`{pending:true}` gives `items:[]`, `held:true`).
  - `recommendationCount adds the takeaways, the pillar recommendations and the trend items`: analysis with 2 `competitive_takeaways`, 3 `sprout_performance_analysis.pillar_alignment.recommendations` and trends from two distinct stored angles gives 7.
  - `recommendationCount is 0 for a report that recommends nothing`: `recommendationCount({}, null, reportTrends({}, null))` is 0.
- [ ] **Step 2: Push and read CI.** Expected: the new file fails (module not found). Nothing else changes.
- [ ] **Step 3: Create `reportTrends.ts`.** Move, unchanged, the `strings`, `words` and `record` helpers, the four types, `industryTrendsAnalysis` and `reportTrends` with their doc comments out of `reportFigures.ts`. Add `recommendationCount` returning `shown.takeaways.length + shown.recommendations.length + trends.items.length`, where `shown = shownSocial(aiAnalysis, insights, { companyNames })`.
- [ ] **Step 4: Edit `reportFigures.ts`.** Delete the moved code, keep `num` and `themesInPeriod`, add `export { industryTrendsAnalysis, reportTrends } from "../../supabase/functions/_shared/reports/reportTrends"` and `export type { ... }` for the four types. In `reportCounts`, import `recommendationCount` and set `recommendations: recommendationCount(ai, insights, trend, reportCompanyNames(data))`. `strings` is also used by nothing else left in the file; drop it if unused.
- [ ] **Step 5: Push and read CI.** Expected: the new tests and every existing `reportFigures`, `industryTrends`, `oldShapeReport` and `reportTrendCounts` test pass.
- [ ] **Step 6: Commit** `Move the report's trend reading into the shared folder` (the tests commit comes first in Step 2).

### Task 2: The pipeline stores the count the page shows

**Files:**
- Modify: `supabase/functions/_shared/pipelines/social/nodes.ts` (`generateRunSummary`, the `total_recommendations` line)
- Test: `supabase/tests/_shared/pipelines/social/nodes.test.ts` (new `describe`: "Generate Run Summary: the recommendations count")

**Interfaces:**
- Consumes: `recommendationCount`, `reportTrends` from `../../reports/reportTrends.ts`; `reportCompanyNames` from `../../reports/shownFields.ts`.
- Produces: `data_counts.total_recommendations` as a number equal to `reportCounts(report).recommendations` for the same report.

- [ ] **Step 1: Write the failing tests.** Reuse the file's `summary` helper pattern (`generateRunSummary` with `ai`, `industryTrends`, `clientData`):
  - `stores the actions the report recommends, not calendar posts`: `ai` has 2 takeaways and 3 pillar recommendations, `industryTrends` has two themes with different angles: `data_counts.total_recommendations` is 7 and `data_counts.content_calendar_days` is 0.
  - `counts the analysis' own opportunities when it has them`: `industry_trends_analysis.opportunities_for_client` of 2 with one stored theme: counts the 2, not the theme's angle.
  - `counts takeaways and pillar recommendations alone when no trends were read`: 4 and 0 trends gives 4; `{ sprout_performance_analysis: {} }` gives 0.
  - `stores the same number the report page counts`: `reportCounts(result).recommendations` (import `reportCounts` from `../../../../../src/lib/reportFigures`) equals `result.data_counts.total_recommendations` for the 7-action report.
- [ ] **Step 2: Push and read CI.** Expected: the three count tests and the parity test fail with 0 instead of 7, 2 or 4 (the root cause reproduced); the 0-recommendations test passes.
- [ ] **Step 3: Edit `generateRunSummary`.** Compute `const recommendations = recommendationCount(analysis, null, reportTrends(analysis, industry?.themes), reportCompanyNames(presentationData.client_name || clientData.client_name || config.client_name))` after `analysis` is built (it carries the `industry_trends_analysis` the page reads) and use it for `total_recommendations`. Remove the calendar reduce and the `presentationData.total_recommendations` fallback. Leave `content_calendar_days: calendar.length`. `industry.themes` entries carry `title` and `angle`, which satisfies `StoredThemeLike`.
- [ ] **Step 4: Push and read CI.** Expected: all checks green, including `cost-guard`, `api-docs` and `actions-coverage` (untouched).
- [ ] **Step 5: Commit** `The stored recommendations count is what the report recommends`.

### Task 3: Ship and verify

- [ ] Whole-branch review by one fresh reviewer; fix real findings.
- [ ] Open the PR, merge after green CI.
- [ ] Ask the Lovable agent (connector `send_message`, project `9444db2d-9d44-473f-b34f-26767e1c6c0c`) to deploy `run-scheduled-jobs`. If `src/` changed in a way the site serves (`reportFigures.ts` is only a refactor, but the bundle changes), publish with `deploy_project` and check the live bundle hash changed.
- [ ] Live check (SELECT only): after the next real report run, `data_counts.total_recommendations` is above 0 for a report with takeaways. Until then, report that this is unverified. Ask the owner before correcting old reports.
