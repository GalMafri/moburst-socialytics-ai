// @vitest-environment node
// The report decks: Moburst's September 2026 report as the app stored it, and a competitive report, each as its page
// shows it (confirmed insights in place of the analysis' own, the team's choices on suggestions), a section with
// nothing to say left out, and every slide filled.
import { describe, expect, it } from "vitest";
import { MOBURST } from "../../fixtures/pipelines/social";
import { reportSource } from "../../functions/deck-jobs/decks/report";
import { moved, planSocialDeck, type SocialDeckInput } from "../../functions/deck-jobs/decks/social";
import { planCompetitiveDeck, shownGaps, timingWords, type CompetitiveDeckInput } from "../../functions/deck-jobs/decks/competitive";
import { counted, monthOf, periodWords, points, quoted, repeats } from "../../functions/deck-jobs/decks/words";
import { fakeDb } from "../support/lifecycleFakeDb";
import { finished, measure, slidesOf, textsOf, titles, wordsOf } from "./deckHarness";

// deno-lint-ignore no-explicit-any
type Any = any;
const STORED = MOBURST.stored_report;
const JUNK = /\{\{|undefined|\bnull\b|\bNaN\b|\[object|[Ss]prout [Ss]ocial/;

const social = (over: Partial<SocialDeckInput> = {}): SocialDeckInput => ({ client: "Moburst", start: STORED.date_range_start, end: STORED.date_range_end, report: STORED.report_data, insights: null, ...over });
const cited = (text: string) => ({ text, facts: [] });

describe("a monthly report's deck", () => {
  it("says what the report's page says, in its order, and fills every slide", () => {
    const plan = planSocialDeck(social(), measure);
    expect(plan.slides[0].text).toEqual({ title: "Moburst | Monthly Report", line: "Sep 1 to 30, 2026" });
    expect(plan.slides[1].archetype).toBe("section-organic");
    expect([...new Set(titles(plan))]).toEqual(["At a Glance", "What Happened", "This Period and the Last", "Platforms", "Platform by Platform", "Top Posts", "Content Pillars", "Against Competitors", "Next Steps"]);
    const glance = slidesOf(plan, "At a Glance")[0].text;
    expect(glance).toMatchObject({ c1_label: "Impressions", c1_value: "7,350", c1_note: "Down 22% from 9,424" });
    // An insight written with its own title has it on the card.
    expect(slidesOf(plan, "What Happened").flatMap((s) => Object.values(s.text))).toContain("Cadence trails the category");
    expect(wordsOf(plan, "Next Steps")).toContain("LinkedIn carousel twice weekly");
    const top = slidesOf(plan, "Top Posts")[0];
    expect(top.links?.c1_label).toMatch(/^https:\/\/linkedin\.com|^https:\/\//);
    expect(top.text.c1_body).toContain("463 impressions\n210 engagements");
    expect(plan.over).toEqual([]);
    expect(finished(plan).flatMap(textsOf).join("\n")).not.toMatch(JUNK);
  });

  it("has the report's confirmed insights in place of the analysis' own", () => {
    const insights = { report_id: "r", facts: [], confirmed_at: "2026-10-17T00:00:00Z", fields: { kind: "social", summary: cited("Reach fell with fewer posts."), insights: [cited("LinkedIn brought most of the clicks.")], recommendations: [cited("Post on Facebook every week.")] } } as Any;
    const plan = planSocialDeck(social({ insights }), measure);
    expect(slidesOf(plan, "What Happened")[0].text).toMatchObject({ c1_label: "Summary", c1_body: "Reach fell with fewer posts.", c2_label: "1", c2_body: "LinkedIn brought most of the clicks." });
    expect(slidesOf(plan, "Next Steps").flatMap((s) => Object.values(s.text)).filter((t) => t === "Post on Facebook every week.")).toHaveLength(1);
    expect(wordsOf(plan, "Next Steps")).not.toContain("carousel twice weekly");
  });

  it("has no summary that only says its points again", () => {
    const fields = (summary: string) => ({ report_id: "r", facts: [], confirmed_at: "2026-10-17T00:00:00Z", fields: { kind: "social", summary: cited(summary), insights: [cited("Impressions fell 66.7% to 37."), cited("LinkedIn posts fell to 1.")], recommendations: [] } }) as Any;
    const labels = (summary: string) => { const t = slidesOf(planSocialDeck(social({ insights: fields(summary) }), measure), "What Happened")[0].text; return [t.c1_label, t.c2_label]; };
    expect(labels("Impressions fell 66.7% to 37. LinkedIn posts fell to 1.")).toEqual(["1", "2"]);
    expect(labels("Impressions fell 66.7% to 37. It was a quiet month.")).toEqual(["Summary", "1"]);
  });

  it("shows the period's industry trends once, with their opportunities, and none when there were none", () => {
    const plan = planSocialDeck(social({ themes: [{ title: "AI planning in public", happening: "Teams share how they plan.", angle: "Show our own planning.", platforms: ["tiktok"] }] }), measure);
    expect(slidesOf(plan, "Industry Trends")[0].text).toMatchObject({ c1_label: "AI planning in public" });
    expect(wordsOf(plan, "Trend Opportunities")).toContain("Show our own planning.");
    expect(titles(planSocialDeck(social(), measure))).not.toContain("Industry Trends");
    expect(finished(plan)).toHaveLength(plan.slides.length);
  });

  it("has an older report's platforms, which carry their current figures alone", () => {
    const { platform_breakdown: _none, ...sprout } = STORED.report_data.sprout_performance as Any;
    const report = { ...STORED.report_data, sprout_performance: { ...sprout, platform_metrics: { linkedin: { impressions: 900, engagements: 40, reactions: 30, post_count: 3 }, instagram: { impressions: 2100, engagements: 55, post_count: 1 } } } };
    const plan = planSocialDeck(social({ report }), measure);
    expect(titles(plan)).toContain("Platforms");
    expect(slidesOf(plan, "Platform by Platform")[0].text).toMatchObject({ c1_label: "Instagram", c1_body: "1 post\nImpressions: 2,100", c2_label: "LinkedIn", c2_body: "3 posts\nImpressions: 900\nReactions: 30" });
  });

  it("is still a deck for a report with no figures", () => {
    const plan = planSocialDeck(social({ start: null, end: null, report: { ai_analysis: { sprout_performance_analysis: { key_insights: ["The accounts were connected this month."] } } } }), measure);
    expect(titles(plan)).toEqual(["What Happened"]);
    expect(plan.slides[0].text.line).toBe("Monthly social report");
    expect(finished(plan)).toHaveLength(4);
    expect(planSocialDeck(social({ report: null }), measure).slides).toHaveLength(3);
  });

  it("says a change from almost nothing as the two figures, never as a percent", () => {
    expect([moved(12, 4), moved(0, 2), moved(120, 100), moved(5, 5), moved(5, null)]).toEqual(["Up from 4", "Down from 2", "Up 20% from 100", "Same as the previous period", ""]);
  });
});

const company = (name: string, is_client: boolean, posts: number, rate: number): Any => ({ name, is_client, post_count: posts, cadence_per_week: posts / 4, engagement_rate_avg: rate, by_channel: {}, top_posts: [], comparison_metrics: { basis: "followers", audience: { current: posts * 100, previous: posts * 90 }, by_network: {} } });
const COMPETITIVE: Any = {
  period: { start: "2026-11-01", end: "2026-11-30", days: 30 },
  aggregates: { metric_basis: "followers", companies: [company("Acme", true, 12, 0.004), company("BenchApp", false, 30, 0.002), company("TeamSnap", false, 20, 0.006)] },
  ai_analysis: {
    executive_summary: "Publishing: Acme posted 12 times against 30 for BenchApp.\n\nEngagement: TeamSnap leads the field.",
    gaps_for_client: [
      { gap: "No short video", platform: "tiktok", why_it_matters: "The field leads with it.", suggested_play: "Test one clip a week." },
      { gap: "Few carousels", platform: "instagram", why_it_matters: "They are saved most.", suggested_play: "Turn a guide into one." },
    ],
    winner_teardown: [{ pattern: "Checklists people save", evidence: "Three of its top posts.", competitor: "TeamSnap", example_post_urls: ["https://x.example/p/9"] }],
    competitor_breakdowns: [{ name: "TeamSnap", is_client: false, copy_style: "Short and direct.", content_type_mix: "Mostly carousels.", posting_frequency: "Five a week." }],
    recommended_schedule: { by_weekday: { Tue: 2, Thu: 1, Sun: 0 }, by_hour: { "9": 1, "13": 2 }, rationale: "The field is quiet at midday." },
    posting_time_insights: { summary: "Most brands post before noon." },
  },
};
const competitive = (over: Partial<CompetitiveDeckInput> = {}): CompetitiveDeckInput => ({ client: "Acme", start: "2026-11-01", end: "2026-11-30", report: COMPETITIVE, insights: null, feedback: [], ...over });

describe("a competitive report's deck", () => {
  it("compares the client with the field and fills every slide", () => {
    const plan = planCompetitiveDeck(competitive(), measure);
    expect(plan.slides[0].text).toEqual({ title: "Acme", line: "Competitive Analysis · Nov 1 to 30, 2026" });
    expect(plan.slides[1].text.line).toBe("Acme and the 2 brands we follow");
    expect(titles(plan)).toEqual(expect.arrayContaining(["How We Compare", "Audience and Output", "Gaps to Fill", "What Works for Others", "Brand by Brand", "When to Post"]));
    expect(slidesOf(plan, "Gaps to Fill")[0].text).toMatchObject({ c1_label: "TikTok", c1_body: "No short video\n\nThe field leads with it.\n\nTry: Test one clip a week." });
    expect(slidesOf(plan, "What Works for Others")[0].links).toEqual({ c1_label: "https://x.example/p/9" });
    expect(slidesOf(plan, "When to Post")[0].text).toMatchObject({ c1_body: "Tuesday: 2 posts\nThursday: 1 post", c2_label: "Hours, UTC", c2_body: "9 AM: 1 post\n1 PM: 2 posts" });
    const eastern = planCompetitiveDeck(competitive({ report: { ...COMPETITIVE, aggregates: { ...COMPETITIVE.aggregates, time_zone: "America/New_York" } } }), measure);
    expect(slidesOf(eastern, "When to Post")[0].text.c2_label).toBe("Hours, Eastern Time");
    expect(plan.over).toEqual([]);
    expect(finished(plan).flatMap(textsOf).join("\n")).not.toMatch(JUNK);
  });

  it("ranks no engagement rate for a brand that posted nothing", () => {
    const quiet = { ...COMPETITIVE, aggregates: { ...COMPETITIVE.aggregates, companies: [...COMPETITIVE.aggregates.companies, company("Quiet Club", false, 0, 0)] } };
    const chart = JSON.stringify(planCompetitiveDeck(competitive({ report: quiet }), measure).charts.field);
    // Its posts a week (0) are a figure; its rate is not.
    expect(chart.split("Quiet Club").length - 1).toBe(1);
  });

  it("says when the followers leave LinkedIn out, as the page does", () => {
    // A stored report keeps each brand's raw totals, and every reader rebuilds its figures from them (reportMetrics.ts competitiveCompanyMetrics).
    const stored = COMPETITIVE.aggregates.companies.map((c: Any) => ({ ...c, rivaliq_metrics: c.comparison_metrics }));
    const chart = (companies: Any[]) => planCompetitiveDeck(competitive({ report: { ...COMPETITIVE, aggregates: { ...COMPETITIVE.aggregates, companies } } }), measure).charts.audience.svg;
    expect(chart(stored)).toContain(">Followers<");
    const own = { ...stored[0], rivaliq_metrics: { ...stored[0].rivaliq_metrics, audience: { current: null, previous: null }, by_network: { linkedin: { followers: { current: 1522, previous: null } } } } };
    expect(chart([own, ...stored.slice(1)])).toContain(">Followers, LinkedIn not counted<");
  });

  it("points at no schedule when the report holds it back", () => {
    const summary = "Rival posts cluster on weekday mornings; with one client post, timing is untested, so the schedule below is a frequency test.";
    const plan = planCompetitiveDeck(competitive({ report: { ...COMPETITIVE, ai_analysis: { ...COMPETITIVE.ai_analysis, recommended_schedule: null, posting_time_insights: { summary } } } }), measure);
    expect(slidesOf(plan, "When to Post")[0].text).toMatchObject({ intro: "When the field posts", c1_label: "What We Saw", c1_body: "Rival posts cluster on weekday mornings; with one client post, timing is untested." });
    expect(timingWords("Most post at noon. The schedule below tests mornings.")).toBe("Most post at noon.");
    expect(timingWords("Most post before noon.")).toBe("Most post before noon.");
  });

  it("follows the team: a suggestion they turned down is out, one they marked comes first, their wording stands", () => {
    const feedback = [{ insight_key: "no-short-video", verdict: "down" }, { insight_key: "few-carousels", verdict: "up", edited: { suggested_play: "Turn our captain's guide into one." } }] as Any;
    const words = wordsOf(planCompetitiveDeck(competitive({ feedback }), measure), "Gaps to Fill");
    expect(words).toContain("Try: Turn our captain's guide into one.");
    expect(words).not.toContain("No short video");
    const up = [{ insight_key: "few-carousels", verdict: "up" }] as Any;
    expect(shownGaps(COMPETITIVE.ai_analysis.gaps_for_client, up).map((g) => g.gap)).toEqual(["Few carousels", "No short video"]);
  });

  it("is still a deck for a report with nothing but its period", () => {
    const plan = planCompetitiveDeck(competitive({ report: { period: COMPETITIVE.period } }), measure);
    expect(plan.slides[1].text.line).toBe("Acme and the field");
    expect(finished(plan)).toHaveLength(plan.slides.length);
  });
});

describe("the report a deck is about", () => {
  const theme = (id: string, week_id: string, title: string, over: Any = {}) => ({ id, week_id, client_id: "c1", position: 0, title, happening: "Teams share how they plan.", why_it_matters: "", angle: "Show our own planning.", platforms: ["tiktok"], post_ids: [], dismissed_at: null, ...over });
  // No database function has a handler here: a deck is made with no signed-in person, whom trend_themes_in_range refuses (found live, 29 Dec 2026).
  const db = () => fakeDb({
    trend_weeks: [
      { id: "before", client_id: "c1", week_start: "2026-08-31", status: "done" },
      { id: "inside", client_id: "c1", week_start: "2026-09-07", status: "done" },
      { id: "theirs", client_id: "c2", week_start: "2026-09-07", status: "done" },
    ],
    trend_themes: [
      theme("t1", "before", "The month before"), theme("t2", "inside", "AI planning in public"),
      theme("t3", "inside", "One the team dismissed", { dismissed_at: "2026-09-10T00:00:00Z" }), theme("t4", "theirs", "Another client's", { client_id: "c2" }),
    ],
    trend_posts: [],
    clients: [{ id: "c1", name: "Acme" }],
    reports: [{ id: "r1", client_id: "c1", status: "completed", report_data: STORED.report_data, date_range_start: "2026-09-01", date_range_end: "2026-09-30" }, { id: "r2", client_id: "c1", status: "running", report_data: {} }],
    competitive_reports: [{ id: "k1", client_id: "c1", status: "complete", report_data: COMPETITIVE, date_range_start: "2026-11-01", date_range_end: "2026-11-30" }],
    competitive_insight_feedback: [{ client_id: "c1", insight_key: "no-short-video", verdict: "down", edited: null }],
    report_insights: [],
  });
  it("shows the stored themes of the weeks that begin in its period, as its page does", async () => {
    const { plan } = (await reportSource.plan(db(), { client_id: "c1", report_id: "r1", competitive_report_id: null }, measure))!;
    expect(slidesOf(plan, "Industry Trends").flatMap((s) => Object.values(s.text))).toContain("AI planning in public");
    expect(wordsOf(plan, "Trend Opportunities")).toContain("Show our own planning.");
    for (const other of ["The month before", "One the team dismissed", "Another client's"]) expect(wordsOf(plan, "Industry Trends")).not.toContain(other);
  });
  it("is read by its kind, named for the client, the kind and the month", async () => {
    expect((await reportSource.plan(db(), { client_id: "c1", report_id: "r1", competitive_report_id: null }, measure))!.name).toBe("Acme | Monthly Report | Sep 2026");
    const made = (await reportSource.plan(db(), { client_id: "c1", report_id: null, competitive_report_id: "k1" }, measure))!;
    expect(made.name).toBe("Acme | Competitive Analysis | Nov 2026");
    expect(wordsOf(made.plan, "Gaps to Fill")).not.toContain("No short video");
  });
  it("makes no deck of an unfinished report, a missing one or another client's", async () => {
    expect(await reportSource.plan(db(), { client_id: "c1", report_id: "r2" }, measure)).toBeNull();
    expect(await reportSource.plan(db(), { client_id: "c1", report_id: "r9" }, measure)).toBeNull();
    expect(await reportSource.plan(db(), { client_id: "c2", report_id: "r1" }, measure)).toBeNull();
  });
});

describe("the words", () => {
  it("say a period once, whatever months it spans", () => {
    expect(periodWords("2026-11-01", "2026-11-30")).toBe("Nov 1 to 30, 2026");
    expect(periodWords("2026-11-16", "2026-12-15T00:00:00Z")).toBe("Nov 16 to Dec 15, 2026");
    expect(periodWords("2026-12-16", "2027-01-15")).toBe("Dec 16, 2026 to Jan 15, 2027");
    expect([periodWords(null, "2026-11-30"), periodWords(null, null), monthOf("2026-11-30"), monthOf(null)]).toEqual(["Nov 30, 2026", "", "Nov 2026", ""]);
  });
  it("title a point by its own opening, else number it", () => {
    expect(points(["Cadence trails: we post less.", "Reach fell. LinkedIn: down.", " "])).toEqual([{ label: "Cadence trails", body: "We post less." }, { label: "2", body: "Reach fell. LinkedIn: down." }]);
  });
  it("count one of a thing as one", () => {
    expect([counted(1, "impression"), counted(0, "impression"), counted(2, "post"), counted(1.5, "post"), counted(12_400, "impression", "12.4K")]).toEqual(["1 impression", "0 impressions", "2 posts", "1.5 posts", "12.4K impressions"]);
  });
  it("know a text that says nothing its points do not", () => {
    expect(repeats("Reach fell. Clicks rose!", ["Clicks rose", "Reach fell."])).toBe(true);
    expect(repeats("Reach fell. Why: fewer posts.", ["Reach fell."])).toBe(false);
    expect([repeats("", ["Reach fell."]), repeats("Reach fell.", [])]).toEqual([false, false]);
  });
  it("quote the opening of a post, cut between words", () => {
    expect(quoted("A  short\npost")).toBe('"A short post"');
    const long = quoted("word ".repeat(80));
    expect(long).toMatch(/^"(word )+word\.\.\."$/);
    expect(quoted(null)).toBe("");
  });
});
