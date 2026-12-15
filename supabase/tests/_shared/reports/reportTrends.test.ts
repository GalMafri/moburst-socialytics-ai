// @vitest-environment node
// Which trends a monthly report shows and what it recommends, read one way by
// the report page and by the pipeline's write step (stored total_recommendations).
import { describe, expect, it } from "vitest";
import { industryTrendsAnalysis, recommendationCount, reportTrends } from "../../../functions/_shared/reports/reportTrends";

describe("reportTrends", () => {
  it("lists the stored themes' angles once each, under their titles", () => {
    const themes = [{ title: "A", angle: "x" }, { title: "B", angle: "y" }, { title: "C", angle: "x" }];
    expect(reportTrends({}, themes)).toEqual({
      source: "industry",
      items: [{ text: "x", theme: "A" }, { text: "y", theme: "B" }],
      themes: 3,
      held: false,
    });
  });

  it("uses the analysis' opportunities over the themes' angles", () => {
    const ai = { industry_trends_analysis: { overview: "o", opportunities_for_client: ["p", "q"] } };
    const out = reportTrends(ai, [{ title: "A", angle: "x" }]);
    expect(out.source).toBe("industry");
    expect(out.items).toEqual([{ text: "p" }, { text: "q" }]);
  });

  it("falls back to the report's own TikTok and Instagram opportunities when no theme or analysis exists", () => {
    const ai = { tiktok_trends_analysis: { opportunities_for_client: ["a"] }, instagram_trends_analysis: { opportunities_for_client: ["b"] } };
    expect(reportTrends(ai, null)).toEqual({ source: "own", items: [{ text: "a" }, { text: "b" }], themes: 0, held: false });
  });

  it("holds every figure while the themes are being read", () => {
    expect(reportTrends({}, [{ title: "A", angle: "x" }], { pending: true })).toEqual({ source: "pending", items: [], themes: 0, held: true });
  });

  it("reads an analysis with nothing in it as none", () => {
    expect(industryTrendsAnalysis({ industry_trends_analysis: { overview: " " } })).toBeNull();
  });
});

describe("recommendationCount", () => {
  const ai = {
    competitive_takeaways: ["t1", "t2"],
    sprout_performance_analysis: { pillar_alignment: { recommendations: ["r1", "r2", "r3"] } },
  };

  it("adds the takeaways, the pillar recommendations and the trend recommendations", () => {
    const themes = [{ title: "A", angle: "x" }, { title: "B", angle: "y" }];
    expect(recommendationCount(ai, null, reportTrends(ai, themes))).toBe(7);
  });

  it("is 0 for a report that recommends nothing", () => {
    expect(recommendationCount({}, null, reportTrends({}, null))).toBe(0);
    expect(recommendationCount(null, null, reportTrends(null, null))).toBe(0);
  });
});
