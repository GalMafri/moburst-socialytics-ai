// QA 2 Dec 2026, L3: the Moburst October report's "Where to act next" card read "No gaps were endorsed this period,
// so recommendations address all three suggested plays...": the model narrated the team's internal review of the
// competitive gaps. Client-facing text never narrates that process: a sentence about endorsed or suppressed gaps,
// "suggested plays" or the account team is dropped, and the rest of the text stays. Stored reports read clean too.
import { describe, expect, it } from "vitest";
import { shownSocial, withoutProcessNotes } from "../../../functions/_shared/reports/shownFields";

const PROCESS = /endors|suppress|suggested plays?|account team/i;

describe("client-facing monthly report text", () => {
  const ai = {
    sprout_performance_analysis: {
      month_over_month_summary: "Reach grew 40% on Reels. The account team endorsed two gaps this month.",
      key_insights: ["Reels lead engagement: they took 60% of it.", "Two gaps were suppressed by the team, so they are left out."],
      pillar_alignment: {
        recommendations: [
          "No gaps were endorsed this period, so recommendations address all three suggested plays. Post two Reels a week: track saves.",
          "This answers the endorsed gap on carousel cadence.",
        ],
      },
    },
    competitive_takeaways: ["Reyes Law posts 4.7 a week against your 2.8, so cadence is the first gap.", "This report answers the endorsed gap on cadence."],
  };

  it("drops each sentence that narrates the team's review, keeps the rest, and drops an item left empty", () => {
    const shown = shownSocial(ai, null, { staff: false });
    const texts = [shown.summary?.text ?? "", ...shown.insights.map((i) => i.text), ...shown.recommendations.map((r) => r.text), ...shown.takeaways];
    for (const t of texts) expect(t).not.toMatch(PROCESS);
    expect(shown.summary?.text).toBe("Reach grew 40% on Reels.");
    expect(shown.insights.map((i) => i.text)).toEqual(["Reels lead engagement: they took 60% of it."]);
    expect(shown.recommendations.map((r) => r.text)).toEqual(["Post two Reels a week: track saves."]);
    expect(shown.takeaways).toEqual(["Reyes Law posts 4.7 a week against your 2.8, so cadence is the first gap."]);
    // The analysis passed on whole (the API, the deck, the planner) reads the same.
    expect(JSON.stringify(shown.analysis)).not.toMatch(PROCESS);
  });

  it("the insights' own fields read clean too", () => {
    const row = {
      report_id: "r1", facts: [], confirmed_at: "2026-11-07T08:00:00Z",
      fields: { kind: "social" as const, summary: null, insights: null, recommendations: [{ text: "No gaps were endorsed this period. Post a carousel weekly: measure saves.", facts: [] }] },
    };
    const shown = shownSocial(ai, row as never, { staff: true });
    expect(shown.recommendations.map((r) => r.text)).toEqual(["Post a carousel weekly: measure saves."]);
  });

  it("leaves ordinary words alone: a creator's endorsement, reach a platform suppressed", () => {
    for (const t of ["Creator endorsements drove 40% of engagement.", "Instagram suppressed reach on reposted TikToks: post natively."]) {
      expect(withoutProcessNotes(t)).toBe(t);
    }
  });
});
