// Stored report text that quotes a figure the report no longer shows (Lital,
// 20 Oct 2026, "fix this"): found by comparing the text's numbers with the
// report's figures as written and as shown, rewritten by one model call per
// report, checked, and put back in place with every other word untouched.

import { describe, expect, it, vi } from "vitest";
import {
  mixedNetworks, describeMixed, applyCorrections, checkCorrection, competitiveFigures, CORRECTION_SYSTEM, correctionPrompt, figureIds, numbersIn, parseCorrection, quotedFigures, sentences, socialFigures, staleReportText,
} from "../../supabase/functions/_shared/reports/reportText";
import type { Answer, Figure, StaleSentence } from "../../supabase/functions/_shared/reports/reportText";
import { reportTextCheck, runReportText } from "../../supabase/functions/run-scheduled-jobs/reports/correctText";
import { floorStoredFigures } from "../../supabase/functions/run-scheduled-jobs/reports/repairStored";
import { clientFiguresFromStoredPosts } from "../../supabase/functions/_shared/competitive/storedFigures";
import { SPROUT_RATE_LABEL } from "@/lib/rateLabels";
import { BADER_POSTS, BADER_REPORT } from "./competitive/fixtures/bader20260930";

/**
 * As a model that names its figures: each number of an answer that the sentence did not have cites the listed
 * figure with its value, kind and direction (the ids of correctionPrompt).
 */
function citing(stale: StaleSentence[], shown: Figure[], texts: Map<string, string>): Answer {
  const ids = figureIds(stale, shown);
  const cites = new Map([...texts].map(([id, text]) => {
    const claims = new Map(quotedFigures(text).map((c) => [c.start, c]));
    return [id, numbersIn(text).flatMap((n) => {
      const c = claims.get(n.start);
      const hit = ids.find((x) => Math.abs(x.figure.value - n.value) <= n.tolerance && (!c || c.kind === x.figure.kind) && (!c?.trend || x.figure.trend === c.trend));
      return hit ? [{ number: n.text, figure: hit.id }] : [];
    })];
  }));
  return Object.assign(new Map(texts), { cites });
}
/** The same for a model that only has the prompt: the figures are its "- f3 label: value" lines. */
/** Bader Law's stale sentences with the figures the report shows now. */
const fix = (t: string) => t.replace("28.6%", "0.12%").replace("94 posts", "65 posts").replace("42 posts", "13 posts").replace("0.07%", "1.28%").replace("0.23%", "2.89%").replace("0.14%", "1.62%");
function citesFromPrompt(message: string, text: string): Array<{ number: string; figure: string }> {
  const listed = [...message.matchAll(/^- (f\d+) .*: (.+)$/gm)].map((m) => ({ id: m[1], values: numbersIn(m[2]).map((n) => n.value) }));
  return numbersIn(text).flatMap((n) => {
    const hit = listed.find((l) => l.values.some((v) => Math.abs(v - n.value) <= n.tolerance));
    return hit ? [{ number: n.text, figure: hit.id }] : [];
  });
}

const repaired = clientFiguresFromStoredPosts(BADER_REPORT, { socialPosts: BADER_POSTS }).report_data;
const stale = () => staleReportText("competitive", repaired, competitiveFigures(BADER_REPORT, "stored"), competitiveFigures(repaired, "shown"));

describe("numbers a text quotes as figures", () => {
  it("reads rates, shares and counts, and never a target", () => {
    const claims = quotedFigures("Engagement rate per post at 28.6% is inflated; 94 posts, 21.9 a week, 13,809 followers, 1.7M views and 2,533 engagements. Target 0.8%+ and aim for 3 posts.");
    expect(claims.map((c) => [c.text, c.kind])).toEqual([["28.6%", "percent"], ["94", "posts"], ["21.9", "cadence"], ["13,809", "audience"], ["1.7M", "impressions"], ["2,533", "engagement"]]);
    expect(quotedFigures("TikTok rate is high on a 42-follower base")[0]).toMatchObject({ value: 42, kind: "audience" });
    expect(quotedFigures("Post 3 Reels/week and test 12:00 and 18:00 UTC for 4 weeks.").map((c) => [c.value, c.kind])).toEqual([[3, "cadence"]]);
    expect(quotedFigures("Moburst posts 3.3 times weekly versus 4.5 across competitors.").map((c) => [c.value, c.kind])).toEqual([[3.3, "cadence"]]);
  });

  it("splits sentences without breaking a decimal or an abbreviation", () => {
    const text = "Rate at 0.5% held. Posts, e.g. Reels, rose to 12. Done";
    expect(sentences(text).map((s) => s.text)).toEqual(["Rate at 0.5% held.", " Posts, e.g. Reels, rose to 12.", " Done"]);
  });
});

describe("Bader Law's competitive report, September 2026", () => {
  it("finds the sentences that quote an old rate or count, and leaves the rest", () => {
    const found = stale();
    expect(found.map((s) => s.numbers.map((n) => n.text).join(" "))).toEqual(["28.6%", "94", "42", "0.07%", "0.23%", "0.14%", "94"]);
    expect(found[0]).toMatchObject({ path: ["competitor_breakdowns", 0, "engagement_level"], sentence: "Engagement rate per post at 28.6% is inflated by small-follower TikTok; Facebook and Instagram rates are much lower." });
    expect(found[0].numbers[0].now.map((f) => f.label)).toContain("Bader Law, all platforms, compared engagement rate");
    // The summary is written from the shown figures when the report is read; "13 posts", "19 YouTube uploads" and the 42-follower TikTok still hold.
    expect(found.some((s) => s.path[0] === "executive_summary")).toBe(false);
    expect(found.some((s) => /19 YouTube uploads|42-follower|13 posts/.test(s.sentence))).toBe(false);
  });

  it("tells the model only those sentences, what each number was, and the figures shown now", () => {
    const prompt = correctionPrompt({ client: "Bader Law", kind: "competitive", period: "2026-09-01 to 2026-09-30" }, stale(), competitiveFigures(repaired, "shown"));
    expect(prompt).toContain('s1 (competitor breakdowns / Bader Law / engagement level): Engagement rate per post at 28.6%');
    expect(prompt).toContain("Bader Law, all platforms, compared engagement rate: 0.12%");
    expect(prompt).toContain("compared on likes, comments and shares");
    expect(prompt).toContain("Bader Law, all platforms, posts: 65");
    expect(CORRECTION_SYSTEM).toMatch(/change only the words whose claim depends on those numbers/);
    expect(CORRECTION_SYSTEM).toMatch(/Never add an em dash or an en dash/);
  });

  it("puts the corrected sentences back and refuses an answer that invents a number or adds a dash", () => {
    const found = stale();
    const good = citing(found, competitiveFigures(repaired, "shown"), new Map(found.map((s) => [s.id, s.sentence.replace("28.6%", "0.12%").replace("94 posts", "65 posts").replace("42 posts", "13 posts").replace("0.07%", "1.28%").replace("0.23%", "2.89%").replace("0.14%", "1.62%")])));
    expect(checkCorrection(found, good, competitiveFigures(repaired, "shown"))).toBeNull();
    expect(checkCorrection(found, new Map([...good, ["s1", "Engagement rate per post at 7.5% is high."]]), competitiveFigures(repaired, "shown"))).toMatch(/7\.5%/);
    expect(checkCorrection(found, new Map([...good, ["s1", "Engagement rate is 0.12% — low."]]), competitiveFigures(repaired, "shown"))).toMatch(/dash/);
    expect(checkCorrection(found, parseCorrection("no json"), [])).toMatch(/could not be read/);
    const applied = applyCorrections(repaired.ai_analysis, found, good)!;
    expect(applied.ai.competitor_breakdowns[0].engagement_level).toBe("Engagement rate per post at 0.12% is inflated by small-follower TikTok; Facebook and Instagram rates are much lower.");
    expect(applied.ai.recommended_schedule.rationale).toBe("Reduce from 65 posts to 19/week and concentrate into repeatable series, keeping Thu/Tue weight where the landscape is active. Test 12:00, 18:00, and 22:00 UTC for 4 weeks and compare engagement rate per post by network.");
    // Every other field word for word.
    expect(applied.ai.gaps_for_client).toEqual(repaired.ai_analysis.gaps_for_client);
    expect(applied.ai.competitor_breakdowns[0].platform_notes[1]).toEqual(repaired.ai_analysis.competitor_breakdowns[0].platform_notes[1]);
    expect(applied.changed).toHaveLength(7);
    expect(repaired.ai_analysis.competitor_breakdowns[0].engagement_level).toMatch(/28\.6%/);
  });
});

describe("a monthly report: Sprout's own figures, and the competitive figures beside them", () => {
  const rd = { sprout_performance: {
    overall_totals: { engagements: 3341, impressions: 996405, reactions: 1987, comments: 109, shares: 632, link_clicks: 223, video_views: 1851832 },
    platform_breakdown: [
      { network: "Facebook", post_count: 13, current: { shares: 24, comments: 47, reactions: 469, engagements: 963, impressions: 846738, video_views: 205032, link_clicks: 49 } },
      { network: "Instagram", post_count: 15, current: { shares: 556, comments: 43, reactions: 412, engagements: 1027, impressions: 102229, video_views: 19679 } },
    ],
  }, ai_analysis: {
    sprout_performance_analysis: { key_insights: ["Facebook drove 963 engagements from 13 posts at a 0.34% engagement rate.", "Impressions reached 996,405."] },
    competitive_takeaways: ["Share of voice is 41% on 94 posts, ahead of Morgan & Morgan's 51.", "Engagement rate per post at 28.6% leads the field."],
    content_calendar: [{ posts: [{ copy: "94 posts" }] }],
  } };
  // The competitive report the monthly report shows: Bader's September report, as written and as shown now.
  const beside = { stored: competitiveFigures(BADER_REPORT, "stored", "competitive|"), shown: competitiveFigures(repaired, "shown", "competitive|") };

  it("names the client's own rate as the app does, in the figure labels and in the correction prompt", () => {
    const own = socialFigures(rd);
    const rates = own.filter((f) => f.key.endsWith("|engagement_rate"));
    expect(rates.length).toBeGreaterThan(0);
    for (const f of rates) {
      expect(f.label.endsWith(`, ${SPROUT_RATE_LABEL}`), f.label).toBe(true);
      expect(f.label).not.toMatch(/Sprout engagement rate/i);
    }
    const prompt = correctionPrompt({ client: "Bench", kind: "social" }, [], own);
    expect(prompt).toContain(`the ${SPROUT_RATE_LABEL.toLowerCase()} is Sprout's engagements over Sprout's impressions`);
    expect(prompt).not.toMatch(/Sprout engagement rate/i);
  });

  it("never flags the report's own Sprout figures, and finds the competitive figures that changed", () => {
    const own = socialFigures(rd);
    const found = staleReportText("social", rd, [...own, ...beside.stored], [...own, ...beside.shown]);
    expect(found.map((s) => [s.path.join("."), s.numbers.map((n) => n.text)])).toEqual([
      ["competitive_takeaways.0", ["41%", "94"]],
      ["competitive_takeaways.1", ["28.6%"]],
    ]);
  });
});

describe("Moburst's monthly report of 16 Oct 2026 (fd501cba)", () => {
  // The stored figures and text of the report, as read from the database on 20 Oct 2026.
  const change = (current: number, previous: number, percent: number) => ({ current, previous, percent, absolute: current - previous });
  const rd = {
    sprout_performance: {
      overall_totals: { shares: 0, comments: 4, reactions: 71, engagements: 542, impressions: 7350, link_clicks: 465, video_views: 292 },
      month_comparison: {
        current_month: { shares: 0, comments: 4, reactions: 71, engagements: 542, impressions: 7350, link_clicks: 465, video_views: 292 },
        previous_month: { shares: 2, comments: 5, reactions: 102, engagements: 673, impressions: 9424, link_clicks: 551, video_views: 575 },
        changes: { engagements: change(542, 673, -19.5), impressions: change(7350, 9424, -22), video_views: change(292, 575, -49.2) },
      },
      platform_breakdown: [
        { network: "LinkedIn", post_count: 11, previous_post_count: 14, current: { shares: 0, comments: 3, reactions: 54, engagements: 521, impressions: 5476, link_clicks: 464, video_views: 198 }, previous: { shares: 2, comments: 4, reactions: 93, engagements: 649, impressions: 7725, link_clicks: 550, video_views: 442 }, changes: { engagements: change(521, 649, -19.7), impressions: change(5476, 7725, -29.1) } },
        { network: "Instagram", post_count: 2, previous_post_count: 1, current: { shares: 0, comments: 1, reactions: 17, engagements: 20, impressions: 1249, link_clicks: 0, video_views: 4 }, previous: { shares: 0, comments: 1, reactions: 4, engagements: 5, impressions: 745, link_clicks: 0, video_views: 15 }, changes: { engagements: change(20, 5, 300), impressions: change(1249, 745, 67.7), video_views: change(4, 15, -73.3) } },
        { network: "Facebook", post_count: 1, previous_post_count: 3, current: { shares: 0, comments: 0, reactions: 0, engagements: 1, impressions: 625, link_clicks: 1, video_views: 90 }, previous: { shares: 0, comments: 0, reactions: 5, engagements: 19, impressions: 954, link_clicks: 1, video_views: 118 }, changes: { engagements: change(1, 19, -94.7) } },
      ],
    },
    ai_analysis: { sprout_performance_analysis: {
      month_over_month_summary: "Video softness was the biggest move: views fell 49.2%, pulling down overall engagement even as click intent stayed comparatively resilient.",
      platform_breakdown: [
        { platform: "LinkedIn", insights: ["Click intent stayed strongest here: LinkedIn generated 464 clicks and 521 engagements, making it the clearest lower-funnel platform.", "Volume slipped and reach followed: 11 posts this month versus 14 prior coincided with a 29.1% drop in impressions."] },
        { platform: "Instagram", insights: ["Efficiency improved with limited output: two posts delivered a 67.7% rise in impressions and a 300% lift in engagements.", "Video is not proven here yet: views fell 73.3%, so keep Instagram focused on carousels before scaling Reels."] },
      ],
    } },
  };

  it("finds nothing stale: the report shows Sprout's figures as stored, clicks included as Sprout counts them", () => {
    expect(staleReportText("social", rd, socialFigures(rd), socialFigures(rd))).toEqual([]);
  });
});

/** A database with one report and its stored posts, recording every write. */
function fakeDb(table: string, row: Record<string, any>, snapshot: unknown = null) {
  const writes: Array<{ table: string; patch: any }> = [];
  const db = {
    from(name: string) {
      let update: any = null;
      const q: any = {
        select: () => q, eq: () => q, lte: () => q, order: () => q, limit: () => q,
        update: (patch: any) => { update = patch; return q; },
        maybeSingle: () => Promise.resolve({ data: name === table ? row : null, error: null }),
        then: (resolve: any) => {
          if (update) { writes.push({ table: name, patch: update }); Object.assign(row, update); return Promise.resolve({ error: null }).then(resolve); }
          if (name === "rivaliq_snapshots") return Promise.resolve({ data: snapshot ? [{ payload: snapshot }] : [], error: null }).then(resolve);
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return q;
    },
  };
  return { db, writes, row };
}

describe("the report_text job", () => {
  const job = (attempts = 1) => ({ id: "j1", client_id: "bader", attempts, max_attempts: 7, payload: { table: "competitive_reports", report_id: "1c4f4805" } });
  const now = () => new Date("2026-10-20T10:00:00Z");
  const row = () => ({ id: "1c4f4805", client_id: "bader", status: "complete", created_at: "2026-10-07T07:15:06Z", date_range_start: "2026-09-01", date_range_end: "2026-09-30", report_data: structuredClone(BADER_REPORT), correction_audit: null, clients: { name: "Bader Law", archived_at: null } });

  it("counts the figures again, rewrites the stale sentences in one call, and keeps the original", async () => {
    const { db, writes, row: stored } = fakeDb("competitive_reports", row(), { socialPosts: BADER_POSTS });
    const complete = vi.fn(async (_system: string, message: string) => {
      const ids = [...message.matchAll(/^(s\d+) \(.*?\): (.*)$/gm)].map((m) => ({ id: m[1], text: m[2] }));
      return JSON.stringify({ sentences: ids.map((s) => ({ id: s.id, text: fix(s.text), figures: citesFromPrompt(message, fix(s.text)) })) });
    });
    const outcome = await runReportText(db, job(), { now, complete });
    expect(outcome).toMatchObject({ status: "done", result: { stale_sentences: 7, fields: 7 } });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(writes.map((w) => Object.keys(w.patch).sort().join())).toEqual(["correction_audit,report_data", "correction_audit,report_data"]);
    expect(stored.report_data.ai_analysis.competitor_breakdowns[1].engagement_level).toBe("Engagement rate per post at 1.28% reflects huge audience scale; engagement volume stays high via frequent incident posts.");
    expect(stored.correction_audit.original.ai_analysis.competitor_breakdowns[0].engagement_level).toMatch(/28\.6%/);
    expect(stored.correction_audit.original.client_company.post_count).toBe(94);
    expect(stored.correction_audit.corrections.map((c: any) => c.what)).toEqual(["client_figures", "text"]);
    // Run again: nothing is stale, no model call.
    const again = await runReportText(db, job(), { now, complete });
    expect(again).toMatchObject({ status: "done", result: { stale_sentences: 0 } });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("queues the report's insights once its text is settled (report insights, 3 Nov 2026)", async () => {
    const { db } = fakeDb("competitive_reports", row(), { socialPosts: BADER_POSTS });
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const complete = vi.fn(async (_system: string, message: string) => {
      const ids = [...message.matchAll(/^(s\d+) \(.*?\): (.*)$/gm)].map((m) => ({ id: m[1], text: m[2] }));
      return JSON.stringify({ sentences: ids.map((s) => ({ id: s.id, text: fix(s.text), figures: citesFromPrompt(message, fix(s.text)) })) });
    });
    expect((await runReportText({ ...db, rpc }, job(), { now, complete })).status).toBe("done");
    expect(rpc).toHaveBeenCalledWith("report_insights_queue", { p_table: "competitive_reports", p_report: "1c4f4805" });
    // Nothing stale the second time: still queued, and a queue that fails never fails the job.
    const failing = vi.fn(async () => { throw new Error("no such function"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await runReportText({ ...db, rpc: failing }, job(), { now, complete })).status).toBe("done");
    expect(failing).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("queues the report's insights when its text job ends either way, and not while it will be tried again", async () => {
    // Its figures are settled in the first step, so a text that could not be corrected still gets insights from them.
    const { db } = fakeDb("competitive_reports", row(), { socialPosts: BADER_POSTS });
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const bad = async () => JSON.stringify({ sentences: [{ id: "s1", text: "Rate at 7.5%." }] });
    expect((await runReportText({ ...db, rpc }, job(2), { now, complete: bad })).status).toBe("queued");
    expect(rpc).not.toHaveBeenCalled();
    expect((await runReportText({ ...db, rpc }, job(7), { now, complete: bad })).status).toBe("failed");
    expect(rpc).toHaveBeenCalledWith("report_insights_queue", { p_table: "competitive_reports", p_report: "1c4f4805" });
    // A job that names no report queues nothing.
    rpc.mockClear();
    expect((await runReportText({ ...db, rpc }, { ...job(1), payload: {} }, { now, complete: bad })).status).toBe("skipped");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("tries again later, quietly, when the answer adds a number the report does not show", async () => {
    const { db, row: stored } = fakeDb("competitive_reports", row(), { socialPosts: BADER_POSTS });
    const outcome = await runReportText(db, job(2), { now, complete: async () => JSON.stringify({ sentences: [{ id: "s1", text: "Rate at 7.5%." }] }) });
    expect(outcome.status).toBe("queued");
    expect(outcome.available_at).toBe("2026-10-20T11:00:00.000Z");
    expect(stored.report_data.ai_analysis.competitor_breakdowns[0].engagement_level).toMatch(/28\.6%/);
    const last = await runReportText(db, job(7), { now, complete: async () => "{}" });
    expect(last.status).toBe("failed");
  });

  // QA 10 Dec 2026 (Kitcaster, Parure, Yangra): a retry asked the model the same question, and it gave the same
  // refused answer each time ("s2 came back with 0.13%"). The retry now says why the last answer was refused.
  it("tells the model on a retry why its last answer was refused", async () => {
    const { db } = fakeDb("competitive_reports", row(), { socialPosts: BADER_POSTS });
    const complete = vi.fn(async (_system: string, _message: string) => "{}");
    const refused = "s1 came back with 7.5%, a number the report does not show.";
    await runReportText(db, { ...job(2), reason: refused }, { now, complete });
    expect(complete.mock.calls[0][1]).toContain(`Your last answer was refused: ${refused}`);
    complete.mockClear();
    await runReportText(db, job(1), { now, complete });
    expect(complete.mock.calls[0][1]).not.toMatch(/last answer was refused/);
  });

  it("skips an archived client's report and an unfinished one", async () => {
    const archived = fakeDb("competitive_reports", { ...row(), clients: { name: "LegaBot", archived_at: "2026-10-12" } });
    expect((await runReportText(archived.db, job(), { now, complete: async () => "" })).status).toBe("skipped");
    const running = fakeDb("competitive_reports", { ...row(), status: "running" });
    expect((await runReportText(running.db, job(), { now, complete: async () => "" })).status).toBe("skipped");
  });
});

describe("a monthly report whose figures were repaired after its text was written (REPORTS-20)", () => {
  const written = () => ({
    sprout_performance: {
      month_comparison: {
        current_month: { reactions: 823 }, previous_month: { reactions: -6 },
        changes: { reactions: { absolute: 829, current: 823, percent: -13817, previous: -6 } },
        summary: ["reactions: ↓ 13817% (+829)"],
      },
    },
    metrics_summary: { reactions_change: -13817 },
    ai_analysis: { sprout_performance_analysis: { summary: "Reactions are listed in the report summary as ↓ 13817% (+829), which indicates a data inconsistency." } },
  });

  it("finds the sentence quoting the old change by reading the figures the text was written from in correction_audit", async () => {
    const before = written();
    const after = floorStoredFigures(before).report_data;
    const row = { id: "r1", client_id: "c1", status: "completed", created_at: "2026-06-03T07:20:15Z", report_data: after, correction_audit: { original: { sprout_performance: before.sprout_performance, metrics_summary: before.metrics_summary } }, clients: { name: "Bench Law", archived_at: null } };
    const check = await reportTextCheck(fakeDb("reports", row).db, "reports", "r1");
    expect(check!.stale.map((s) => s.sentence)).toEqual(["Reactions are listed in the report summary as ↓ 13817% (+829), which indicates a data inconsistency."]);
    // A report never repaired has nothing stale of its own.
    const plain = { ...row, report_data: before, correction_audit: null };
    expect((await reportTextCheck(fakeDb("reports", plain).db, "reports", "r1"))!.stale).toEqual([]);
  });

  it("flags the old count of the change next to the old percent, gives the model the count shown now, and accepts it", async () => {
    const before = written();
    const after = floorStoredFigures(before).report_data;
    const row = { id: "r1", client_id: "c1", status: "completed", created_at: "2026-06-03T07:20:15Z", report_data: after, correction_audit: { original: { sprout_performance: before.sprout_performance, metrics_summary: before.metrics_summary } }, clients: { name: "Bench Law", archived_at: null } };
    const check = (await reportTextCheck(fakeDb("reports", row).db, "reports", "r1"))!;
    const [sentence] = check.stale;
    expect(sentence.numbers.map((n) => n.text)).toEqual(["13817%", "829"]);
    expect(sentence.numbers[1].now.map((f) => f.value)).toEqual([823]);
    const prompt = correctionPrompt({ client: "Bench Law", kind: "social" }, check.stale, check.shown);
    expect(prompt).toMatch(/"829" was All platforms, reactions change in count\. Now: f\d+ All platforms, reactions change in count \+823\./);
    const answer = citing(check.stale, check.shown, new Map([["s1", "Reactions rose by 823 against a previous period with no reactions."]]));
    expect(checkCorrection(check.stale, answer, check.shown)).toBeNull();
    // A count the report does not show is still refused.
    expect(checkCorrection(check.stale, new Map([["s1", "Reactions rose by 900 against a previous period with no reactions."]]), check.shown)).toMatch(/900/);
  });
});

describe("the count of a change a summary line quotes", () => {
  it("reads a signed count in brackets after a percent as a change count, and nothing else as one", () => {
    expect(quotedFigures("reactions: ↓ 13817% (+829)").map((c) => [c.text, c.kind])).toEqual([["13817%", "percent"], ["829", "change"]]);
    expect(quotedFigures("shares: ↑ 100% (-12) and 47 shares (12)").map((c) => [c.text, c.kind])).toEqual([["100%", "percent"], ["12", "change"]]);
  });
});

// QA 10 Dec 2026 (BetterBee, November, and every monthly report written before the fix): the writer was handed a
// followers-basis rate as a bare fraction and wrote it as a percent ("Instagram posts earn 4.8% against Wysa's
// 0.1%", for 47.8 and 0.99 per 1,000 followers). The text check never saw 4.8% as that rate, and took "0.1%" back
// unchanged though it was the number the sentence was flagged for.
describe("a followers-basis rate a monthly report wrote as a percent", () => {
  const competitive = { aggregates: { metric_basis: "followers", companies: [
    { name: "BetterBee", post_count: 9, by_channel: { instagram: { post_count: 9, engagement_rate_avg: 0.0478 } } },
    { name: "Wysa", post_count: 2, by_channel: { linkedin: { post_count: 2, engagement_rate_avg: 0.00099 } } },
  ] } };
  const rd = { sprout_performance: { overall_totals: { impressions: 1086, engagements: 40 } }, ai_analysis: {
    sprout_performance_analysis: { key_insights: ["Engagement rate already beats Wysa by a wide margin: Instagram posts earn 4.8% against Wysa's 0.1%."] },
  } };
  // As the screens show it: the rate per 1,000 followers (this sample is too small for the normalization to keep it).
  const stored = competitiveFigures(competitive, "stored", "competitive|");
  const beside = { stored, shown: stored.filter((f) => f.kind !== "percent" || !f.key.includes("engagement_rate")) };
  const found = () => staleReportText("social", rd, [...socialFigures(rd), ...beside.stored], [...socialFigures(rd), ...beside.shown]);

  it("is found, with the rate per 1,000 followers it stands for", () => {
    const s = found();
    expect(s.map((x) => x.numbers.map((n) => n.text))).toEqual([["4.8%", "0.1%"]]);
    expect(s[0].numbers[0].now.map((f) => f.kind)).toContain("per_thousand");
  });

  it("is refused when the rewrite hands back the number it was flagged for", () => {
    const s = found();
    const same = new Map([["s1", s[0].sentence]]);
    expect(checkCorrection(s, same, [...socialFigures(rd), ...beside.shown])).toMatch(/4\.8%|0\.1%/);
  });

  it("takes the rate back written per 1,000 followers: the 1,000 is its unit, never a figure", () => {
    const s = found();
    const good = citing(s, [...socialFigures(rd), ...beside.shown], new Map([["s1", "Engagement rate already beats Wysa by a wide margin: Instagram posts earn 47.8 per 1,000 followers."]]));
    expect(checkCorrection(s, good, [...socialFigures(rd), ...beside.shown])).toBeNull();
    const made = new Map([["s1", "Instagram posts earn 52 per 1,000 followers."]]);
    expect(checkCorrection(s, made, [...socialFigures(rd), ...beside.shown])).toMatch(/52/);
  });

  it("is reworded under rules that compare rates on one network only and name the monthly figures as organic", () => {
    expect(CORRECTION_SYSTEM).toMatch(/same network/i);
    const prompt = correctionPrompt({ client: "BetterBee", kind: "social" }, found(), [...socialFigures(rd), ...beside.shown]);
    expect(prompt).toMatch(/organic/i);
    expect(prompt).not.toMatch(/RivalIQ/);
    expect(prompt).not.toMatch(/0\.00%/);
  });
});

// QA 10 Dec 2026 (BetterBee, November): after the rewrite a takeaway still read "the 48 per 1,000 engagement
// rate far exceeds Wysa's 1.0 per 1,000": BetterBee's Instagram rate against Wysa's LinkedIn rate. Every number
// was right, so the check never looked at the sentence, and the rule to compare one network at a time was only
// asked of the model. Any report, monthly or competitive, can carry such a sentence.
describe("two companies' rates from different networks set side by side", () => {
  const competitive = { aggregates: { metric_basis: "followers", companies: [
    { name: "BetterBee", is_client: true, post_count: 12, by_channel: { instagram: { post_count: 9, engagement_rate_avg: 0.0478 }, linkedin: { post_count: 3, engagement_rate_avg: 0.003 } } },
    { name: "Wysa", post_count: 2, by_channel: { linkedin: { post_count: 2, engagement_rate_avg: 0.00099 } } },
    { name: "Calm", post_count: 6, by_channel: { instagram: { post_count: 6, engagement_rate_avg: 0.012 } } },
  ] } };
  const across = "The 48 per 1,000 engagement rate far exceeds Wysa's 1.0 per 1,000, so comment-driving formats stay.";
  const sameNetwork = "Instagram posts earn 47.8 per 1,000 followers against Calm's 12 per 1,000 followers.";
  const sameCompany = "BetterBee's Instagram rate of 47.8 per 1,000 followers is far above its LinkedIn rate of 3.0 per 1,000 followers.";
  const rd = { sprout_performance: { overall_totals: { impressions: 1086, engagements: 40 } }, ai_analysis: { competitive_takeaways: [across, sameNetwork, sameCompany] } };
  const stored = competitiveFigures(competitive, "stored", "competitive|");
  const shown = stored.filter((f) => f.kind !== "percent" || !f.key.includes("engagement_rate"));
  const found = () => staleReportText("social", rd, [...socialFigures(rd), ...stored], [...socialFigures(rd), ...shown]);

  it("is found though every number in it is right, and only that sentence", () => {
    const s = found();
    expect(s.map((x) => x.sentence)).toEqual([across]);
    expect(s[0].mixes).toMatch(/Instagram/);
    expect(s[0].mixes).toMatch(/LinkedIn/);
  });

  it("is reworded with the comparison named, to be dropped", () => {
    const prompt = correctionPrompt({ client: "BetterBee", kind: "social" }, found(), [...socialFigures(rd), ...shown]);
    expect(prompt).toMatch(/Wysa on LinkedIn/);
    expect(prompt).toMatch(/drop that comparison/i);
  });

  it("is refused while it still compares the two networks, and taken once it does not", () => {
    const s = found();
    expect(checkCorrection(s, citing(s, [...socialFigures(rd), ...shown], new Map([["s1", across]])), [...socialFigures(rd), ...shown])).toMatch(/different networks/);
    const kept = citing(s, [...socialFigures(rd), ...shown], new Map([["s1", "The 48 per 1,000 engagement rate is BetterBee's Instagram rate, so comment-driving formats stay."]]));
    expect(checkCorrection(s, kept, [...socialFigures(rd), ...shown])).toBeNull();
  });
});

// QA 10 Dec 2026 (Bader Law, November): the rewrite was refused for setting "reyeslaw.com on TikTok against Bader
// Law on LinkedIn", though the sentence quoted only changes ("Impressions rose 8.8% ... link clicks rose 31.1%")
// that happened to equal those two rates. A percent is a rate only where the sentence calls it one.
describe("a percent change that happens to equal two companies' rates", () => {
  const competitive = { aggregates: { companies: [
    { name: "Bader Law", post_count: 11, by_channel: { linkedin: { post_count: 11, engagement_rate_avg: 0.311 } } },
    { name: "reyeslaw.com", post_count: 5, by_channel: { tiktok: { post_count: 5, engagement_rate_avg: 0.088 } } },
  ] } };
  const figures = competitiveFigures(competitive, "stored", "competitive|");

  it("is not a comparison of rates", () => {
    expect(mixedNetworks("Reach keeps growing: Impressions rose 8.8% to 1.11 million, and link clicks rose 31.1%.", figures)).toBeNull();
  });

  it("while the same numbers called rates still are", () => {
    expect(mixedNetworks("Bader Law's 31.1% engagement rate is well above reyeslaw.com's 8.8% rate.", figures)).not.toBeNull();
  });
});

describe("a flagged number the report has no figure for now", () => {
  it("is to be dropped with its clause, as the prompt says next to it", () => {
    const stale = [{ id: "s1", path: ["x"], field: "key insights", sentence: "Rival runs near 0.36% against roughly 0.13% here.",
      numbers: [{ text: "0.13%", kind: "percent" as const, was: [{ key: "k", label: "Kitcaster, LinkedIn, compared engagement rate", kind: "percent" as const, value: 0.13 }], now: [] }] }];
    expect(correctionPrompt({ client: "Kitcaster", kind: "social" }, stale, [])).toMatch(/"0\.13%".*no figure for this now: drop the clause that quotes it/);
  });
});

// QA 10 Dec 2026 (Bader Law, November): "an engagement rate of 2.4 per 1,000 versus 0.8 per 1,000 for TopDog Law"
// compares the two firms' rates across networks, the benchmark every report shows. The check left the
// across-networks figures out and matched 2.4 to reyeslaw.com's TikTok rate (2.39), so it refused a fair sentence.
describe("two companies' rates across networks", () => {
  const competitive = { aggregates: { metric_basis: "followers", companies: [
    { name: "Bader Law", is_client: true, post_count: 40, comparison_metrics: { engagement_rate: { current: 0.002376528 }, engagement_rate_networks: ["facebook", "instagram", "linkedin", "tiktok"],
      by_network: { facebook: { engagement_rate: { current: 0.0111684 } }, instagram: { engagement_rate: { current: 0.0106609 } }, linkedin: { engagement_rate: { current: 0.0010866 } }, tiktok: { engagement_rate: { current: 0.0068840 } } } } },
    { name: "TopDog Law", post_count: 20, comparison_metrics: { engagement_rate: { current: 0.000824651 }, engagement_rate_networks: ["facebook", "instagram"],
      by_network: { facebook: { engagement_rate: { current: 0.0013940 } }, instagram: { engagement_rate: { current: 0.0017255 } } } } },
    { name: "reyeslaw.com", post_count: 10, comparison_metrics: { engagement_rate: { current: 0.000254 }, engagement_rate_networks: ["facebook", "instagram", "tiktok"],
      by_network: { facebook: { engagement_rate: { current: 0.000305 } }, instagram: { engagement_rate: { current: 0.002112 } }, tiktok: { engagement_rate: { current: 0.0023912 } } } } },
  ] } };
  const figures = competitiveFigures(competitive, "stored", "competitive|");

  it("is a fair comparison", () => {
    expect(mixedNetworks("With an engagement rate of 2.4 per 1,000 versus 0.8 per 1,000 for TopDog Law, the plan scales depth rather than volume.", figures)).toBeNull();
  });

  it("and a number is never read as a rate of a company the sentence does not name (the refusal Bader Law got)", () => {
    expect(mixedNetworks("With an engagement rate of 2.4 per 1,000 versus 1.1 per 1,000 for TopDog Law, the plan scales depth rather than volume.", figures)).toBeNull();
  });

  it("while one firm's rate across networks against another's on one network is not", () => {
    const m = mixedNetworks("Bader Law's 2.4 per 1,000 is well above TopDog Law's 1.7 per 1,000 on Instagram.", figures);
    expect(m && describeMixed(m)).toMatch(/^Bader Law on all platforms against TopDog Law on Instagram$/);
  });

  it("and a rate across networks that only one network feeds counts as that network (BetterBee against Wysa)", () => {
    const one = competitiveFigures({ aggregates: { metric_basis: "followers", companies: [
      { name: "BetterBee", is_client: true, comparison_metrics: { engagement_rate: { current: 0.0478 }, engagement_rate_networks: ["instagram"], by_network: { instagram: { engagement_rate: { current: 0.0478 } } } } },
      { name: "Wysa", comparison_metrics: { engagement_rate: { current: 0.00099 }, engagement_rate_networks: ["linkedin"], by_network: { linkedin: { engagement_rate: { current: 0.00099 } } } } },
    ] } }, "stored", "competitive|");
    expect(mixedNetworks("The 48 per 1,000 engagement rate far exceeds Wysa's 1.0 per 1,000.", one)).not.toBeNull();
  });
});

// QA 10 Dec 2026 (Twos, November): the rewrite gave back "Twos averaged about 2.3% against 0.7% for TalkLife"
// unchanged, and it was taken: 2.3 matched another figure the report shows (of another kind), so the
// followers-basis rate written as a percent stayed. A flagged number may not come back as the same kind of figure.
describe("a flagged rate that comes back unchanged", () => {
  const competitive = { aggregates: { metric_basis: "followers", companies: [
    { name: "Twos", is_client: true, post_count: 30, comparison_metrics: { engagement_rate: { current: 0.0228689 }, engagement_rate_networks: ["instagram", "tiktok", "linkedin"],
      by_network: { instagram: { engagement_rate: { current: 0.031 } }, tiktok: { engagement_rate: { current: 0.012 } }, linkedin: { engagement_rate: { current: 0.004 } } } } },
    { name: "TalkLife", post_count: 12, comparison_metrics: { engagement_rate: { current: 0.00698499 }, engagement_rate_networks: ["linkedin"], by_network: { linkedin: { engagement_rate: { current: 0.00698499 } } } } },
  ] } };
  const sentence = "Twos leads peers on engagement rate: compared on likes, comments and shares, Twos averaged about 2.3% against 0.7% for TalkLife.";
  const rd = { sprout_performance: { overall_totals: { impressions: 5000, engagements: 120 } }, ai_analysis: { sprout_performance_analysis: { key_insights: [sentence] } } };
  const stored = competitiveFigures(competitive, "stored", "competitive|");
  const other: Figure = { key: "instagram|posts_per_week", label: "Instagram, posts a week", kind: "cadence", value: 2.3 };
  // As the screens show it: the rate per 1,000 followers, never as a percent.
  const shown = [...stored.filter((f) => f.kind !== "percent" || !f.key.includes("engagement_rate")), other];
  const stale = staleReportText("social", rd, stored, shown);

  it("is refused though another figure the report shows has the same value", () => {
    expect(stale.map((s) => s.sentence)).toEqual([sentence]);
    expect(checkCorrection(stale, new Map([["s1", sentence]]), shown)).toMatch(/2\.3%/);
  });

  it("and taken once written as the report shows it", () => {
    // Twos across its networks against TalkLife on LinkedIn alone does not hold (on LinkedIn TalkLife leads).
    const across = "Twos leads peers on engagement rate: compared on likes, comments and shares, Twos averaged about 23 per 1,000 followers against 7.0 per 1,000 for TalkLife.";
    expect(checkCorrection(stale, citing(stale, shown, new Map([["s1", across]])), shown)).toMatch(/Twos on all platforms against TalkLife on LinkedIn/);
    const fixed = "Compared on likes, comments and shares, TalkLife leads Twos on LinkedIn: 7.0 per 1,000 followers against 4.0 per 1,000.";
    expect(checkCorrection(stale, citing(stale, shown, new Map([["s1", fixed]])), shown)).toBeNull();
  });
});

// QA 10 Dec 2026 (Bader Law, November, and 38 more reports): the rewrites turned falls into rises ("Impressions
// rose 12.9% to 2,868" where Facebook's impressions fell 12.9%). A change figure was kept by its size alone, and
// the model was shown "impressions change 12.9%" with no direction. A change keeps its direction now.
describe("the direction of a change", () => {
  const rd = { sprout_performance: { platform_breakdown: [
    { network: "Facebook", post_count: 36, previous_post_count: 33, current: { impressions: 2868 }, previous: { impressions: 3294 },
      changes: { impressions: { current: 2868, previous: 3294, percent: -12.9, absolute: -426 }, comments: { current: 7, previous: 2, percent: 250, absolute: 5 } } },
    { network: "LinkedIn", post_count: 11, previous_post_count: 10, current: { impressions: 2325, link_clicks: 291 }, previous: { impressions: 2698, link_clicks: 314 },
      changes: { link_clicks: { current: 291, previous: 314, percent: -7.3, absolute: -23 } } },
  ] }, ai_analysis: { sprout_performance_analysis: { platform_breakdown: [{ platform: "Facebook", insights: ["Reach keeps growing: Impressions rose 12.9% to 2,868."] }] } } };
  const figures = socialFigures(rd);

  it("finds a sentence that writes a fall as a rise", () => {
    expect(staleReportText("social", rd, figures, figures).map((s) => s.sentence)).toEqual(["Reach keeps growing: Impressions rose 12.9% to 2,868."]);
  });

  it("leaves one that writes it the right way, in any of its words", () => {
    for (const ok of ["Impressions fell 12.9% to 2,868.", "Impressions were down 12.9% (-426).", "Comments rose 250% (+5).", "Link clicks slipped 7.3%."]) {
      const right = { ...rd, ai_analysis: { summary: ok } };
      expect(staleReportText("social", right, figures, figures)).toEqual([]);
    }
  });

  it("shows the model which way each change went", () => {
    const stale = staleReportText("social", rd, figures, figures);
    expect(correctionPrompt({ client: "Bader Law", kind: "social" }, stale, figures)).toMatch(/impressions change fell 12\.9%/);
    expect(correctionPrompt({ client: "Bader Law", kind: "social" }, stale, figures)).not.toMatch(/7\.30%/);
  });

  it("refuses an answer that still has it the wrong way, and takes the right one", () => {
    const stale = staleReportText("social", rd, figures, figures);
    expect(checkCorrection(stale, new Map([["s1", "Reach held up: Impressions rose 12.9% to 2,868."]]), figures)).toMatch(/12\.9%/);
    expect(checkCorrection(stale, citing(stale, figures, new Map([["s1", "Reach shrank: Impressions fell 12.9% to 2,868."]])), figures)).toBeNull();
  });
});

// QA 10 Dec 2026 (rebuild, Lital "yes ship"): the check guessed which figure a number quotes from its value, so a
// value two figures share ("2.3%" and 2.3 posts a week) or a change of the same size that went the other way was
// taken. The model now names, for each number it writes, the figure it quotes (an id from the list it was given),
// and the answer is checked against that figure: it exists, has that value, is that kind, went that way.
const idOf = (stale: StaleSentence[], shown: Figure[], key: string) => figureIds(stale, shown).find((x) => x.figure.key === key)?.id;
const answer = (texts: Record<string, string>, cites: Record<string, Array<[string, string | undefined]>> = {}): Answer =>
  Object.assign(new Map(Object.entries(texts)), { cites: new Map(Object.entries(cites).map(([id, cs]) => [id, cs.map(([number, figure]) => ({ number, figure: figure ?? "" }))])) });

describe("a corrected number names the figure it quotes", () => {
  const rd = { sprout_performance: { platform_breakdown: [
    { network: "Facebook", post_count: 36, previous_post_count: 33, current: { impressions: 2868 }, previous: { impressions: 3294 },
      changes: { impressions: { current: 2868, previous: 3294, percent: -12.9, absolute: -426 } } },
    { network: "LinkedIn", post_count: 11, previous_post_count: 10, current: { link_clicks: 291 }, previous: { link_clicks: 314 },
      changes: { link_clicks: { current: 291, previous: 314, percent: -7.3, absolute: -23 } } },
  ] }, ai_analysis: { summary: "Reach keeps growing: Impressions rose 12.9% to 2,868." } };
  const figures = socialFigures(rd);
  const stale = staleReportText("social", rd, figures, figures);
  const fell = idOf(stale, figures, "Facebook|impressions_change");
  const count = idOf(stale, figures, "Facebook|impressions_change_count");

  it("lists every figure with an id, and asks for the ids back", () => {
    expect(fell).toMatch(/^f\d+$/);
    const prompt = correctionPrompt({ client: "Bader Law", kind: "social" }, stale, figures);
    expect(prompt).toContain(`- ${fell} Facebook, impressions change: fell 12.9%`);
    expect(prompt).toMatch(new RegExp(`Now: ${fell} Facebook, impressions change fell 12\\.9%`));
    expect(CORRECTION_SYSTEM).toMatch(/"figures":\[\{"number":"12\.9%","figure":"f3"\}\]/);
  });

  it("reads the ids the model names", () => {
    const parsed = parseCorrection(`{"sentences":[{"id":"s1","text":"Impressions fell 12.9%.","figures":[{"number":"12.9%","figure":"${fell}"}]}]}`)!;
    expect(parsed.get("s1")).toBe("Impressions fell 12.9%.");
    expect(parsed.cites?.get("s1")).toEqual([{ number: "12.9%", figure: fell }]);
  });

  it("takes a number that names its figure, with that figure's value and direction", () => {
    expect(checkCorrection(stale, answer({ s1: "Reach shrank: Impressions fell 12.9% to 2,868." }, { s1: [["12.9%", fell]] }), figures)).toBeNull();
  });

  it("refuses a new number that names no figure, or one that is not on the list", () => {
    expect(checkCorrection(stale, answer({ s1: "Reach shrank: Impressions fell 12.9% to 2,868." }), figures)).toMatch(/s1 came back with 12\.9% without the figure it quotes/);
    expect(checkCorrection(stale, answer({ s1: "Reach shrank: Impressions fell 12.9% to 2,868." }, { s1: [["12.9%", "f999"]] }), figures)).toMatch(/f999/);
  });

  it("refuses a number whose figure has another value, kind or direction", () => {
    expect(checkCorrection(stale, answer({ s1: "Reach shrank: Impressions fell 12.9% to 2,868." }, { s1: [["12.9%", count]] }), figures)).toMatch(/12\.9%.*impressions change in count/);
    expect(checkCorrection(stale, answer({ s1: "Reach held: Impressions rose 12.9% to 2,868." }, { s1: [["12.9%", fell]] }), figures)).toMatch(/12\.9% going the wrong way/);
  });
});

describe("a cited rate in the Twos sentence", () => {
  const competitive = { aggregates: { metric_basis: "followers", companies: [
    { name: "Twos", is_client: true, post_count: 30, comparison_metrics: { engagement_rate: { current: 0.0228689 }, engagement_rate_networks: ["instagram", "tiktok", "linkedin"],
      by_network: { instagram: { engagement_rate: { current: 0.031 } }, tiktok: { engagement_rate: { current: 0.012 } }, linkedin: { engagement_rate: { current: 0.004 } } } } },
    { name: "TalkLife", post_count: 12, comparison_metrics: { engagement_rate: { current: 0.00698499 }, engagement_rate_networks: ["linkedin"], by_network: { linkedin: { engagement_rate: { current: 0.00698499 } } } } },
  ] } };
  const sentence = "Twos leads peers on engagement rate: compared on likes, comments and shares, Twos averaged about 2.3% against 0.7% for TalkLife.";
  const rd = { sprout_performance: { overall_totals: { impressions: 5000, engagements: 120 } }, ai_analysis: { sprout_performance_analysis: { key_insights: [sentence] } } };
  const stored = competitiveFigures(competitive, "stored", "competitive|");
  const cadence: Figure = { key: "instagram|posts_per_week", label: "Instagram, posts a week", kind: "cadence", value: 2.3 };
  const shown = [...stored.filter((f) => f.kind !== "percent" || !f.key.includes("engagement_rate")), cadence];
  const stale = staleReportText("social", rd, stored, shown);
  const rate = (company: string, network: string) => figureIds(stale, shown).find((x) => x.figure.company === company && x.figure.network === network && x.figure.kind === "per_thousand")?.id;

  it("refuses 2.3% named as the posts a week of the same value", () => {
    const id = figureIds(stale, shown).find((x) => x.figure.kind === "cadence")!.id;
    expect(checkCorrection(stale, answer({ s1: sentence }, { s1: [["2.3%", id], ["0.7%", rate("TalkLife", "linkedin")]] }), shown)).toMatch(/2\.3%.*posts a week/);
  });

  it("refuses rates named from different networks for two companies, and takes them on one network", () => {
    const across = "Twos leads peers on engagement rate: compared on likes, comments and shares, Twos averaged about 23 per 1,000 followers against 7.0 per 1,000 for TalkLife.";
    expect(checkCorrection(stale, answer({ s1: across }, { s1: [["23", rate("Twos", "all")], ["7.0", rate("TalkLife", "linkedin")]] }), shown)).toMatch(/Twos on all platforms against TalkLife on LinkedIn/);
    const fixed = "Compared on likes, comments and shares, TalkLife leads Twos on LinkedIn: 7.0 per 1,000 followers against 4.0 per 1,000.";
    expect(checkCorrection(stale, answer({ s1: fixed }, { s1: [["7.0", rate("TalkLife", "linkedin")], ["4.0", rate("Twos", "linkedin")]] }), shown)).toBeNull();
  });
});

// QA 10 Dec 2026 (Bader Law, November, live): the report was repaired after its text was written (Facebook
// impressions +8.8% became -12.9%), and today's rewrite wrote "rose 12.9%". That figure is not one of the figures
// the text was first written from, so the sentence was never found. A change written the wrong way round is
// stale whatever the report showed when its text was written.
describe("a change written the wrong way round after a repair", () => {
  const breakdown = (percent: number, absolute: number) => ({ sprout_performance: { platform_breakdown: [
    { network: "Facebook", post_count: 36, previous_post_count: 33, current: { impressions: 3294 + absolute }, previous: { impressions: 3294 },
      changes: { impressions: { current: 3294 + absolute, previous: 3294, percent, absolute } } },
  ] } });
  const sentence = "Reach keeps growing: Impressions rose 12.9% to 2,868.";
  const rd = { ...breakdown(-12.9, -426), ai_analysis: { sprout_performance_analysis: { platform_breakdown: [{ platform: "Facebook", insights: [sentence] }] } } };
  const asWritten = socialFigures(breakdown(8.8, 290));
  const shown = socialFigures(rd);

  it("is found, with the figure as the report shows it now", () => {
    const stale = staleReportText("social", rd, asWritten, shown);
    expect(stale.map((s) => s.sentence)).toEqual([sentence]);
    expect(stale[0].numbers[0].now.map((f) => f.key)).toEqual(["Facebook|impressions_change"]);
  });

  it("and a sentence that has it the right way is left alone", () => {
    const right = { ...rd, ai_analysis: { sprout_performance_analysis: { platform_breakdown: [{ platform: "Facebook", insights: ["Reach shrank: Impressions fell 12.9% to 2,868."] }] } } };
    expect(staleReportText("social", right, asWritten, shown)).toEqual([]);
  });
});

// QA 10 Dec 2026 (Twos, live): the sentence set Twos across its networks against TalkLife on LinkedIn, and every
// retry was refused for the same comparison. The list the model gets is cut at 140 figures and Twos' Sprout
// figures filled it, so Twos' own LinkedIn rate was never listed: the model had nothing to compare on one network.
// A sentence that mixes networks now lists both companies' rates on every network either one has.
describe("the figures a mixed-network sentence is given", () => {
  const competitive = { aggregates: { metric_basis: "followers", companies: [
    { name: "Twos", is_client: true, post_count: 30, comparison_metrics: { engagement_rate: { current: 0.0228689 }, engagement_rate_networks: ["instagram", "tiktok", "linkedin"],
      by_network: { instagram: { engagement_rate: { current: 0.031 } }, tiktok: { engagement_rate: { current: 0.012 } }, linkedin: { engagement_rate: { current: 0.004 } } } } },
    { name: "TalkLife", post_count: 12, comparison_metrics: { engagement_rate: { current: 0.00698499 }, engagement_rate_networks: ["linkedin"], by_network: { linkedin: { engagement_rate: { current: 0.00698499 } } } } },
  ] } };
  const sentence = "Twos leads peers on engagement rate: Twos averaged about 23 per 1,000 followers against 7.0 per 1,000 for TalkLife.";
  const rd = { sprout_performance: { overall_totals: { impressions: 5000, engagements: 120 } }, ai_analysis: { sprout_performance_analysis: { key_insights: [sentence] } } };
  // As the screens show them: per 1,000 followers (the stored figures without their percent reading).
  const rates = competitiveFigures(competitive, "stored", "competitive|").filter((f) => f.kind !== "percent" || !f.key.includes("engagement_rate"));
  const padding: Figure[] = Array.from({ length: 200 }, (_, i) => ({ key: `all|metric${i}`, label: `All platforms, metric ${i}`, kind: "engagement", value: 1000 + i }));
  const shown = [...padding, ...rates];
  const stale = staleReportText("social", rd, shown, shown);

  it("lists Twos' LinkedIn rate, though the period figures fill the list", () => {
    expect(stale[0].mixes).toMatch(/Twos on all platforms against TalkLife on LinkedIn/);
    const listed = figureIds(stale, shown).map((x) => x.figure);
    expect(listed.some((f) => f.company === "Twos" && f.network === "linkedin" && f.kind === "per_thousand")).toBe(true);
    expect(listed.some((f) => f.company === "TalkLife" && f.network === "linkedin" && f.kind === "per_thousand")).toBe(true);
  });
});
