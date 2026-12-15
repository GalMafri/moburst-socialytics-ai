# No empty scheduled social reports (15 Dec 2026)

## Why

In December four monthly social reports came out empty and each got a Gamma deck: Natural Intelligence (7 Dec), Aranelli (7 Dec), Evereden (14 Dec) and Answerburst (9 Dec). The owner: "The tool should block a report until setup passes."

What the code and the data show:

- Natural Intelligence and Aranelli are demo copies. Their report came from an active monthly social schedule that fired in the 07:15 daily run. A demo copy is never strategy-only (`client_strategy_only` exempts it on purpose), so the daily run's Sprout gate let it through. The new-client first report (`lifecycle_first_output`) already skips demo copies; the daily run does not.
- Evereden's report was the demo's own report, made through `run-report`. The demo makes a social report with no Sprout data on purpose (`api/demo/steps.ts`, the `performance_data_unavailable` gap). That one is wanted.
- Answerburst is a real client. Its first report ran about three minutes after its first Sprout account was connected and covered November, before it joined. Sprout answered with zero posts on all three accounts, and no industry trends were stored for that month. Socialytics keeps no Sprout figures of its own, so "Sprout data has not arrived" cannot be told apart from "the brand posted nothing".

## Goals

1. A demo copy gets no scheduled social report. The demo's own report stays exactly as it is.
2. A scheduled social report for a month with no posts and no stored trends is not made: no analysis, no deck, no report row, no alert. The schedule moves on to its next run.
3. The stored `data_counts.total_recommendations` counts what the report recommends, the way the report page counts it.

## Non-goals

- No change to manual runs a person starts, the demo's report, competitive reports, the weekly planner or the calendar.
- No change to strategy-only clients (already gated).
- No new setup screen. The schedule's last result says why a month was skipped.

## Anti-goals

- A client with real activity losing a report.
- A skipped month being retried all month or raising the "report is late" Slack alert.
- Breaking the demo flow.

## Approaches considered

1. **Gate every social report on "connected to Sprout and data arrived"** (the first approved design). Rejected after reading the code: it blocks the demo's deliberate report, and "data arrived" cannot be detected.
2. **Restate the daily-run SQL (`enqueue_scheduled_report_jobs`) to skip demo copies.** Works, but the nightly checks (`run_live_checks`, `scheduled_report_gaps`) would then flag the skipped schedules as overdue, so three functions would need restating.
3. **Chosen: decide in the dispatch and the pipeline.** The dispatch already ends a strategy-only occurrence quietly and moves the schedule on; a demo copy's scheduled social occurrence ends the same way, so no check sees an overdue schedule. The empty-month decision needs what Sprout answered, which only the pipeline knows, so the pipeline stops with a recognised reason and the dispatch closes the occurrence instead of retrying it.

## Design

**A. Demo copies (dispatch, `run-scheduled-jobs/dispatch.ts`).** Next to the strategy-only gate: a schedule's social job (not a manual run) for a client with `demo_job_id` set, with no report started yet, ends as skipped with the reason "A demo copy gets no scheduled social report." The schedule's occurrence closes (`store.close`), as the strategy-only gate does. No retries: a client's demo mark does not flicker the way its Sprout accounts can.

**B. Empty months (pipeline `definitions/social.ts`, then dispatch).**
- In the `stored_trends` step, once both Sprout and the stored trends are read: when the run is scheduled (`request.scheduled === true`), is not a replay, Sprout counted no posts published in the report period (the sum of `platform_breakdown[].post_count` is 0, or Sprout was skipped), and no industry trends are stored for the period (no themes and no posts), the step throws `SelectionFact("no_activity", ...)`. The run stops at once with no further tries, before the synthesis, the insights and the deck, so nothing is paid for past the Sprout read.
- In the dispatch's `watch`: an in-app run that stopped with an outcome that begins with `no_activity` drops the report row, advances the schedule to its following run with the last result "No report for <period>: no posts and no industry trends in the period.", sends no alert and ends the job as skipped. Every other stop is retried as today.
- A new client's first report is started by `lifecycle_first_output`, which the lifecycle runs again every week until a report exists. So it treats a social schedule whose last result starts with "No report for" as handled (`quiet_month`): the schedule's own next run makes the first report, instead of the same empty month being started again each Monday (found in review; migration `20261215120000_first_report_quiet_month.sql`).

**C. The recommendations counter (pipeline write step, `social/nodes.ts`).** Since 19 Oct 2026 the report writes no content calendar (the weekly planner makes it), but `total_recommendations` still counts calendar posts, so every report since stores 0. The app's report page counts correctly from the content (`reportCounts` in `src/lib/reportFigures.ts`); the stale figure reaches the public API and the Claude connector as `counts.total_recommendations`. The counter will count the competitive takeaways, the pillar recommendations and the trend recommendations, the same way the page does. To keep one counting rule, the page's `reportTrends` moves into `supabase/functions/_shared/reports/` and the page imports it from there (it already imports `shownFields` from that folder). `content_calendar_days` stays: 0 is correct, there is no calendar. Reports already made keep their stored 0 unless the owner approves correcting them in the database.

## Builder's calls (mine, open to correction)

- The empty-month rule applies to scheduled runs only. A person who presses Run report gets the report they asked for.
- A month where Sprout was skipped counts as a month with no posts (a scheduled run with no Sprout accounts and no trends is just as empty).
- A and B ship together in one pull request; C ships in its own, after.

## Testing

Test-first, on GitHub CI (nothing runs on the laptop):
- `supabase/tests/run-scheduled-jobs/dispatch.test.ts`: a demo copy's scheduled social job is skipped and its occurrence closed; its manual run still starts; a run stopped with `no_activity` closes the occurrence with no alert and no retry; any other stop is still retried.
- `supabase/tests/_shared/pipelines/definitions/social.test.ts`: a scheduled run with zero posts and no trends stops at `stored_trends` with `no_activity`; with posts, with trends, as a manual run, or as a replay it goes on to `normalize`.
- C: the stored count equals the page's count for the same analysis.
