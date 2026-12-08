// G8-03: a posts-a-week goal "above" today's figure can state a target at or below today's.
// goalPace keeps the planned pace when it is above the baseline (1.4 > 1.2), goalTargetPosts then
// rounds it to a whole post (1), so the line reads "1.2 today, 1 a week".
import { describe, expect, it } from "vitest";
import { sectionLines } from "../../../functions/_shared/strategy/sections";

describe("G8-03 posts-a-week goal target", () => {
  it("never states a target that is not above today's figure", () => {
    const goal = { title: "Post more on LinkedIn", metric: "posts_per_week", direction: "above", baseline: 1.2, by: "2027-02-23", platform: "LinkedIn" };
    const out = sectionLines("goals", { items: [goal] }, { platforms: [{ platform: "LinkedIn", state: "posting", cadence: { per_week: 1.4, source: "own" } }] });
    expect(out).not.toMatch(/1\.2 today, 1 a week/);
    expect(out).toContain("1.2 today, above it by");
  });
});
