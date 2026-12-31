/* eslint-disable @typescript-eslint/no-explicit-any -- stored report JSON is untyped. */
// The performance text written again from a recounted report's figures (31 Dec 2026): what a line may say beside the
// page's figures. The figures are Bader Law's November report after the organic recount; the wrong lines are ones its
// text really had.
import { describe, expect, it } from "vitest";
import {
  answerProblems, describeProblems, fieldsOf, figureSheet, keepSound, performanceFacts, performanceRequest, readAnswer, repairPerformanceRequest, textProblem, withPerformance,
} from "../../../functions/run-scheduled-jobs/reports/performanceText";
import type { Figure } from "../../../functions/_shared/reports/reportText";
import { SOCIAL_MODEL } from "../../../functions/_shared/pipelines/social/analysis";
import { baderReport } from "./fixtures/baderNovemberFigures";

type Any = any;
const rd = baderReport();
const facts = performanceFacts(rd);
const words = "Before you sign: what to do in the first 72 hours.";
const on = (network: string | null) => (text: string, w = words) => textProblem(text, facts, { network, words: w });

describe("a line about one platform", () => {
  const tiktok = on("tiktok"), youtube = on("youtube"), linkedin = on("linkedin"), instagram = on("instagram"), facebook = on("facebook");

  it("takes the platform's figures, its changes and its part of the whole", () => {
    expect(instagram("Shares set the pace: 40 shares came from 11 posts.")).toBeNull();
    expect(instagram("Impressions rose 17.8% to 8,209, while posts fell from 15 to 11.")).toBeNull();
    expect(instagram("Conversation gathers here: it drew 16 of the account's 27 comments.")).toBeNull();
    expect(linkedin("Clicks live here: LinkedIn brought 99% of all link clicks.")).toBeNull();
    expect(youtube("Views rose from 779 to 132,353.")).toBeNull();
  });

  it("refuses the figures from before the recount", () => {
    expect(tiktok("TikTok drives conversation: It produced 58 of the firm's 95 comments and 229 shares.")).toMatch(/"58" for comments/);
    expect(linkedin("Impressions fell 13.8% to 2,325.")).toMatch(/13\.8%/);
  });

  it("refuses the whole account's figure, or another measure's, as the platform's", () => {
    expect(facebook("Facebook earned 51 shares.")).toMatch(/"51" for shares/);
    expect(instagram("Instagram drew 40 comments.")).toMatch(/"40" for comments/);
    expect(facebook("Facebook earned 10 of the account's 51 shares.")).toBeNull();
  });

  it("refuses a rise that was a fall, with a number or without", () => {
    expect(youtube("Views fell steeply as Shorts leaned on cross-posted clips")).toMatch(/goes against the figures: video views rose/);
    expect(linkedin("Link clicks rose 7.3%.")).toMatch(/7\.3%/);
    expect(linkedin("Link clicks fell 7.3%.")).toBeNull();
    expect(linkedin("Comments climbed as reach fell")).toMatch(/comments did not change/);
    expect(instagram("Comments grew while reactions fell")).toBeNull();
  });

  it("refuses a change from almost nothing as a percent", () => {
    expect(youtube("Views rose 16890%.")).toMatch(/two figures instead of the percent/);
  });

  // The first rewrite of this report set a boosted post's engagements over impressions that leave ads out.
  it("refuses an engagement rate of the platform's own, which the page does not show", () => {
    expect(facebook("Impressions fell 12.9% while the engagement rate reached 49.9%.")).toMatch(/49\.9%/);
    expect(figureSheet(input)).not.toMatch(/engagement rate/);
  });

  // The first ten rewrites of 31 Dec: "Reactions fell hardest" at 25% beside comments that halved. The numbers were right, the ranking was not.
  it("refuses a line that ranks one change above the others", () => {
    expect(instagram("Reactions fell hardest: Instagram's reactions dropped 4.1% to 118.")).toMatch(/"hardest" ranks one change/);
    expect(linkedin("Video lost the most ground: video views fell 24.4%.")).toMatch(/ranks one change/);
    expect(youtube("Video views grew fastest.")).toMatch(/ranks one change/);
    expect(on(null)("Link clicks fell 6.7%, the largest drop of the month.")).toMatch(/ranks one change/);
  });

  it("still takes a line that ranks what the platforms or posts earned", () => {
    expect(instagram("Largest reach and the home of comments and shares, on fewer posts")).toBeNull();
    expect(on(null)("LinkedIn drew the most link clicks.")).toBeNull();
  });

  it("takes a top post's own figures and a number the posts say themselves", () => {
    expect(facebook("The boosted ticket Reel earned 1,391 engagements.")).toBeNull();
    expect(facebook("The ticket Reel earned 3,447 video views, while the holiday repost drew 458.")).toBeNull();
    expect(instagram("Preparation sells: the first 72 hours post led the month.")).toBeNull();
    expect(instagram("Preparation sells: the first 72 hours post led the month.", "")).toMatch(/72/);
  });
});

describe("a line about the month", () => {
  const month = on(null);
  it("takes the account's figures, and a named platform's own", () => {
    expect(month("Engagements rose 229% to 2,006, and comments rose from 10 to 27.")).toBeNull();
    expect(month("LinkedIn carries the clicks: it brought 291 of 293 link clicks.")).toBeNull();
    expect(month("Facebook carries the clicks: it brought 291 link clicks.")).toMatch(/291/);
  });

  it("reads the measure and the direction of \"a 6.7% drop in link clicks\"", () => {
    expect(month("Engagements rose 229%, despite a 6.7% drop in link clicks.")).toBeNull();
    expect(month("Engagements rose 229%, helped by a 6.7% rise in link clicks.")).toMatch(/6\.7%/);
    expect(month("Engagements rose 229%, despite a 6.7% drop in comments.")).toMatch(/"6\.7%" for comments/);
  });

  // Refused on the live run of 31 Dec, twice at full price: a platform named in the next sentence took over the account's own fall.
  it("reads a rise or fall as the account's unless its own sentence names one platform", () => {
    expect(month("Link clicks fell 6.7% as fewer people clicked. YouTube was the bright spot, with video views rising from 779 to 132,353.")).toBeNull();
    expect(month("Impressions rose 12%, helped by the giveaway. The soft spot was LinkedIn, where impressions fell to 2,341.")).toBeNull();
    expect(month("Impressions fell this month. LinkedIn was the soft spot.")).toMatch(/goes against the figures: impressions rose/);
    expect(month("The month grew. LinkedIn impressions rose too.")).toMatch(/goes against the figures: impressions fell/);
    expect(month("Engagements rose on every platform except LinkedIn, and video views rose.")).toBeNull();
  });

  it("reads \"engagements per post\" as engagements, not a count of posts", () => {
    const rivals: Figure[] = [{ key: "competitive|TopDog Law|all|engagements|current", label: "Competitive report: TopDog Law, all platforms, engagements", kind: "engagement", value: 28.6 }];
    expect(textProblem("TopDog Law's engagements per post averaged 28.6.", performanceFacts(rd, rivals), { network: null, words: "", rivals, client: "Bader Law" })).toBeNull();
  });

  it("takes a competitor's figure only where the line names the company", () => {
    const rivals: Figure[] = [
      { key: "competitive|TopDog Law|all|posts|current", label: "Competitive report: TopDog Law, all platforms, posts", kind: "posts", value: 63 },
      { key: "competitive|Bader Law|all|engagement_rate|current", label: "Competitive report: Bader Law, all platforms, rate", kind: "per_thousand", value: 2.4, company: "Bader Law", network: "all", client: true },
    ];
    rivals.push({ key: "competitive|TopDog Law|all|engagement_rate|current", label: "Competitive report: TopDog Law, all platforms, rate", kind: "per_thousand", value: 0.82, company: "TopDog Law", network: "all" });
    const f = performanceFacts(rd, rivals);
    const scope = { network: null, words: "", rivals, client: "Bader Law" };
    expect(textProblem("The firm averages 2.4 per 1,000 followers.", f, scope)).toBeNull();
    expect(textProblem("The firm averages 2.4 per 1,000.", f, scope)).toMatch(/per 1,000 followers/);
    // Refused on the live run of 31 Dec: the 0.8 was read as a count of followers, the measure named just before it.
    expect(textProblem("The firm leads: its 2.4 per 1,000 followers compares with 0.8 per 1,000 followers for TopDog Law.", f, scope)).toBeNull();
    expect(textProblem("TopDog Law published 63 posts.", f, scope)).toBeNull();
    expect(textProblem("Morgan & Morgan published 63 posts.", f, scope)).toMatch(/63/);
  });
});

const good = (): Any => ({
  month_over_month_summary: "Engagements rose from 609 to 2,006, led by one boosted giveaway. Link clicks fell 6.7%.",
  key_insights: ["Instagram leads the conversation: it drew 16 of the account's 27 comments.", "LinkedIn is the click driver: it brought 291 of 293 link clicks.", "Facebook hinged on one giveaway: the ticket Reel earned 1,391 engagements."],
  platform_breakdown: rd.ai_analysis.sprout_performance_analysis.platform_breakdown.map((b: Any) => ({ platform: b.platform, headline: `What ${b.platform} did for the firm this month`, insights: ["Steady output kept the page active."] })),
});
const input = { client: "Bader Law", period: "2026-11-01 to 2026-11-30", reportData: rd, rivals: [] };

describe("the request", () => {
  it("gives the figures, the section as it reads now, and asks for the fields the report has", () => {
    const req = performanceRequest(input) as Any;
    const text = req.messages[0].content as string;
    expect(req.model).toBe(SOCIAL_MODEL);
    expect(text).toContain("comments 16 (6 before, up 166.7%)");
    expect(text).toContain("video views 132,353 (779 before, up)");
    expect(text).toContain("58 of the firm's 95 comments");
    expect(text).not.toMatch(/16890\.1%|Sprout/);
    expect(figureSheet(input)).toContain("comments 59.3%");
  });

  it("leaves alone a field the report never had", () => {
    const older = baderReport();
    delete older.ai_analysis.sprout_performance_analysis.platform_breakdown;
    expect(fieldsOf(older).platforms).toEqual([]);
    expect(readAnswer(JSON.stringify({ month_over_month_summary: "A.", key_insights: ["B."] }), older)).toHaveProperty("value");
    expect(readAnswer(JSON.stringify({ month_over_month_summary: "A.", key_insights: ["B."] }), rd)).toHaveProperty("error");
    expect(withPerformance(older, good()).sprout_performance_analysis).not.toHaveProperty("platform_breakdown");
  });

  it("asks again with the lines that were refused and why", () => {
    const again = repairPerformanceRequest(performanceRequest(input), "{}", ['"X": wrong.']) as Any;
    expect(again.messages.map((m: Any) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(again.messages[2].content).toContain('- "X": wrong.');
  });
});

describe("the answer", () => {
  it("a sound answer has no problems", () => {
    expect(describeProblems(good(), answerProblems(good(), input))).toEqual([]);
  });

  it("finds a dash, British spelling, a data tool, a mention of the recount and a line that is too long", () => {
    for (const bad of ["Reach grew \u2014 slowly.", "The firm's behaviour changed.", "Sprout shows a steady month.", "The corrected figures show a steady month.", "a ".repeat(120)]) {
      const v = good();
      v.key_insights[1] = bad;
      expect(answerProblems(v, input).map((p) => p.path)).toEqual([["key_insights", 1]]);
    }
  });

  it("drops a wrong insight when enough is left, and gives up when a headline is wrong or a platform is left empty", () => {
    const v = good();
    v.platform_breakdown[0].insights.push("It earned 9,999 shares.");
    const kept = keepSound(v, answerProblems(v, input));
    expect(kept.platform_breakdown[0].insights).toEqual(["Steady output kept the page active."]);

    const headline = good();
    headline.platform_breakdown[0].headline = "It earned 9,999 shares";
    expect(keepSound(headline, answerProblems(headline, input))).toBeNull();
    const empty = good();
    empty.platform_breakdown[0].insights = ["It earned 9,999 shares."];
    expect(keepSound(empty, answerProblems(empty, input))).toBeNull();
    const few = good();
    few.key_insights[0] = "It earned 9,999 shares.";
    expect(keepSound(few, answerProblems(few, input))).toBeNull();
  });

  it("puts the section in place, keeps the platforms' order and every other field", () => {
    const v = good();
    v.platform_breakdown.reverse();
    const next = withPerformance(rd, v);
    const before = rd.ai_analysis.sprout_performance_analysis;
    expect(next.sprout_performance_analysis.platform_breakdown.map((b: Any) => b.platform)).toEqual(before.platform_breakdown.map((b: Any) => b.platform));
    expect(next.sprout_performance_analysis.pillar_alignment).toEqual(before.pillar_alignment);
    expect(next.sprout_performance_analysis.top_performing_content).toEqual(before.top_performing_content);
    expect(next.competitive_takeaways).toEqual(rd.ai_analysis.competitive_takeaways);
    expect(next.sprout_performance_analysis.key_insights).toEqual(v.key_insights);
  });
});
