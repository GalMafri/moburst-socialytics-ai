// QA 2 Dec 2026, R1-02: a platform's usual engagements per post can round to 0 (no profile-level engagements in
// the period, or 3 engagements over 70 posts). A top post is then not compared with it: no fact writes an
// infinite multiple ("Infinityx the platform's usual per post") or a basis "against 0 per post", and the
// template insights the client sees when the model's answer does not check out never say Infinity.
import { expect, it } from "vitest";
import { socialFacts } from "../../../functions/_shared/reports/facts";
import { templateInsights } from "../../../functions/_shared/reports/insights";

const reportData = {
  sprout_performance: {
    platform_breakdown: [
      { network: "LinkedIn", current: { engagements: 3, impressions: 5200 }, previous: { engagements: 4, impressions: 4800 }, post_count: 70, previous_post_count: 66 },
      { network: "Instagram", current: { engagements: 640, impressions: 21000 }, previous: { engagements: 600, impressions: 20000 }, post_count: 12, previous_post_count: 11 },
    ],
    top_posts: [
      { permalink: "https://www.linkedin.com/feed/update/urn:li:activity:1", url: "https://www.linkedin.com/feed/update/urn:li:activity:1",
        platform_display: "LinkedIn", network_type: "LINKEDIN", engagements: 14, impressions: 900 },
    ],
  },
};

it("no fact writes an infinite multiple, and the client-facing sentences never say Infinity", () => {
  const facts = socialFacts(reportData);
  for (const f of facts) {
    if (f.multiple != null) expect(Number.isFinite(f.multiple)).toBe(true);
    expect(f.sentence).not.toMatch(/Infinity/);
  }
  const shown = templateInsights("social", facts);
  expect(shown.kind === "social" && shown.insights.map((i) => i.text).join(" ")).not.toMatch(/Infinity/);
});
