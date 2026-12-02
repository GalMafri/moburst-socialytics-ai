// @vitest-environment node
// The strategy as the calendar planner reads it (spec: docs/superpowers/specs/
// 2026-11-02-content-strategy-tab-design.md, "The calendar planner"): goals,
// audience, positioning, pillars, the platforms posting now and what to avoid,
// people's versions where edited, capped, and "" for a client with none.
import { describe, expect, it } from "vitest";
import { STRATEGY_BLOCK_CHARS, strategyBlock, strategyPromptBlock } from "../../../functions/_shared/strategy/prompt";
import { fakeDb } from "../../support/lifecycleFakeDb";

const stored = (over: Record<string, unknown> = {}) => ({
  client_id: "c1",
  written_at: "2026-11-02T10:00:00.000Z",
  sections: {
    goals: "Grow saves on Instagram.", audience: "Rec league captains.", positioning: "Built around the captain's week.",
    "pillar:Beer League Truths": "Carousels of league truths.", "pillar:Captain Life": "Checklists and reminders.",
    "platform:instagram:posting": "The home base: carousels and reels.", "platform:tiktok:new": "Launch with captain POV skits.",
    not_now: "YouTube: long video is costly.", avoid: "Office photos.", measures: "Instagram: median engagement above 42.",
  },
  platforms: [{ platform: "Instagram", key: "instagram", state: "posting" }, { platform: "TikTok", key: "tiktok", state: "new" }, { platform: "YouTube", key: "youtube", state: "not_now" }],
  pillars: [{ name: "Beer League Truths", share: 50 }, { name: "Captain Life", share: 50 }],
  ...over,
});

describe("the strategy block", () => {
  // Lital, 1 Dec 2026: a platform on the team's not now list is never given to the planner as a place it posts.
  it("leaves out a platform posting now that the team put on the not now list", () => {
    const block = strategyBlock(stored(), [{ section_key: "not_now", text: "Instagram: We pause it this quarter." }]);
    expect(block).not.toContain("The home base: carousels and reels.");
    expect(block).not.toContain("Platforms it posts on now");
    expect(strategyBlock(stored(), [])).toContain("- Instagram: The home base: carousels and reels.");
  });

  it("gives goals, audience, positioning, pillars, the platforms posting now and what to avoid", () => {
    const block = strategyBlock(stored(), []);
    for (const part of ["Grow saves on Instagram.", "Rec league captains.", "Built around the captain's week.", "- Beer League Truths: Carousels of league truths.", "- Captain Life: Checklists and reminders.", "- Instagram: The home base: carousels and reels.", "Office photos."]) {
      expect(block).toContain(part);
    }
    // New platforms need a live account before the calendar can plan them; measures and not now are for the team.
    for (const left of ["captain POV skits", "median engagement above 42", "long video is costly"]) expect(block).not.toContain(left);
  });

  it("gives people's versions wherever they edited a section", () => {
    const block = strategyBlock(stored(), [
      { section_key: "audience", text: "Captains and their co-captains." },
      { section_key: "pillar:Captain Life", text: "What a captain's Tuesday looks like." },
      { section_key: "platform:instagram:posting", text: "Reels first." },
      { section_key: "pillar:Old pillar", text: "A pillar that left the strategy." },
    ]);
    expect(block).toContain("Captains and their co-captains.");
    expect(block).not.toContain("Rec league captains.");
    expect(block).toContain("- Captain Life: What a captain's Tuesday looks like.");
    expect(block).toContain("- Instagram: Reels first.");
    expect(block).not.toContain("A pillar that left the strategy.");
  });

  it("holds at most 4,000 characters, cut at a line", () => {
    const long = Array.from({ length: 400 }, (_, i) => `- Goal line ${i} for the next 90 days.`).join("\n");
    const block = strategyBlock(stored({ sections: { ...stored().sections, goals: long } }), []);
    expect(STRATEGY_BLOCK_CHARS).toBe(4000);
    expect(block.length).toBeLessThanOrEqual(4000);
    expect(block.length).toBeGreaterThan(3000);
    expect(block.endsWith("days.")).toBe(true);
  });

  it("reads a version 2 strategy's fields as lines, people's versions by their fields, under the same cap", () => {
    const v2 = stored({
      sections: {
        goals: { items: [{ title: "Grow engagement per post", why: "Carousels beat the usual.", platform: "Instagram", metric: "median_engagement", direction: "above", baseline: 42, by: "2027-02-01" }] },
        audience: { who: "Rec league captains.", wants: ["Less chasing", "Fair splits", "Time back"], where: ["Instagram"] },
        positioning: { statement: "Built around the captain's week.", points: [{ vs: "BenchApp", point: "Useful over funny." }] },
        "pillar:Beer League Truths": { purpose: "Make captains laugh.", formats: ["carousel"], planned_share: 60, ideas: [] },
        "pillar:Captain Life": { purpose: "Save captains time.", formats: ["reel"], planned_share: 40, ideas: [] },
        "platform:instagram:posting": { role: "Our home base.", post: ["Checklists", "Truths", "Reminders"], worked: [], checks: { day_30: "a", day_90: "b" } },
        "platform:tiktok:new": { role: "Reach new captains.", post: ["Skits"], worked: [], first_30: ["w1"], checks: { day_30: "a", day_90: "b" } },
        avoid: { items: [{ pattern: "Office photos", source: "posts" }] },
      },
    });
    const block = strategyBlock(v2, [{ section_key: "avoid", text: "- Memes about other apps", value: { items: [{ pattern: "Memes about other apps", source: "team" }] } }]);
    for (const part of ["- Grow engagement per post (Instagram median engagement per post: 42 today, above it by Feb 1, 2027). Why: Carousels beat the usual.", "Rec league captains.", "- vs BenchApp: Useful over funny.", "- Beer League Truths: Make captains laugh. Formats: carousel Planned share: 60%", "- Instagram: Our home base. What we post: - Checklists", "- Memes about other apps"]) {
      expect(block).toContain(part);
    }
    expect(block).not.toContain("Office photos");
    expect(block).not.toContain("Reach new captains.");
    expect(block.length).toBeLessThanOrEqual(STRATEGY_BLOCK_CHARS);
  });

  it("gives a posts-a-week goal its platform's planned pace as the target, as the page and the deck do (QA 2 Dec 2026, S1-03)", () => {
    const goal = { title: "Show up on LinkedIn", why: "Buyers look there.", platform: "LinkedIn", metric: "posts_per_week", direction: "above", baseline: 0, by: "2027-02-01" };
    const block = strategyBlock(stored({ shape: 2, sections: { goals: { items: [goal] } }, platforms: [{ platform: "LinkedIn", state: "new", cadence: { per_week: 3, source: "competitors" } }] }), []);
    expect(block).toContain("- Show up on LinkedIn (LinkedIn posts a week: 0 today, 3 a week by Feb 1, 2027). Why: Buyers look there.");
  });

  it("gives a person's edited goals their targets from the latest write", () => {
    const goal = (platform: string, metric: string, baseline: number) => ({ title: `Latest ${platform}`, why: "Because.", platform, metric, direction: "above", baseline, by: "2027-02-01" });
    const block = strategyBlock(stored({ shape: 2, sections: { goals: { items: [goal("Instagram", "median_engagement", 42), goal("LinkedIn", "followers", 900)] } } }), [
      { section_key: "goals", text: "- Mine", value: { items: [{ title: "Grow LinkedIn my way", why: "Mine.", platform: "LinkedIn", metric: "followers", direction: "above" }] } },
    ]);
    expect(block).toContain("- Grow LinkedIn my way (LinkedIn followers: 900 today, above it by Feb 1, 2027). Why: Mine.");
    expect(block).toContain("- Latest Instagram (Instagram median engagement per post: 42 today, above it by Feb 1, 2027)");
  });

  it("is empty for a client with no strategy, and reads people's versions with the stored one", async () => {
    expect(await strategyPromptBlock(fakeDb({}), "c1")).toBe("");
    // A row that holds only a write under way is no strategy yet.
    expect(await strategyPromptBlock(fakeDb({ content_strategies: [{ client_id: "c1", sections: {}, platforms: [], pillars: [], written_at: null, pending: { phase: "check" } }] }), "c1")).toBe("");
    const db = fakeDb({ content_strategies: [stored()], content_strategy_edits: [{ client_id: "c1", section_key: "goals", text: "Win playoffs season." }, { client_id: "c2", section_key: "avoid", text: "Another client's." }] });
    const block = await strategyPromptBlock(db, "c1");
    expect(block).toContain("Win playoffs season.");
    expect(block).not.toContain("Another client's.");
  });

  it("says why when the strategy cannot be read", async () => {
    const db = fakeDb({});
    db.from = () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "boom" } }) }) }) });
    await expect(strategyPromptBlock(db, "c1")).rejects.toThrow("Could not read the content strategy: boom");
  });
});
