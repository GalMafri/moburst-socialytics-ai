// QA 2 Dec 2026, L3: the synthesis prompt still steers the monthly report by the gaps the team endorsed and
// suppressed, but never asks the model to name them as endorsed, and forbids any client-facing mention of the
// team's review, endorsement, approval, suppression or "suggested plays". It also forbids naming the data tools.
import { describe, expect, it } from "vitest";
import { synthesisText } from "../../../../functions/_shared/pipelines/social/prompt";

const json = { sprout: { profiles: [{ id: 1 }] }, competitive_context: { landscape: "Acme set", analyzed_at: "2026-11-30", endorsed_gaps: ["Carousel cadence"], suppressed_gaps: ["Daily Stories"] } };

describe("the synthesis prompt and the team's review of gaps", () => {
  const text = synthesisText(json);
  it("keeps using the endorsed and suppressed gaps", () => {
    expect(text).toContain("endorsed_gaps");
    expect(text).toContain("suppressed_gaps");
  });
  it("never asks the model to name a gap as endorsed", () => {
    expect(text).not.toMatch(/and name it there/);
    expect(text).not.toMatch(/which endorsed gaps it answers/);
  });
  it("forbids client-facing text about the team's review", () => {
    expect(text).toMatch(/Never mention in any text you write the team's review/);
    expect(text).toMatch(/suggested plays/);
  });
  it("forbids naming the data tools", () => {
    expect(synthesisText({ ...json, competitive_context: null })).toMatch(/Never name a data tool/);
  });
});
