// G8-05: withoutProcessNotes drops a whole sentence when it merely uses the words of the team's review.
// Its own doc says ordinary words stay ("reach a platform suppressed"), but the opportunity/suppressed
// pattern matches a sentence about the algorithm suppressing an opportunity.
import { describe, expect, it } from "vitest";
import { withoutProcessNotes } from "../../../functions/_shared/reports/shownFields";

describe("G8-05 process-note filter", () => {
  it("keeps a sentence about the platform suppressing reach", () => {
    const text = "Link posts are the main opportunity on Facebook, but their reach is suppressed by the algorithm. Post a native video instead.";
    expect(withoutProcessNotes(text)).toContain("suppressed by the algorithm");
  });
  it("still drops the sentences that narrate the team's review", () => {
    expect(withoutProcessNotes("No gaps were endorsed this period. Reels lead.")).toBe("Reels lead.");
    expect(withoutProcessNotes("The gap was suppressed by the team. Reels lead.")).toBe("Reels lead.");
    expect(withoutProcessNotes("Two opportunities were suppressed this period. Reels lead.")).toBe("Reels lead.");
  });
});
