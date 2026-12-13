// QA 10 Dec 2026 (Sinéad, BetterBee and Pay The Pyper): a report's deck was written once and never again, so 80
// corrected reports kept decks with the figures the corrections replaced. The deck is now built from the stored
// report (reports/deck.ts), and the report_deck job makes it again when, and only when, what it says changed.
import { describe, expect, it, vi } from "vitest";
import { deckPresentation, deckSource } from "../../../functions/_shared/reports/deck";
import { runReportDeck, type ReportDeckDeps, type StoredReport } from "../../../functions/run-scheduled-jobs/reports/rebuildDeck";
import { DECK_INCOMPLETE_WARNING } from "../../../functions/_shared/reports/shownWarnings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored report JSON
type Any = any;

const reportData = (facebookPosts: number): Any => ({
  client_name: "BetterBee",
  report_period: { current_month: { start: "2026-11-01", end: "2026-11-30" }, previous_month: { start: "2026-10-01", end: "2026-10-31" } },
  context: { content_pillars: ["Wellbeing"], primary_platforms: ["Instagram", "Facebook"] },
  sprout_performance: {
    profiles: [{ id: 1, network: "facebook" }],
    overall_totals: { impressions: 306 },
    platform_breakdown: [{ network: "Facebook", post_count: facebookPosts, current: { impressions: 306 }, changes: {} }],
    top_posts: [], top_posts_by_platform: {}, month_comparison: {},
  },
  ai_analysis: { sprout_performance_analysis: { month_over_month_summary: "Facebook impressions rose." }, executive_summary: "A steady month." },
  industry_trends: null,
  warnings: [DECK_INCOMPLETE_WARNING],
});

describe("a report's deck", () => {
  it("says the stored figures: a recounted post count is the deck's post count", () => {
    expect(deckPresentation(reportData(9), null, new Date("2026-12-10")).presentation_content).toContain("FACEBOOK: 9 posts");
    expect(deckPresentation(reportData(15), null, new Date("2026-12-10")).presentation_content).toContain("FACEBOOK: 15 posts");
  });

  it("never cuts a caption inside an emoji: Gamma fails a prompt holding half a character (USIMS, 10 Dec 2026)", () => {
    const rd = reportData(9);
    // 249 letters, then an emoji whose two halves sit at positions 249 and 250 of a 250-character cut.
    const text = "a".repeat(249) + "\u{1F30F} and more";
    rd.sprout_performance.top_posts_by_platform = { Instagram: [{ text, impressions: 10, permalink: "https://instagram.com/p/x" }] };
    const prompt = String(deckPresentation(rd, null, new Date("2026-12-10")).presentation_content);
    expect(prompt).toContain("a".repeat(249));
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(prompt)).toBe(false);
  });

  it("names LinkedIn's clicks only when the report has LinkedIn (QA 10 Dec 2026)", () => {
    const facebookOnly = String(deckPresentation(reportData(9), null, new Date("2026-12-10")).presentation_content);
    expect(facebookOnly).not.toMatch(/LinkedIn/);
    const rd = reportData(9);
    rd.sprout_performance.platform_breakdown.push({ network: "LinkedIn", post_count: 4, current: { impressions: 50 }, changes: {} });
    expect(String(deckPresentation(rd, null, new Date("2026-12-10")).presentation_content)).toContain("LinkedIn clicks include all post clicks");
  });

  it("says what the totals are: the organic figures of the period's posts, when the report counted them so", () => {
    const rd = reportData(9);
    rd.sprout_performance.metric_scope = "posts_published_organic";
    const prompt = String(deckPresentation(rd, null, new Date("2026-12-10")).presentation_content);
    expect(prompt).toContain("organic figures of the posts published in the report dates");
    expect(prompt).not.toContain("Profile totals cover only the report dates");
    expect(prompt).not.toContain("Profile activity within the exact report dates");
  });

  it("sets no fixed posting target: a lower post count than last period is the only posting criterion", () => {
    const steady = String(deckPresentation(reportData(9), null, new Date("2026-12-10")).presentation_content);
    expect(steady).not.toMatch(/posting frequency by 50%/);
    const rd = reportData(9);
    rd.sprout_performance.platform_breakdown[0].previous_post_count = 14;
    expect(String(deckPresentation(rd, null, new Date("2026-12-10")).presentation_content)).toContain("Post at least as often as the previous period (14 posts)");
  });

  it("has a fingerprint that changes with what it says, never with the day it is made", async () => {
    expect(await deckSource(reportData(9), null)).toBe(await deckSource(reportData(9), null));
    expect(await deckSource(reportData(9), null)).not.toBe(await deckSource(reportData(15), null));
  });
});

function harness(rd: Any, gammaUrl: string | null = "https://gamma.app/docs/old") {
  const report: StoredReport = { id: "r1", status: "completed", gamma_url: gammaUrl, report_data: rd, archived: false };
  const gamma = { create: vi.fn(async () => ({ generationId: "g1" })), read: vi.fn(async (): Promise<Any> => ({ status: "pending" })) };
  const deps: ReportDeckDeps = {
    now: () => new Date("2026-12-10T12:00:00Z"),
    readReport: async () => report,
    readInsights: async () => null,
    write: vi.fn(async (_id, patch, url) => {
      report.report_data = { ...report.report_data, ...patch };
      if (url) report.gamma_url = url;
    }),
    gamma,
  };
  const job = { id: "j1", client_id: "c1", attempts: 1, max_attempts: 12, payload: { report_id: "r1" } };
  return { report, gamma, deps, job };
}

describe("the report_deck job", () => {
  it("calls Gamma for nothing when the deck already says what the report says", async () => {
    const rd = reportData(9);
    const h = harness({ ...rd, deck_source: await deckSource(rd, null) });
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "done", result: { deck: "current" } });
    expect(h.gamma.create).not.toHaveBeenCalled();
    expect(h.deps.write).not.toHaveBeenCalled();
  });

  it("asks once, waits, then writes the new deck and keeps the one it replaced", async () => {
    const h = harness({ ...reportData(9), deck_source: await deckSource(reportData(15), null) });
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "queued" });
    expect(h.gamma.create).toHaveBeenCalledTimes(1);
    expect(h.gamma.create.mock.calls[0][0]).toContain("FACEBOOK: 9 posts");
    expect(h.report.report_data.deck_rebuild).toMatchObject({ generation_id: "g1" });

    // Still making it: the job waits again and asks for no second deck.
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "queued" });
    expect(h.gamma.create).toHaveBeenCalledTimes(1);

    h.gamma.read.mockResolvedValueOnce({ status: "completed", gammaUrl: "https://gamma.app/docs/new" });
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "done", result: { deck: "made" } });
    expect(h.report.gamma_url).toBe("https://gamma.app/docs/new");
    expect(h.report.report_data).toMatchObject({
      gamma_url: "https://gamma.app/docs/new", gamma_status: "success", deck_source: await deckSource(reportData(9), null), deck_rebuild: null,
      deck_history: [{ gamma_url: "https://gamma.app/docs/old", replaced_at: "2026-12-10T12:00:00.000Z" }],
      warnings: [],
    });

    // Made: the next run has nothing to do.
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "done", result: { deck: "current" } });
    expect(h.gamma.create).toHaveBeenCalledTimes(1);
  });

  it("never writes a deck of text the report no longer has", async () => {
    const h = harness({ ...reportData(9), deck_rebuild: { generation_id: "old-gen", source: await deckSource(reportData(15), null) } });
    await runReportDeck(h.job, h.deps);
    expect(h.gamma.read).not.toHaveBeenCalled();
    expect(h.gamma.create).toHaveBeenCalledTimes(1);
    expect(h.report.report_data.deck_rebuild.generation_id).toBe("g1");
  });

  it("asks again after Gamma fails a generation", async () => {
    const rd = reportData(9);
    const h = harness({ ...rd, deck_rebuild: { generation_id: "g0", source: await deckSource(rd, null) } });
    h.gamma.read.mockResolvedValueOnce({ status: "failed" });
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "queued" });
    expect(h.report.report_data.deck_rebuild).toBeNull();
    await runReportDeck(h.job, h.deps);
    expect(h.gamma.create).toHaveBeenCalledTimes(1);
  });

  it("asks again when Gamma's own answer for a failed generation carries an error (USIMS, 10 Dec 2026)", async () => {
    const rd = reportData(9);
    const h = harness({ ...rd, deck_rebuild: { generation_id: "g0", source: await deckSource(rd, null) } });
    h.gamma.read.mockResolvedValueOnce({ generationId: "g0", status: "failed", error: { message: "An error occurred while generating the gamma." } });
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "queued" });
    expect(h.report.report_data.deck_rebuild).toBeNull();
    await runReportDeck(h.job, h.deps);
    expect(h.gamma.create).toHaveBeenCalledTimes(1);
  });

  it("keeps waiting on a generation it could not read, and asks for no second deck", async () => {
    const rd = reportData(9);
    const h = harness({ ...rd, deck_rebuild: { generation_id: "g0", source: await deckSource(rd, null) } });
    h.gamma.read.mockResolvedValueOnce({ unreadable: "Gamma answered 503" });
    await expect(runReportDeck(h.job, h.deps)).rejects.toThrow(/could not be read/);
    expect(h.report.report_data.deck_rebuild.generation_id).toBe("g0");
    expect(h.gamma.create).not.toHaveBeenCalled();
  });

  it("leaves an unfinished report and an archived client alone", async () => {
    const h = harness(reportData(9));
    h.report.status = "processing";
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "skipped" });
    h.report.status = "completed"; h.report.archived = true;
    expect(await runReportDeck(h.job, h.deps)).toMatchObject({ status: "skipped" });
    expect(h.gamma.create).not.toHaveBeenCalled();
  });
});
