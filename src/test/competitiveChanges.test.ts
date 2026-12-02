import { describe, expect, it } from "vitest";
import { aggregatePosts, comparablePeriods, diffCompanies, pickComparableReport, pickComparableFeed, sameSourceCoverage, type CompanyStats } from "@/lib/competitiveChanges";

describe("comparablePeriods", () => {
  it("accepts consecutive months and a small overlap", () => {
    expect(comparablePeriods({ start: "2026-07-01", end: "2026-07-31" }, { start: "2026-08-01", end: "2026-08-31" })).toBe(true);
    // Two shared days out of thirty: still comparable.
    expect(comparablePeriods({ start: "2026-08-04", end: "2026-09-02" }, { start: "2026-09-01", end: "2026-09-30" })).toBe(true);
  });
  it("rejects nested, identical and reversed periods", () => {
    expect(comparablePeriods({ start: "2026-08-04", end: "2026-09-02" }, { start: "2026-08-01", end: "2026-08-31" })).toBe(false);
    expect(comparablePeriods({ start: "2026-08-27", end: "2026-09-02" }, { start: "2026-08-27", end: "2026-09-02" })).toBe(false);
    expect(comparablePeriods({ start: "2026-09-01", end: "2026-09-30" }, { start: "2026-08-01", end: "2026-08-31" })).toBe(false);
    expect(comparablePeriods(null, { start: "2026-08-01", end: "2026-08-31" })).toBe(false);
  });
});

const base = (over: Partial<CompanyStats> & { name: string }): CompanyStats => ({
  is_client: false,
  post_count: 10,
  cadence_per_week: 2.5,
  engagement_avg: 50,
  engagement_rate_avg: 0.01,
  channel_mix: [{ key: "instagram", count: 10 }],
  media_type_mix: [{ key: "video", count: 5 }, { key: "photo", count: 5 }],
  ...over,
});

describe("diffCompanies", () => {
  it("reports cadence, engagement rate, channel moves, format shifts, quiet and new companies", () => {
    const prev = [base({ name: "Client", is_client: true }), base({ name: "Rival" }), base({ name: "Quiet" })];
    const curr = [
      base({ name: "Client", is_client: true, engagement_rate_avg: 0.02 }),
      base({ name: "Rival", post_count: 25, cadence_per_week: 6.3, channel_mix: [{ key: "instagram", count: 15 }, { key: "tiktok", count: 10 }], media_type_mix: [{ key: "video", count: 22 }, { key: "photo", count: 3 }] }),
      base({ name: "Quiet", post_count: 0, cadence_per_week: 0, channel_mix: [], media_type_mix: [] }),
      base({ name: "Newcomer", post_count: 4 }),
    ];
    const changes = diffCompanies(prev, curr, 20);
    const kinds = changes.map((c) => `${c.company}:${c.kind}`);
    expect(kinds).toContain("Client:engagement_rate");
    expect(kinds).toContain("Rival:cadence");
    expect(kinds).toContain("Rival:channel_new");
    expect(kinds).toContain("Rival:format");
    expect(kinds).toContain("Quiet:quiet");
    expect(kinds).toContain("Newcomer:new_company");
    expect(changes[0].company).toBe("Client");
    expect(changes.find((c) => c.kind === "engagement_rate")?.tone).toBe("good");
    expect(changes.find((c) => c.kind === "cadence")?.headline).toBe("Rival posts 2.5× as often");
    expect(changes.find((c) => c.kind === "channel_new")?.headline.startsWith("Rival moved onto ")).toBe(true);
    expect(changes.find((c) => c.kind === "format")?.headline).toBe("Rival shifted toward video");
    expect(changes.find((c) => c.kind === "quiet")?.tone).toBe("neutral");
  });
  it("marks the client's own engagement loss as bad and stays silent when nothing moved", () => {
    const prev = [base({ name: "Client", is_client: true, engagement_rate_avg: 0.02 })];
    const curr = [base({ name: "Client", is_client: true, engagement_rate_avg: 0.01 })];
    expect(diffCompanies(prev, curr)[0]).toMatchObject({ kind: "engagement_rate", tone: "bad", direction: "down" });
    const same = [base({ name: "Same" })];
    expect(diffCompanies(same, same)).toEqual([]);
  });
  it("caps the list and ignores tiny moves", () => {
    const prev = [base({ name: "A", cadence_per_week: 2.5, post_count: 10 })];
    const curr = [base({ name: "A", cadence_per_week: 3.0, post_count: 12 })];
    expect(diffCompanies(prev, curr)).toEqual([]);
  });
});

describe("aggregatePosts", () => {
  it("builds per-company stats with a weekly cadence and marks the client", () => {
    const posts = [
      { companyName: "A", channel: "instagram", type: "reel", engagementTotal: 10, engagementRate: 0.01 },
      { companyName: "A", channel: "tiktok", type: "video", engagementTotal: 30, engagementRate: 0.03 },
      { companyName: "B", channel: "facebook", type: "photo", engagementTotal: "5", engagementRate: "0.005" },
    ];
    const out = aggregatePosts(posts, 7, "A");
    const a = out.find((c) => c.name === "A")!;
    expect(a.is_client).toBe(true);
    expect(a.post_count).toBe(2);
    expect(a.cadence_per_week).toBe(2);
    expect(a.engagement_avg).toBe(20);
    expect(a.channel_mix.map((m) => m.key).sort()).toEqual(["instagram", "tiktok"]);
    expect(out.find((c) => c.name === "B")?.engagement_avg).toBe(5);
  });
});

describe("pickComparableReport", () => {
  it("rejects reports collected from a different source or company set", () => {
    const report = (start: string, end: string, companies: any[]) => ({report_data:{landscape:{id:'one'},period:{start,end},aggregates:{companies}}});
    // Whole LinkedIn figures for the period (a report whose LinkedIn coverage is incomplete is held, never a baseline).
    const companies = (start: string, end: string) => [{company_id:'client'}, {company_id:'peer',linkedin_metrics:{provider:'apify/harvestapi',profile_url:'https://www.linkedin.com/company/peer',coverage:'complete',period:{start,end},posts:2,engagement:5}}];
    const current = report('2026-09-01','2026-09-30',companies('2026-09-01','2026-09-30'));
    const old = report('2026-08-01','2026-08-31',[{company_id:'client'},{company_id:'peer'}]);
    expect(pickComparableReport(current,[old])).toBeNull();
    expect(pickComparableReport(current,[report('2026-08-01','2026-08-31',companies('2026-08-01','2026-08-31').slice(1))])).toBeNull();
    expect(pickComparableReport(current,[report('2026-08-01','2026-08-31',companies('2026-08-01','2026-08-31'))])).not.toBeNull();
  });
  it("picks the newest earlier report on the same landscape whose period sits before this one", () => {
    const cur = { report_data: { landscape: { id: "587615" }, period: { start: "2026-09-01", end: "2026-09-30" } } };
    const candidates = [
      { report_data: { landscape: { id: "587615" }, period: { start: "2026-09-01", end: "2026-09-15" } } },
      { report_data: { landscape: { id: "587596" }, period: { start: "2026-08-01", end: "2026-08-31" } } },
      { report_data: { landscape: { id: "587615" }, period: { start: "2026-08-01", end: "2026-08-31" } } },
      { report_data: { landscape: { id: "587615" }, period: { start: "2026-07-01", end: "2026-07-31" } } },
    ];
    expect(pickComparableReport(cur, candidates)).toBe(candidates[2]);
    expect(pickComparableReport(cur, [candidates[0], candidates[1]])).toBeNull();
    // Order of arrival does not matter: the latest earlier period wins even when it was created last.
    expect(pickComparableReport(cur, [candidates[3], candidates[2]])).toBe(candidates[2]);
  });
  // QA 26 Nov 2026: Bader Law's October report was compared with a one-week report (10 to 16 Sep) that starts later
  // than September's, and showed -99.5% impressions and channels it had "moved onto".
  it("compares a month with the month before it, never with a shorter report that starts later", () => {
    const at = (start: string, end: string) => ({ report_data: { landscape: { id: "587615" }, period: { start, end } } });
    const oct = at("2026-10-01", "2026-10-31");
    const week = at("2026-09-10", "2026-09-16");
    const sep = at("2026-09-01", "2026-09-30");
    const rolling = at("2026-08-24", "2026-09-22");
    expect(pickComparableReport(oct, [week, rolling, sep])).toBe(sep);
    expect(pickComparableReport(oct, [week])).toBeNull();
    expect(pickComparableReport(oct, [week, rolling])).toBe(rolling);
  });
});

describe('feed source coverage', () => {
  const sources = [{company_id:'peer',profile_url:'https://www.linkedin.com/company/peer'}];
  const snapshot = (start: string, end: string, linkedin_sources = sources) => ({landscape_id:'one',payload:{window:{start,end},linkedin_sources}});
  it('does not compare the new LinkedIn feed with an older RivalIQ-only feed', () => {
    expect(pickComparableFeed(snapshot('2026-09-22','2026-09-28'), [snapshot('2026-09-15','2026-09-21',[])])).toBeNull();
    expect(sameSourceCoverage({linkedin_sources:sources},{linkedin_sources:[{...sources[0],profile_url:'https://www.linkedin.com/company/other'}]})).toBe(false);
    expect(sameSourceCoverage({linkedin_sources:sources},{linkedin_sources:sources,truncated:true})).toBe(false);
  });
  it('finds the previous comparable week behind repeated refreshes', () => {
    const current = snapshot('2026-09-22','2026-09-28');
    const previous = snapshot('2026-09-15','2026-09-21');
    expect(pickComparableFeed(current,[current,{...previous,landscape_id:'other'},previous])).toBe(previous);
  });
});

describe("diffCompanies company names", () => {
  it("builds the headline from the readable name of a company stored as a domain, and still matches it by the stored name", () => {
    const prev = [base({ name: "reyeslaw.com", post_count: 4, cadence_per_week: 1 })];
    const curr = [base({ name: "reyeslaw.com", post_count: 8, cadence_per_week: 2 })];
    const [change] = diffCompanies(prev, curr, 5);
    expect(change.headline.startsWith("Reyes Law posts")).toBe(true);
    expect(change.company).toBe("Reyes Law");
  });
  it("leaves a real name as it is", () => {
    const [change] = diffCompanies([base({ name: "Reyes Law Group", cadence_per_week: 1, post_count: 4 })], [base({ name: "Reyes Law Group", cadence_per_week: 2, post_count: 8 })], 5);
    expect(change.company).toBe("Reyes Law Group");
  });
});
