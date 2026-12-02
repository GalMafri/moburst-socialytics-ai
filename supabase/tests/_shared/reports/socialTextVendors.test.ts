// QA 2 Dec 2026, R1-06: a monthly report's own text (summary, insights, recommendations, competitive takeaways)
// reaches every reader with no data vendor named, as shownCompetitive does for the competitive report: staff
// export the PDF the client receives.
import { expect, it } from "vitest";
import { shownSocial } from "../../../functions/_shared/reports/shownFields";

const VENDOR = /\b(?:Sprout|RivalIQ|Rival IQ)\b/;

it("a monthly report's own text reaches a client reader with no data vendor named", () => {
  const ai = {
    sprout_performance_analysis: {
      month_over_month_summary: "Sprout data shows impressions rose 40%. Reactions held.",
      key_insights: ["Reels lead: Sprout shows Reels took 60% of engagements."],
      pillar_alignment: { recommendations: ["Post two Reels a week and track saves in Sprout."] },
    },
    competitive_takeaways: ["RivalIQ shows Reyes Law posts 4.7 a week against your 2.8."],
  };
  const shown = shownSocial(ai, null, { staff: false });
  const texts = [shown.summary?.text ?? "", ...shown.insights.map((i) => i.text), ...shown.recommendations.map((r) => r.text), ...shown.takeaways];
  for (const t of texts) expect(t).not.toMatch(VENDOR);
});
