# Rewrite the performance text of recounted reports

**Goal:** The monthly reports whose text still quotes comments, shares, reactions and clicks from before the 10 Dec organic recount read right against the figures on the page.

**Approved:** Lital, 31 Dec 2026, about $6.50 in all, one report first for Lital to look at.

**Approach:** One model call per report writes three fields again from the report's own figures: the month's summary, the key insights and the platform notes. Everything else stays as written. Code checks every number and every direction in the answer against the figures the page shows; what does not check out is asked for once more, then left out or the job tries again. Patching numbers sentence by sentence (the existing `report_text` job) is what left headlines that contradict their own figures.

**Constraints:** no database change; runs only when asked for by key; the text as it was is kept in `correction_audit`; the section never mentions the recount, a data tool or a model.

## Tasks

1. `supabase/functions/run-scheduled-jobs/reports/performanceText.ts`: the figures a report's page shows as facts (`performanceFacts`), the check of one text (`textProblem`), the request (`performanceRequest`), the check of an answer (`answerProblems`) and what is left of an answer once its wrong lines are out (`keepSound`). Tests: `supabase/tests/run-scheduled-jobs/reports/performanceText.test.ts`.
2. `supabase/functions/run-scheduled-jobs/reports/rewritePerformance.ts`: the job. Runs for a `report_text` job whose key ends in `performance-rewrite`, so `report_text_enqueue('reports', id, 'performance-rewrite')` starts it, once per report. Tests: `supabase/tests/run-scheduled-jobs/reports/rewritePerformance.test.ts`.
3. Push once, deploy `run-scheduled-jobs`, start Bader Law's November report, check it live as staff and as the client, show Lital.
4. After Lital has seen it: the others, then a scan of all of them against their figures.

## Review focus

- A figure that is right for the whole account but written about one platform.
- A share of a total ("16 of the firm's 27 comments").
- A direction with no number in it ("Views fell steeply").
- A change from almost nothing, written as a five-digit percent.
- A report written before platform notes existed: its fields stay as they are.
