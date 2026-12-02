// QA 2 Dec 2026, R1-01: a schedule's monthly run that is open but has no report row yet (it waits for the paired
// competitive analysis on the 7th) shows on the run page as a report on its way for its month, and the page offers
// no "Run monthly report" beside it. run-report answers a request with that same run.
import { cleanup, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { runView } from "@/hooks/useReportRun";
import { ReportRunStatus } from "@/components/reports/ReportRunStatus";

const request = (over: Record<string, unknown> = {}) => ({
  job_id: "sched", status: "waiting", requested_at: "2026-12-07T07:15:02Z", range_start: "2026-11-01", range_end: "2026-11-30",
  report_id: null, open: true, runs: 0, next_at: "2026-12-07T07:15:00Z", scheduled: true, ...over,
});

describe("a schedule's run that has not made its report yet", () => {
  it("reads as a scheduled report on its way, not as idle", () => {
    expect(runView(request(), null, false)).toEqual({ state: "scheduled", requestedAt: "2026-12-07T07:15:02Z", range: { start: "2026-11-01", end: "2026-11-30" } });
    // Once it has its report row it is a report being made, as any run.
    expect(runView(request({ report_id: "r" }), null, false)).toMatchObject({ state: "running", reportId: "r" });
    // A finished scheduled run is never this page's ready run.
    expect(runView(request({ open: false, status: "done", report_id: "r" }), null, false).state).toBe("idle");
  });

  it("the status says a report for that month is on its way", () => {
    const { container } = render(<ReportRunStatus view={{ state: "scheduled", requestedAt: "2026-12-07T07:15:02Z", range: { start: "2026-11-01", end: "2026-11-30" } }} kind="monthly" />);
    const text = container.textContent ?? "";
    cleanup();
    expect(text).toContain("The scheduled report for this period is on its way");
    expect(text).toContain("Nov 1, 2026");
    expect(text).not.toMatch(/fail|error|Starting the/i);
  });
});
