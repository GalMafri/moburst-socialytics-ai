// @vitest-environment node
// A strategy's deck (specs 2026-11-03-strategy-v2-design.md, section 4, and 2026-12-29-slides-claude-context-lookback-
// design.md): what the page shows, people's versions first, on the template's Social Strategy frame.
import { describe, expect, it } from "vitest";
import { deckName, planDeck, strategySource, type DeckInput } from "../../functions/deck-jobs/decks/strategy";
import { fakeDb } from "../support/lifecycleFakeDb";
import { finished, measure, slidesOf, textsOf, titles, wordsOf } from "./deckHarness";

const goal = (platform: string, title = "Grow engagement per post") => ({ title, why: "Carousels beat the usual 2.7x.", platform, metric: "median_engagement", direction: "above", baseline: 42, by: "2027-02-01" });
const figures = (platform: string) => ({ platform, basis: "public" as const, posts: 20, posts_per_week: 1.6, median_engagement: 40, rate: null, rate_kind: null, followers: 1200 });
const PLATFORMS = ["Instagram", "TikTok", "LinkedIn", "Facebook", "YouTube", "X"];

function input(platforms: number, pillars: number, over: Partial<DeckInput> = {}): DeckInput {
  const live = PLATFORMS.slice(0, platforms).map((p, i) => ({ platform: p, state: i === 1 ? "new" : "posting", cadence: { per_week: 2, source: "competitors" as const }, figures: figures(p), competitors: [{ company: "BenchApp", client: false, platform: p, posts: 30, posts_per_week: 2.3, median_engagement: 18, rate_per_view: null, followers: 900 }] }));
  const names = Array.from({ length: pillars }, (_, i) => `Pillar ${i + 1}`);
  const sections: Record<string, unknown> = {
    goals: { items: [goal("Instagram"), goal("Instagram", "Post every week")] },
    audience: { who: "Rec league captains.", wants: ["Less chasing", "Fair splits", "Time back"], where: ["Instagram"] },
    positioning: { statement: "Built for the captain.", points: [{ vs: "BenchApp", point: "Useful over funny." }] },
    avoid: { items: [{ pattern: "Office photos", source: "posts" }, { pattern: "Job ads", source: "trend_profile" }] },
  };
  for (const n of names) sections[`pillar:${n}`] = { purpose: "Make captains laugh.", formats: ["carousel"], planned_share: Math.round(100 / pillars), ideas: [] };
  live.forEach((p, i) => {
    sections[`platform:${p.platform.toLowerCase()}:${i === 1 ? "new" : "posting"}`] = { role: "Our home base.", post: ["Checklists", "Truths", "Reminders"], worked: [], ...(i === 1 ? { first_30: ["w1", "w2", "w3", "w4"] } : {}), checks: { day_30: "Saves", day_90: "Follows" } };
  });
  return { client: "Acme", written_at: "2026-11-03T10:00:00.000Z", sections, edits: [], platforms: live, pillars: names.map((name) => ({ name, share: 25 })), ...over };
}

describe("the slides", () => {
  it("follow the plan: cover, the plan, where we start and against whom, audience, pillars and their mix, each platform, each launch, what we avoid, the close", () => {
    const plan = planDeck(input(3, 3), measure);
    // A section longer than one slide goes on to a second with the same title.
    expect([...new Set(titles(plan))]).toEqual([
      "Strategy | The Plan", "Strategy | Where We Start", "Strategy | Against Competitors", "Strategy | Audience", "Strategy | Positioning", "Strategy | Content Pillars", "Strategy | Content Mix",
      "Platforms | Instagram", "Platforms | TikTok", "Platforms | First 30 Days", "Platforms | LinkedIn", "Strategy | What We Avoid",
    ]);
    expect(plan.slides[0]).toMatchObject({ archetype: "cover-1", text: { title: "Acme | Social Strategy", line: "Our plan for Nov 3, 2026 to Feb 1, 2027" } });
    expect(plan.slides[1]).toMatchObject({ archetype: "section-strategy", text: { line: "Our social strategy for Acme" } });
    expect(plan.slides.at(-1)).toMatchObject({ archetype: "close" });
    expect(slidesOf(plan, "Strategy | The Plan")[0].text.c1_body).toBe("Instagram median engagement per post: 42 today, above it by Feb 1, 2027\n\nWhy: Carousels beat the usual 2.7x.");
    const start = slidesOf(plan, "Strategy | Where We Start")[0];
    expect(start.text).toMatchObject({ intro: "Based on public posts from Aug 5 to Nov 3, 2026", c1_label: "Instagram", c1_body: expect.stringContaining("1.6 posts a week\n40 engagements per post") });
    expect(slidesOf(plan, "Strategy | Audience")[0].text).toMatchObject({ c1_body: "Rec league captains.", c2_label: "What They Want", c2_body: "Less chasing\nFair splits\nTime back", c3_label: "Where We Reach Them", c3_body: "Instagram" });
    expect(slidesOf(plan, "Strategy | Positioning")[0].text).toMatchObject({ c1_body: "Built for the captain.", c2_label: "Against BenchApp", c2_body: "Useful over funny." });
    expect(Object.keys(plan.charts).sort()).toEqual(["mix", "start"]);
    expect(slidesOf(plan, "Platforms | First 30 Days")[0]).toMatchObject({ archetype: "strategy-cards-4", text: { c1_label: "Week 1", c4_body: "w4" } });
    expect(plan.over).toEqual([]);
  });

  // Read on the first live decks, 29 Dec 2026: "1 posts a week", "1 engagements per post", "1 post every 1 weeks", "Week 1: refresh..." under "Week 1".
  it("say one of a thing as one, a pace just under one a week as one, and a week's number once", () => {
    const base = input(2, 2);
    const [first, second] = base.platforms;
    const one = { ...first, cadence: { per_week: 0.75, source: "competitors" as const }, figures: { ...first.figures!, posts_per_week: 1, median_engagement: 1, followers: 1 } };
    const sections = { ...base.sections, "platform:tiktok:new": { ...(base.sections["platform:tiktok:new"] as object), first_30: ["Week 1: refresh the bio.", "week 2 - post a carousel.", "Post in week 3: a reel.", "Review the month."] } };
    const plan = planDeck({ ...base, sections, platforms: [one, { ...second, cadence: { per_week: 0.5, source: "competitors" as const } }] }, measure);
    expect(slidesOf(plan, "Strategy | Where We Start")[0].text.c1_body).toBe("1 post a week\n1 engagement per post\n1 follower");
    expect(wordsOf(plan, "Platforms | Instagram")).toContain("Cadence: 1 post a week");
    expect(wordsOf(plan, "Platforms | TikTok")).toContain("Cadence: 1 post every 2 weeks");
    expect(slidesOf(plan, "Platforms | First 30 Days")[0].text).toMatchObject({ c1_label: "Week 1", c1_body: "Refresh the bio.", c2_body: "Post a carousel.", c3_body: "Post in week 3: a reel.", c4_body: "Review the month." });
  });

  it("fill the template whole for one, three and six platforms and two to six pillars", () => {
    for (const [platforms, pillars] of [[1, 2], [3, 4], [6, 5], [6, 6]]) {
      const plan = planDeck(input(platforms, pillars), measure);
      const slides = finished(plan);
      expect(slides).toHaveLength(plan.slides.length);
      expect(plan.over).toEqual([]);
      const all = slides.flatMap(textsOf).join("\n");
      expect(all).not.toMatch(/\{\{|undefined|null|NaN|\[object|[\u2013\u2014\u2022]/);
      expect(plan.slides.filter((s) => /^Platforms \| (?!First)/.test(s.text.title ?? ""))).toHaveLength(platforms);
    }
  });

  it("show people's versions, a 2 Nov text edit as text in its card", () => {
    const plan = planDeck(input(1, 2, { edits: [
      { section_key: "audience", text: "Captains and their co-captains." },
      { section_key: "avoid", text: "x", value: { items: [{ pattern: "Memes about other apps", source: "team" }] } },
    ] }), measure);
    expect(slidesOf(plan, "Strategy | Audience")[0].text).toMatchObject({ c1_label: "Who We Write For", c1_body: "Captains and their co-captains." });
    expect(slidesOf(plan, "Strategy | Positioning")[0].text).toMatchObject({ c1_label: "Our Position" });
    expect(slidesOf(plan, "Strategy | What We Avoid")[0].text).toMatchObject({ c1_label: "Team", c1_body: "Memes about other apps" });
  });

  it("keep a person's goal wording over the latest targets, for the goal cards and each platform's measure", () => {
    // Stored the way the edit sheet stores it: words and the goal's identity, no numbers.
    const plan = planDeck(input(1, 2, { edits: [
      { section_key: "goals", text: "- My words", value: { items: [{ title: "My words", why: "Mine.", platform: "Instagram", metric: "median_engagement", direction: "above" }] } },
    ] }), measure);
    const goals = slidesOf(plan, "Strategy | The Plan")[0].text;
    expect(goals.c1_label).toBe("My words");
    expect(goals.c1_body).toContain("Instagram median engagement per post: 42 today, above it by Feb 1, 2027");
    expect(goals.c1_body).toContain("Why: Mine.");
    expect(wordsOf(plan, "Platforms | Instagram")).toContain("Measure: Instagram median engagement per post: 42 today");
  });

  it("give a posts-a-week goal its platform's planned pace as the target, on its card and its platform's measure (QA 2 Dec 2026, S1-03)", () => {
    const pace = { title: "Launch TikTok", why: "Captains watch short video.", platform: "TikTok", metric: "posts_per_week", direction: "above", baseline: 0, by: "2027-02-01" };
    const base = input(3, 3);
    const plan = planDeck({ ...base, sections: { ...base.sections, goals: { items: [pace] } } }, measure);
    expect(wordsOf(plan, "Strategy | The Plan")).toContain("TikTok posts a week: 0 today, 2 a week by Feb 1, 2027");
    expect(wordsOf(plan, "Platforms | TikTok")).toContain("Measure: TikTok posts a week: 0 today, 2 a week by Feb 1, 2027");
  });

  // Lital, 1 Dec 2026: the team's not now list wins in the deck as on the page.
  it("leave out a platform the team put on the not now list: no slide, no goal card, no place in where", () => {
    const base = input(3, 2);
    const sections = { ...base.sections, goals: { items: [goal("Instagram"), goal("TikTok", "Launch TikTok")] }, audience: { ...(base.sections.audience as object), where: ["Instagram", "TikTok"] } };
    const plan = planDeck({ ...base, sections, edits: [{ section_key: "not_now", text: "TikTok: We put short video into LinkedIn first." }] }, measure);
    expect(titles(plan)).not.toContain("Platforms | TikTok");
    expect(titles(plan)).not.toContain("Platforms | First 30 Days");
    expect(JSON.stringify(plan.slides)).not.toContain("TikTok");
    expect(wordsOf(plan, "Strategy | Audience")).toContain("Where We Reach Them\nInstagram");
    // Without the team's list, TikTok keeps its slides.
    expect(titles(planDeck({ ...base, sections }, measure))).toContain("Platforms | TikTok");
  });

  it("have no competitor slide when no competitor has figures, and no slide for a section with nothing in it", () => {
    const base = input(1, 0);
    const plan = planDeck({ ...base, platforms: base.platforms.map((p) => ({ ...p, competitors: [] })), sections: { audience: { who: "Captains." } } }, measure);
    expect(titles(plan)).toEqual(["Strategy | Where We Start", "Strategy | Audience", "Platforms | Instagram"]);
    expect(finished(plan)).toHaveLength(6);
  });
});

describe("where the deck comes from", () => {
  it("is the client's stored strategy with people's edits, named for the client and the month; none written means no deck", async () => {
    const i = input(1, 2);
    const db = fakeDb({
      clients: [{ id: "c1", name: "Acme" }],
      content_strategies: [{ client_id: "c1", written_at: i.written_at, sections: i.sections, platforms: i.platforms, pillars: i.pillars }],
      content_strategy_edits: [{ client_id: "c1", section_key: "audience", text: "Captains and their co-captains.", value: null }],
    });
    const made = (await strategySource.plan(db, { client_id: "c1" }, measure))!;
    expect(made.name).toBe("Acme | Social Strategy | Nov 2026");
    expect(wordsOf(made.plan, "Strategy | Audience")).toContain("Captains and their co-captains.");
    expect(await strategySource.plan(db, { client_id: "c2" }, measure)).toBeNull();
    expect(deckName("Acme", "2026-12-31T23:00:00.000Z")).toBe("Acme | Social Strategy | Dec 2026");
  });
});
