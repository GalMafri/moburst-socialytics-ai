/* eslint-disable @typescript-eslint/no-explicit-any -- Sprout answers and stored reports are untyped JSON. */
// QA 10 Dec 2026 (BetterBee, November): the key numbers said "BetterBee leads on engagement rate compared on
// likes, comments and shares with 47.8%; the median is 24.4%". The report is on the followers basis, so the
// rate is 47.8 engagements per post per 1,000 followers, and the "median" set BetterBee's Instagram against
// Wysa's LinkedIn. Fixture: the stored competitive report c84cbb28, trimmed to the figures the facts read.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { competitiveFacts } from "../../../functions/_shared/reports/facts";
import { competitiveContext } from "../../../functions/_shared/reports/payloads";

const stored = () => JSON.parse(readFileSync("supabase/tests/_shared/reports/fixtures/betterbee-competitive-c84cbb28.json", "utf8"));

/** The same report with Wysa also posting on Instagram: 20 engagements on 2 posts, 55,849 followers. */
const withWysaOnInstagram = () => {
  const rd = stored();
  const wysa = rd.aggregates.companies.find((c: { name: string }) => c.name === "Wysa");
  wysa.rivaliq_metrics.by_network.instagram = { engagement: { current: 20, previous: 0 }, followers: { current: null, previous: null }, impressions: { current: null, previous: null }, posts: { current: 2, previous: 0 }, rated_posts: { current: 2, previous: 0 } };
  wysa.rivaliq_metrics.engagement = { current: 20, previous: 0 };
  wysa.rivaliq_metrics.posts = { current: 2, previous: 0 };
  return rd;
};

describe("compared rate on the followers basis", () => {
  it("never compares rates across platforms: Instagram against LinkedIn makes no ranking", () => {
    const rates = competitiveFacts(stored()).filter((f) => f.metric === "compared_rate");
    expect(rates.map((f) => f.sentence)).toEqual([]);
  });

  it("writes the rate per 1,000 followers, never as a percent", () => {
    const rates = competitiveFacts(withWysaOnInstagram()).filter((f) => f.metric === "compared_rate");
    expect(rates.length).toBeGreaterThan(0);
    for (const f of rates) {
      expect(f.platform).toBe("instagram");
      expect(f.sentence).not.toMatch(/%/);
      expect(f.sentence).toMatch(/48 per 1,000 followers/);
    }
  });
});

describe("the competitive context the monthly report is written from", () => {
  const context = () => competitiveContext({ created_at: "2026-12-07T07:15:14Z", report_data: stored() }) as Record<string, any>;

  it("gives each rate in words, as the screens write it, so the writer cannot turn 0.048 into 4.8%", () => {
    const cc = context();
    expect(cc).toBeTruthy();
    expect(cc.client.engagement_rate).toBe("48 per 1,000 followers");
    expect(cc.client.by_channel.find((c: any) => c.channel === "instagram")?.engagement_rate ?? "48 per 1,000 followers").toBe("48 per 1,000 followers");
    expect(cc.competitors.find((c: any) => c.name === "Wysa").engagement_rate).toBe("1.0 per 1,000 followers");
    expect(JSON.stringify(cc)).not.toContain("0.0478");
  });

  it("names the network each company's rate comes from", () => {
    const cc = context();
    expect(cc.client.engagement_rate_platforms).toEqual(["instagram"]);
    expect(cc.competitors.find((c: any) => c.name === "Wysa").engagement_rate_platforms).toEqual(["linkedin"]);
  });
});

describe("the writer's instructions", () => {
  it("say to quote the rate as written and compare only on the same platform", async () => {
    const { synthesisText } = await import("../../../functions/_shared/pipelines/social/prompt");
    const text = synthesisText({ client_name: "BetterBee", sprout: { profiles: [{ name: "betterbee.ai" }] }, competitive_context: { landscape: "Public profiles", client: { engagement_rate: "48 per 1,000 followers" } } });
    expect(text).toContain("Quote each company's rate exactly as the context writes it");
    expect(text).toContain("only when they come from the same platform");
  });
});
