// G8-06: the Strategy page, the deck and the planner state a posts-a-week goal's planned pace
// ("3 a week by ..."; sections.ts goalPace). The Claude connector's strategy read (mcp/reads.ts
// strategySections) shows section_texts as written, and re-renders with sectionLines(key, trimmed) with
// no platforms, so it still says "above it by ..." (the "Raise it above 0" wording the change removed).
import { describe, expect, it } from "vitest";
import { strategySections } from "../../functions/mcp/reads";
import { goalPace, sectionLines } from "../../functions/_shared/strategy/sections";

describe("G8-06 connector strategy goals", () => {
  it("states the same planned pace as the page", () => {
    const goal = { title: "Be present on LinkedIn", metric: "posts_per_week", direction: "above", baseline: 0, by: "2027-02-23", platform: "LinkedIn" };
    const platforms = [{ platform: "LinkedIn", key: "linkedin", state: "new", cadence: { per_week: 2.6, source: "all_tracked" }, reason: null }];
    expect(goalPace(goal as never, platforms)).toBe(2.6);
    const page = sectionLines("goals", { items: [goal] }, { platforms });
    const rows = { row: { written_at: "2026-12-01T00:00:00Z", sections: { goals: { items: [goal] } }, section_texts: { goals: sectionLines("goals", { items: [goal] }) }, platforms, pillars: [] }, edits: [] } as never;
    const goals = strategySections(rows).find((s) => s.key === "goals")!;
    expect(goals.text).toBe(page);
  });
});
