/* eslint-disable @typescript-eslint/no-explicit-any -- stored report JSON and database doubles are untyped. */
// The job that writes a recounted report's performance text again: started only by its key, nothing written until the
// lines match the figures, the text as it was kept beside the new one.
import { describe, expect, it } from "vitest";
import { isPerformanceRewrite, runPerformanceRewrite } from "../../../functions/run-scheduled-jobs/reports/rewritePerformance";
import { baderReport } from "../../_shared/reports/fixtures/baderNovemberFigures";

type Any = any;
const row = (over: Any = {}) => ({
  id: "r1", client_id: "c1", status: "completed", created_at: "2026-12-07T08:00:00Z", date_range_start: "2026-11-01", date_range_end: "2026-11-30",
  report_data: [baderReport()], correction_audit: { original: { sprout_performance: { kept: true } }, corrections: [{ what: "sprout_figures" }] }, clients: { name: "Bader Law", archived_at: null }, ...over,
});
function fakeDb(report: Any) {
  const updates: Any[] = [];
  const from = (table: string) => {
    let patch: Any = null;
    const done = () => (patch ? (updates.push({ table, patch }), { data: null, error: null }) : { data: table === "reports" ? report : [], error: null });
    const q: Any = { select: () => q, eq: () => q, in: () => q, lte: () => q, order: () => q, limit: () => q, update: (p: Any) => { patch = p; return q; }, maybeSingle: async () => done(), then: (ok: Any, no: Any) => Promise.resolve(done()).then(ok, no) };
    return q;
  };
  return { db: { from }, updates };
}
const answer = (over: Any = {}) => JSON.stringify({
  month_over_month_summary: "Engagements rose from 609 to 2,006, led by one boosted giveaway.",
  key_insights: ["Instagram leads the conversation: it drew 16 of the account's 27 comments.", "LinkedIn is the click driver: it brought 291 of 293 link clicks.", "One giveaway made Facebook's month: the ticket Reel earned 1,391 engagements."],
  platform_breakdown: ["Facebook", "TikTok", "Instagram", "LinkedIn", "YouTube"].map((platform) => ({ platform, headline: "A steady month", insights: ["Regular posts kept the page active."] })),
  ...over,
});
const wrong = answer({ month_over_month_summary: "Shares reached 229." });
const job = (over: Any = {}) => ({ id: "j1", client_id: "c1", attempts: 1, max_attempts: 7, payload: { table: "reports", report_id: "r1" }, ...over });
const model = (...replies: string[]) => {
  const asked: Any[] = [];
  return { asked, deps: { now: () => new Date("2026-12-31T12:00:00Z"), complete: async (body: Any) => { asked.push(body); return replies.shift() ?? ""; } } };
};

describe("the performance text job", () => {
  it("runs only for the key that names it", () => {
    expect(isPerformanceRewrite({ dedupe_key: "report_text:r1:performance-rewrite" })).toBe(true);
    for (const dedupe_key of ["report_text:r1:finished", "report_text:r1:figures-repair:2026-12-10", null, undefined]) expect(isPerformanceRewrite({ dedupe_key })).toBe(false);
  });

  it("writes the section in place and keeps the text as it was", async () => {
    const d = fakeDb(row()), m = model(answer());
    expect(await runPerformanceRewrite(d.db, job(), m.deps)).toMatchObject({ status: "done", result: { rewritten: true, refused_first: [] } });
    expect(m.asked).toHaveLength(1);
    const { report_data, correction_audit: audit } = d.updates[0].patch;
    expect(report_data[0].ai_analysis.sprout_performance_analysis.platform_breakdown[1]).toMatchObject({ platform: "TikTok", headline: "A steady month" });
    expect(report_data[0].sprout_performance).toEqual(baderReport().sprout_performance);
    expect(audit.original).toEqual({ sprout_performance: { kept: true }, ai_analysis: baderReport().ai_analysis });
    expect(audit.corrections[1]).toMatchObject({ what: "performance_text", job_id: "j1", before: { month_over_month_summary: "Engagements rose 229% while video views rose 2033%." } });
  });

  it("asks once more for the lines that do not match, with why", async () => {
    const d = fakeDb(row()), m = model(wrong, answer());
    expect((await runPerformanceRewrite(d.db, job(), m.deps)).status).toBe("done");
    expect(m.asked[1].messages[2].content).toMatch(/Shares reached 229.*229/s);
    expect(d.updates).toHaveLength(1);
  });

  it("writes nothing while a line that must stand is wrong, and stops after three tries", async () => {
    const d = fakeDb(row());
    expect(await runPerformanceRewrite(d.db, job(), model(wrong, wrong).deps)).toMatchObject({ status: "queued", available_at: "2026-12-31T12:01:00.000Z", reason: expect.stringContaining("229") });
    expect((await runPerformanceRewrite(d.db, job({ attempts: 3 }), model("").deps)).status).toBe("failed");
    expect(d.updates).toEqual([]);
  });

  it("does not pay twice for a report it already wrote, and leaves an archived client alone", async () => {
    const m = model(answer());
    const written = row({ correction_audit: { corrections: [{ what: "performance_text", job_id: "j1" }] } });
    expect(await runPerformanceRewrite(fakeDb(written).db, job(), m.deps)).toMatchObject({ status: "done", result: { already_written: true } });
    expect((await runPerformanceRewrite(fakeDb(row({ clients: { name: "Bader Law", archived_at: "2026-12-01" } })).db, job(), m.deps)).status).toBe("skipped");
    expect(m.asked).toEqual([]);
  });
});
