import { describe, it, expect } from "vitest";
import {
  applyRhythmSetting, bestExamples, compactFeedRow, competitorPosts, feedHistories, isBoosted, isClientPost, latestTrendEvidence, median, medianRates, numberEvidence, outsideSources, platformName,
  postsInWeek, resolveRhythm, rhythmFromPosts, scoreCompetitorPosts, scoreOwnPosts, scoreTrendItems, storyRhythm,
  type CompetitorPost, type OwnPost, type RhythmInput, type TrackedPost, type TrendEvidenceInput,
} from "../../../functions/_shared/calendar/evidence";

const NOW = new Date("2026-10-19T07:15:00Z");
const own = (id: string, platform: string, format: string, publishedAt: string, impressions: number | null, engagement = 10, text = `Post ${id} with enough words to count as an example`): OwnPost =>
  ({ id, platform, format, publishedAt, text, link: `https://x/${id}`, impressions, engagement });
const comp = (id: string, company: string, publishedAt: string, engagement: number, followers: number | null = 1000, boosted = false, platform = "Instagram"): CompetitorPost =>
  ({ id, company, platform, format: "video", publishedAt, text: `Competitor post ${id}`, link: `https://c/${id}`, engagement, followers, boosted });

describe("median", () => {
  it("handles odd, even and empty lists", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

// Copy sources, 17 Nov 2026 (invented brands): a feed company is the client only on its id or its exact name.
describe("isClientPost", () => {
  it("is the client's on the feed's id for the client, whatever the name", () => {
    expect(isClientPost({ companyId: 77, companyName: "Something Else" }, "77", "Harbor Wax")).toBe(true);
    expect(isClientPost({ companyId: "78", companyName: "Something Else" }, "77", "Harbor Wax")).toBe(false);
  });
  it("is the client's on the exact name: case, punctuation and a trailing LLC ignored", () => {
    expect(isClientPost({ companyId: "1", companyName: "Harbor Wax" }, null, "Harbor Wax")).toBe(true);
    expect(isClientPost({ companyId: "1", companyName: "HARBOR WAX, LLC" }, null, "Harbor Wax")).toBe(true);
    expect(isClientPost({ companyId: "1", companyName: " Harbor Wax, Inc." }, "77", "Harbor Wax")).toBe(true);
  });
  it("is another company's when its name only contains the client's name", () => {
    expect(isClientPost({ companyId: "1", companyName: "Harbor Wax (Lakeside)" }, null, "Harbor Wax")).toBe(false);
    expect(isClientPost({ companyId: "1", companyName: "Harbor Wax Lakeside" }, "77", "Harbor Wax")).toBe(false);
    expect(isClientPost({ companyId: "1", companyName: "The Harbor Wax Company" }, null, "Harbor Wax")).toBe(false);
    expect(isClientPost({ companyId: "1", companyName: "" }, null, "Harbor Wax")).toBe(false);
    expect(isClientPost({ companyId: "1", companyName: "Harbor Wax" }, null, "")).toBe(false);
    expect(isClientPost(null, null, "Harbor Wax")).toBe(false);
  });
});

describe("isBoosted", () => {
  it("reads RivalIQ's text labels", () => {
    expect(isBoosted("Likely Boosted")).toBe(true);
    expect(isBoosted("Not Likely Boosted")).toBe(false);
    expect(isBoosted("No Prediction")).toBe(false);
    expect(isBoosted(undefined)).toBe(false);
    expect(isBoosted(true)).toBe(true);
  });
});

describe("platformName", () => {
  it("maps Sprout and RivalIQ network names to the calendar's names", () => {
    expect(platformName("fb_instagram_account")).toBe("Instagram");
    expect(platformName("linkedin_company")).toBe("LinkedIn");
    expect(platformName("twitter")).toBe("X");
    expect(platformName("Twitter/X")).toBe("X");
    expect(platformName("tiktok")).toBe("TikTok");
  });
});

describe("scoreOwnPosts", () => {
  const posts = [
    own("a", "LinkedIn", "carousel", "2026-10-01T10:00:00Z", 1000, 10),
    own("b", "LinkedIn", "carousel", "2026-10-03T10:00:00Z", 1200, 12),
    own("c", "LinkedIn", "carousel", "2026-10-05T10:00:00Z", 3000, 40),
    own("d", "LinkedIn", "carousel", "2026-10-07T10:00:00Z", 800, 8),
    own("e", "LinkedIn", "carousel", "2026-10-09T10:00:00Z", 1100, 11),
    // Not settled yet: posted 12 hours ago.
    own("f", "LinkedIn", "carousel", "2026-10-18T19:00:00Z", 9000, 90),
    // Too old: more than 90 days.
    own("g", "LinkedIn", "carousel", "2026-06-01T10:00:00Z", 9000, 90),
  ];

  it("ranks settled posts against the client's own median, by the lower of reach and engagement", () => {
    const { top, low, platforms } = scoreOwnPosts(posts, NOW);
    expect(top[0].post.id).toBe("c");
    // Impressions 3001/1101 = 2.7x is lower than engagement 41/12 = 3.4x, so impressions is the figure shown.
    expect(top[0]).toMatchObject({ metric: "impressions", median: 1100, multiple: 2.7 });
    expect(top.map((s) => s.post.id)).not.toContain("f");
    expect(top.map((s) => s.post.id)).not.toContain("g");
    expect(low[0].post.id).toBe("d");
    expect(platforms.LinkedIn).toEqual({ posts: 5, thin: false });
  });

  it("can't be topped by paid reach: an ad's views don't lift it above its engagement", () => {
    const ad = own("ad", "LinkedIn", "carousel", "2026-10-06T10:00:00Z", 596000, 12);
    const boosted = { ...own("boost", "LinkedIn", "carousel", "2026-10-08T10:00:00Z", 50000, 400), boosted: true };
    const { top } = scoreOwnPosts([...posts, ad, boosted], NOW);
    expect(top[0].post.id).toBe("c");
    // 596,000 impressions, but engagement at its usual level: it doesn't beat the client's usual at all.
    expect(top.map((s) => s.post.id)).not.toContain("ad");
    expect(top.map((s) => s.post.id)).not.toContain("boost");
  });

  it("uses engagement where the platform does not report impressions, and flags thin history", () => {
    const { top, platforms } = scoreOwnPosts([
      own("t1", "TikTok", "video", "2026-10-01T10:00:00Z", null, 4),
      own("t2", "TikTok", "video", "2026-10-02T10:00:00Z", null, 20),
      own("t3", "TikTok", "video", "2026-10-03T10:00:00Z", null, 5),
    ], NOW);
    expect(top[0]).toMatchObject({ metric: "engagement", multiple: 3.5, thin: true });
    expect(platforms.TikTok.thin).toBe(true);
  });

  it("keeps a near-zero usual from producing an absurd multiple", () => {
    const { top } = scoreOwnPosts([0, 0, 0, 1, 30].map((eng, i) => own(`z${i}`, "Instagram", "image", `2026-10-0${i + 1}T10:00:00Z`, null, eng)), NOW);
    expect(top[0].multiple).toBe(31);
  });
});

describe("scoreCompetitorPosts", () => {
  const history = [
    comp("h1", "BenchApp", "2026-09-20T10:00:00Z", 10),
    comp("h2", "BenchApp", "2026-09-27T10:00:00Z", 12),
    comp("h3", "BenchApp", "2026-10-04T10:00:00Z", 8),
    comp("h4", "BenchApp", "2026-10-08T10:00:00Z", 10),
    comp("n1", "BenchApp", "2026-10-14T10:00:00Z", 40),
    comp("n2", "BenchApp", "2026-10-15T10:00:00Z", 900, 1000, true),
    comp("n3", "BenchApp", "2026-10-16T10:00:00Z", 9),
  ];

  it("keeps the newest week's posts that beat the competitor's own median per follower, without boosted posts", () => {
    const out = scoreCompetitorPosts(history, "2026-10-12", 5);
    expect(out.map((s) => s.post.id)).toEqual(["n1"]);
    expect(out[0].metric).toBe("engagement per follower");
    expect(out[0].multiple).toBe(4);
    expect(out[0].thin).toBe(false);
  });

  it("calls a competitor with under four stored weeks an early signal", () => {
    expect(scoreCompetitorPosts(history, "2026-10-12", 1)[0].thin).toBe(true);
  });

  it("leaves out posts with no date or no text", () => {
    const out = scoreCompetitorPosts([...history, { ...comp("x1", "BenchApp", "null", 400), publishedAt: "null" }, { ...comp("x2", "BenchApp", "2026-10-15T10:00:00Z", 400), text: "" }], "2026-10-12", 5);
    expect(out.map((s) => s.post.id)).toEqual(["n1"]);
  });

  it("falls back to raw engagement when followers are missing", () => {
    const out = scoreCompetitorPosts(history.map((p) => ({ ...p, followers: null })), "2026-10-12", 5);
    expect(out[0].metric).toBe("engagement");
  });
});

describe("rhythmFromPosts", () => {
  it("counts posts per week over the last eight full weeks, with usual days and hour", () => {
    const posts: OwnPost[] = [];
    // LinkedIn twice a week (Tuesday and Thursday 09:00 New York) for 8 weeks; Facebook three times in total.
    for (let w = 0; w < 8; w++) {
      const tue = new Date(Date.parse("2026-08-25T13:00:00Z") + w * 7 * 86400_000).toISOString();
      const thu = new Date(Date.parse("2026-08-27T13:00:00Z") + w * 7 * 86400_000).toISOString();
      posts.push(own(`l${w}a`, "LinkedIn", "image", tue, 100), own(`l${w}b`, "LinkedIn", "image", thu, 100));
    }
    posts.push(own("f1", "Facebook", "image", "2026-09-01T13:00:00Z", 10), own("f2", "Facebook", "image", "2026-09-15T13:00:00Z", 10), own("f3", "Facebook", "image", "2026-10-06T13:00:00Z", 10));
    // This week's post doesn't count.
    posts.push(own("now", "LinkedIn", "image", "2026-10-19T05:00:00Z", 100));
    const r = rhythmFromPosts(posts, NOW, "America/New_York");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ platform: "LinkedIn", perWeek: 2, days: ["Tuesday", "Thursday"], time: "09:00", source: "published_8w" });
  });

  it("lets the staff setting raise, add or remove a platform", () => {
    const learned = [{ platform: "LinkedIn", perWeek: 2, days: ["Tuesday"], time: "09:00", average: 2, source: "published_8w" as const }];
    const out = applyRhythmSetting(learned, { linkedin: 4, instagram: 3, facebook: 0 });
    expect(out.find((l) => l.platform === "LinkedIn")).toMatchObject({ perWeek: 4, days: ["Tuesday"], source: "setting" });
    expect(out.find((l) => l.platform === "Instagram")).toMatchObject({ perWeek: 3, days: [], source: "setting" });
    expect(applyRhythmSetting(learned, { LinkedIn: 0 })).toEqual([]);
    expect(applyRhythmSetting(learned, null)).toBe(learned);
  });
});

describe("numberEvidence and bestExamples", () => {
  it("numbers each kind of evidence and keeps the real figures", () => {
    const { top } = scoreOwnPosts([
      own("a", "LinkedIn", "carousel", "2026-10-01T10:00:00Z", 1000, 10), own("b", "LinkedIn", "carousel", "2026-10-03T10:00:00Z", 1200, 12),
      own("c", "LinkedIn", "carousel", "2026-10-05T10:00:00Z", 3000, 40), own("d", "LinkedIn", "carousel", "2026-10-07T10:00:00Z", 800, 8),
      own("e", "LinkedIn", "carousel", "2026-10-09T10:00:00Z", 1100, 11),
    ], NOW);
    const items = numberEvidence({
      ownTop: top,
      competitors: scoreCompetitorPosts([comp("h1", "BenchApp", "2026-10-01T10:00:00Z", 10), comp("n1", "BenchApp", "2026-10-14T10:00:00Z", 40)], "2026-10-12", 4),
      topics: [{ topic: "Playoff scheduling", summary: "Two apps posted playoff reminders", companies: ["BenchApp", "TeamSnap"], post_urls: ["https://c/1"] }],
      trends: scoreTrendItems([trend({ theme: "Captain-POV skits" })]),
      findings: ["LinkedIn drove most clicks"],
    });
    expect(items.map((i) => i.id)).toEqual(["P1", "P2", "C1", "T1", "N1", "R1"]);
    expect(items.find((i) => i.id === "N1")).toMatchObject({ kind: "trend", theme: "Captain-POV skits" });
    expect(items[0]).toMatchObject({ kind: "own", multiple: 2.7, median: 1100, metric: "impressions", date: "2026-10-05" });
    expect(items.find((i) => i.id === "T1")).toMatchObject({ companies: 2, link: "https://c/1" });
    expect(bestExamples(top).LinkedIn.map((x) => x.date)).toEqual(["2026-10-05", "2026-10-03"]);
  });
});

// ── Trends: the newest finished week's themes ───────────────────────────────

/** A stand-in for the service client that honors the filters trend reads rely on (eq, in, is, order, limit). */
function trendDb(tables: Record<string, Array<Record<string, unknown>>>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      // deno-lint-ignore no-explicit-any
      const q: any = {
        select: () => q,
        eq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return q; },
        in: (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return q; },
        is: (col: string, v: unknown) => { rows = rows.filter((r) => (r[col] ?? null) === v); return q; },
        order: (col: string, o: { ascending?: boolean } = {}) => {
          const dir = o.ascending === false ? -1 : 1;
          rows.sort((a, b) => ((a[col] as string | number) < (b[col] as string | number) ? -dir : (a[col] as string | number) > (b[col] as string | number) ? dir : 0));
          return q;
        },
        limit: (n: number) => { rows = rows.slice(0, n); return q; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok, fail),
      };
      return q;
    },
  };
}

const week = (id: string, week_start: string, status: string, client_id = "c1") => ({ id, client_id, week_start, status });
const theme = (id: string, week_id: string, position: number, title: string, post_ids: string[], dismissed_at: string | null = null) =>
  ({ id, week_id, client_id: "c1", position, title, post_ids, dismissed_at });
const kept = (id: string, week_id: string, platform: string, fit: number, engagement: number, over: Record<string, unknown> = {}) =>
  ({ id, week_id, client_id: "c1", platform, url: `https://t/${id}`, author: `@${id}`, text: `Post ${id}`, posted_at: "2026-10-14T09:00:00+00:00", format: "short_video", fit, engagement,
    likes: Math.round(engagement / 2), comments: 3, shares: 1, saves: 50, views: 9000, kept: true, tripwire: false, ...over });

/** The planner's clock: a Monday morning a week after the newest fixture week (2026-10-26). */
const PLANNED_AT = new Date("2026-11-02T07:15:00Z");

describe("latestTrendEvidence", () => {
  const tables = () => ({
    trend_weeks: [
      week("w-old", "2026-10-19", "done"), week("w-new", "2026-10-26", "partial"),
      week("w-running", "2026-11-02", "running"), week("w-other", "2026-11-09", "done", "someone-else"),
    ],
    trend_themes: [
      theme("th-old", "w-old", 0, "Last month's idea", ["old1"]),
      theme("th1", "w-new", 0, "Captain POV skits", ["a", "b", "c", "c2"]),
      theme("th2", "w-new", 1, "Playoff reminders", ["d"]),
    ],
    trend_posts: [
      kept("old1", "w-old", "tiktok", 99, 1),
      kept("a", "w-new", "tiktok", 90, 5000), kept("b", "w-new", "tiktok", 70, 100), kept("c", "w-new", "tiktok", 95, 9000, { kept: false }),
      kept("c2", "w-new", "tiktok", 80, 300), kept("d", "w-new", "instagram", 60, 40, { format: "carousel", posted_at: null }),
    ],
  });

  it("gives the planner the newest week's themes with platform, format, link and engagement", async () => {
    const got = await latestTrendEvidence(trendDb(tables()), "c1", PLANNED_AT);
    // The newest finished week is the partial one (a running week and another client's week don't count);
    // each theme gives its two best-fitting kept posts, in theme order.
    expect(got.map((g) => [g.theme, g.link])).toEqual([
      ["Captain POV skits", "https://t/a"], ["Captain POV skits", "https://t/c2"], ["Playoff reminders", "https://t/d"],
    ]);
    expect(got[0]).toMatchObject({
      theme_id: "th1", theme: "Captain POV skits", platform: "tiktok", format: "short_video", author: "@a", text: "Post a", link: "https://t/a",
      date: "2026-10-14", fit: 90, engagement: 5000,
      // What a person can count on the post: likes, comments and shares (2500 + 3 + 1), never the weighted score.
      measured: 2504,
    });
    // A post with no date stays, dated null.
    expect(got[2]).toMatchObject({ platform: "instagram", format: "carousel", date: null });
  });

  // Copy sources, 17 Nov 2026: what the planner reads of a trend, in the team's own words.
  it("gives each post its lesson and its theme's why it matters and angle, empty where there is none", async () => {
    const t = tables();
    Object.assign(t.trend_themes[1], { why_it_matters: " Captains run the group chat. ", angle: "Show the captain's week." });
    Object.assign(t.trend_posts[1], { lesson: "A first-person skit lands in the first second." });
    const got = await latestTrendEvidence(trendDb(t), "c1", PLANNED_AT);
    expect(got.map((g) => [g.link, g.lesson, g.matters, g.angle])).toEqual([
      ["https://t/a", "A first-person skit lands in the first second.", "Captains run the group chat.", "Show the captain's week."],
      ["https://t/c2", "", "Captains run the group chat.", "Show the captain's week."],
      ["https://t/d", "", "", ""],
    ]);
  });

  it("measures each post against its platform's median over every kept post of the week", async () => {
    const got = await latestTrendEvidence(trendDb(tables()), "c1", PLANNED_AT);
    // Kept TikTok posts: 5000, 100, 300 (the dropped one is not counted).
    expect(got.filter((g) => g.platform === "tiktok").every((g) => g.platform_median === 300)).toBe(true);
    expect(got.find((g) => g.platform === "instagram")?.platform_median).toBe(40);
  });

  it("leaves out a kept post the tripwire flagged, from the items and from its platform's median", async () => {
    const t = tables();
    t.trend_posts = t.trend_posts.map((p) => (p.id === "a" ? { ...p, tripwire: true } : p));
    const got = await latestTrendEvidence(trendDb(t), "c1", PLANNED_AT);
    expect(got.map((g) => g.link)).toEqual(["https://t/c2", "https://t/b", "https://t/d"]);
    // The TikTok posts left: 100 and 300.
    expect(got.filter((g) => g.platform === "tiktok").every((g) => g.platform_median === 200)).toBe(true);
  });

  it("leaves out a dismissed theme", async () => {
    const t = tables();
    t.trend_themes = t.trend_themes.map((x) => (x.id === "th1" ? { ...x, dismissed_at: "2026-10-28T10:00:00Z" } : x));
    const got = await latestTrendEvidence(trendDb(t), "c1", PLANNED_AT);
    expect(got.map((g) => g.theme)).toEqual(["Playoff reminders"]);
  });

  it("returns nothing when no week has finished, or the week has no themes left", async () => {
    expect(await latestTrendEvidence(trendDb({ trend_weeks: [week("w", "2026-10-26", "running")] }), "c1", PLANNED_AT)).toEqual([]);
    expect(await latestTrendEvidence(trendDb({}), "c1", PLANNED_AT)).toEqual([]);
    const t = tables();
    t.trend_themes = t.trend_themes.map((x) => ({ ...x, dismissed_at: "2026-10-28T10:00:00Z" }));
    expect(await latestTrendEvidence(trendDb(t), "c1", PLANNED_AT)).toEqual([]);
  });

  it("uses a week that started within the last 21 days of the planner's clock, and none older", async () => {
    // The newest finished week started 2026-10-26: through 2026-11-16 (21 days, UTC) it counts, from 2026-11-17 it does not.
    expect(await latestTrendEvidence(trendDb(tables()), "c1", new Date("2026-11-16T07:15:00Z"))).toHaveLength(3);
    expect(await latestTrendEvidence(trendDb(tables()), "c1", new Date("2026-11-16T23:59:00Z"))).toHaveLength(3);
    expect(await latestTrendEvidence(trendDb(tables()), "c1", new Date("2026-11-17T00:01:00Z"))).toEqual([]);
    // Nor does an older finished week take its place.
    expect(await latestTrendEvidence(trendDb(tables()), "c1", new Date("2026-12-07T07:15:00Z"))).toEqual([]);
  });

  it("does not fall back to an older week when the newest one has nothing usable", async () => {
    const t = tables();
    t.trend_themes = t.trend_themes.filter((x) => x.week_id !== "w-new");
    expect(await latestTrendEvidence(trendDb(t), "c1", PLANNED_AT)).toEqual([]);
  });

  it("names what it could not read, in plain words", async () => {
    const broken = { from: () => ({ select: () => ({ eq: () => ({ in: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: { message: "boom" } }) }) }) }) }) }) }) };
    await expect(latestTrendEvidence(broken, "c1", PLANNED_AT)).rejects.toThrow("Could not read the latest trends: boom");
  });
});

const trend = (over: Partial<TrendEvidenceInput> = {}): TrendEvidenceInput => ({
  theme: "Captain POV skits", theme_id: "th1", platform: "tiktok", format: "short_video", author: "@benchpro", text: "POV: you are the captain and nobody RSVPs",
  link: "https://t/1", date: "2026-10-14", fit: 80, engagement: 1000, measured: 640, lesson: "", matters: "", angle: "", ...over,
});

describe("scoreTrendItems", () => {
  it("shapes each trend like the other evidence: platform, format, link, date, engagement and its theme", () => {
    const [item] = scoreTrendItems([trend()]);
    expect(item).toEqual({
      id: "N1", kind: "trend", text: "POV: you are the captain and nobody RSVPs", theme: "Captain POV skits", company: "@benchpro", platform: "TikTok", format: "short_video",
      date: "2026-10-14", link: "https://t/1", metric: "engagement", value: 640,
    });
    // No date, no author: the fields are left out rather than set empty.
    const [bare] = scoreTrendItems([trend({ date: null, author: "" })]);
    expect(bare).not.toHaveProperty("date");
    expect(bare).not.toHaveProperty("company");
  });

  it("carries the lesson, the why and the angle to the planner, each only when there is one", () => {
    const [full, bare] = scoreTrendItems([
      trend({ link: "https://t/full", fit: 90, lesson: "Open on the question.", matters: "Guests search it before they book.", angle: "Answer the desk questions." }),
      trend({ link: "https://t/bare", fit: 50 }),
    ]);
    expect(full).toMatchObject({ id: "N1", lesson: "Open on the question.", matters: "Guests search it before they book.", angle: "Answer the desk questions." });
    for (const key of ["lesson", "matters", "angle"]) expect(bare).not.toHaveProperty(key);
    // Numbered with the rest, they are still there.
    const [n1] = numberEvidence({ ownTop: [], competitors: [], topics: [], trends: [full, bare], findings: [] });
    expect(n1).toMatchObject({ id: "N1", kind: "trend", lesson: "Open on the question.", angle: "Answer the desk questions." });
  });

  it("ranks by fit and by engagement against the platform's median", () => {
    const ranked = scoreTrendItems([
      trend({ link: "https://t/low", fit: 40, engagement: 10, platform_median: 1000 }),
      trend({ link: "https://t/fit", fit: 90, engagement: 1000, platform_median: 1000 }),
      trend({ link: "https://t/both", fit: 90, engagement: 4000, platform_median: 1000 }),
      trend({ link: "https://t/reach", fit: 40, engagement: 4000, platform_median: 1000 }),
    ]);
    expect(ranked.map((r) => r.link)).toEqual(["https://t/both", "https://t/fit", "https://t/reach", "https://t/low"]);
    expect(ranked.map((r) => r.id)).toEqual(["N1", "N2", "N3", "N4"]);
  });

  it("takes each platform's median from the items when none was given", () => {
    const ranked = scoreTrendItems([
      trend({ link: "https://t/a", platform: "tiktok", fit: 80, engagement: 100 }),
      trend({ link: "https://t/b", platform: "tiktok", fit: 80, engagement: 5000 }),
      // Instagram's own scale: 50 is far above its median of 10, however small next to TikTok's numbers.
      trend({ link: "https://t/c", platform: "instagram", fit: 80, engagement: 50, platform_median: 10 }),
    ]);
    expect(ranked[2].link).toBe("https://t/a");
  });

  it("stores the measured engagement as the value, and ranks on the weighted engagement it never stores", () => {
    const ranked = scoreTrendItems([
      trend({ link: "https://t/quiet", fit: 80, engagement: 100, measured: 90000, platform_median: 1000 }),
      trend({ link: "https://t/loud", fit: 80, engagement: 3000, measured: 10, platform_median: 1000 }),
    ]);
    expect(ranked.map((r) => [r.link, r.value])).toEqual([["https://t/loud", 10], ["https://t/quiet", 90000]]);
    // The weighted score is the team's own: it reaches no field of the item.
    expect(JSON.stringify(ranked)).not.toContain("3000");
  });

  it("keeps at most 8, with no quota per platform or theme", () => {
    const many = Array.from({ length: 12 }, (_, i) => trend({ link: `https://t/${i}`, fit: 50 + i, engagement: 100 * (i + 1) }));
    const ranked = scoreTrendItems(many);
    expect(ranked).toHaveLength(8);
    expect(new Set(ranked.map((r) => r.platform))).toEqual(new Set(["TikTok"]));
    expect(ranked[0].link).toBe("https://t/11");
  });

  it("shows a post once when two themes cite it", () => {
    const ranked = scoreTrendItems([trend({ theme: "A", link: "https://t/same", fit: 90 }), trend({ theme: "B", link: "https://t/same", fit: 70 })]);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].theme).toBe("A");
  });
});

// ── The rhythm always resolves ──────────────────────────────────────────────

const DAY = 86400_000;
/** n posts on a platform spread over the days from one date, at 14:00 UTC (10:00 in New York in summer). */
const spread = (platform: string, n: number, from = "2026-08-24", days = 56): OwnPost[] =>
  Array.from({ length: n }, (_, i) => own(`${platform}-${from}-${i}`, platform, "image", new Date(Date.parse(`${from}T14:00:00Z`) + Math.floor((i * days) / n) * DAY).toISOString(), 100));
const tracked = (company: string, platform: string, n: number, from = "2026-08-03", days = 70, hourUtc = "21"): TrackedPost[] =>
  Array.from({ length: n }, (_, i) => ({ company, platform, publishedAt: new Date(Date.parse(`${from}T${hourUtc}:00:00Z`) + Math.floor((i * days) / n) * DAY).toISOString() }));
/** The medians across every company the app tracked on 19 Oct 2026. */
const ALL_TRACKED = { Facebook: 2.47, Instagram: 2.95, LinkedIn: 2.33, TikTok: 1.53, YouTube: 2.24 };

const input = (over: Partial<RhythmInput>): RhythmInput => ({
  own: [], primaryPlatforms: ["Instagram", "TikTok", "Facebook", "LinkedIn"], competitors: { weeks: 1, posts: [] }, allTracked: ALL_TRACKED,
  setting: null, monday: "2026-10-26", now: NOW, timeZone: "America/New_York", ...over,
});
const perWeek = (lines: Array<{ platform: string; perWeek: number }>) => Object.fromEntries(lines.map((l) => [l.platform, l.perWeek]));
/** n Mondays from 26 Oct 2026. */
const mondays = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse("2026-10-26T00:00:00Z") + i * 7 * DAY).toISOString().slice(0, 10));
/** Each platform's posts over the weeks (QA 2 Dec 2026, C2-02: a rate is spread over the weeks, so n weeks hold n times it, give or take one post). */
const totals = (weeks: Array<{ applied: Array<{ platform: string; perWeek: number }> }>) =>
  weeks.reduce<Record<string, number>>((sum, r) => { for (const l of r.applied) sum[l.platform] = (sum[l.platform] ?? 0) + l.perWeek; return sum; }, {});
const sources = (lines: Array<{ platform: string; source: string }>) => Object.fromEntries(lines.map((l) => [l.platform, l.source]));

describe("postsInWeek", () => {
  it("spreads a rate of a weekly habit over the weeks too, at least 1 and at most 7 a week (QA 2 Dec 2026, C2-02)", () => {
    const weeks = (rate: number, n: number) => Array.from({ length: n }, (_, i) => postsInWeek(rate, new Date(Date.parse("2026-10-26T00:00:00Z") + i * 7 * DAY).toISOString().slice(0, 10)));
    // 2.6 a week is 2 some weeks and 3 others, 26 posts in 10 weeks, never 3 every week.
    expect(weeks(2.6, 10).reduce((a, b) => a + b, 0)).toBe(26);
    expect(new Set(weeks(2.6, 10))).toEqual(new Set([2, 3]));
    // A weekly habit under one a week (Moburst's Instagram at 0.88) posts every week.
    expect(weeks(0.88, 10)).toEqual(Array(10).fill(1));
    expect(weeks(3, 4)).toEqual([3, 3, 3, 3]);
    expect(postsInWeek(2.875, "2026-10-26")).toBe(3);
    expect(postsInWeek(2.13, "2026-10-26")).toBe(2);
    expect(postsInWeek(21.88, "2026-10-26")).toBe(7);
    expect(postsInWeek(0, "2026-10-26")).toBe(0);
  });

  it("spreads a rate under one a week over the weeks by a fixed rule", () => {
    const weeks = (rate: number, n: number) => Array.from({ length: n }, (_, i) => postsInWeek(rate, new Date(Date.parse("2026-10-26T00:00:00Z") + i * 7 * DAY).toISOString().slice(0, 10)));
    // Week 42 since 5 Jan 2026 is 26 Oct.
    expect(weeks(0.5, 6)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(weeks(0.25, 8)).toEqual([0, 1, 0, 0, 0, 1, 0, 0]);
    expect(weeks(0.33, 12).reduce((a, b) => a + b, 0)).toBe(4);
    expect(weeks(0.23, 13).reduce((a, b) => a + b, 0)).toBe(3);
    // Stateless: the same week always gets the same answer, before the start date too.
    expect(postsInWeek(0.5, "2026-11-02")).toBe(postsInWeek(0.5, "2026-11-02"));
    expect([postsInWeek(0.5, "2025-12-29"), postsInWeek(0.5, "2026-01-05")]).toEqual([1, 0]);
  });
});

describe("storyRhythm", () => {
  const DAY = 86400_000;
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

  it("is the client's own Instagram Stories per week over 90 days, turned into this week's count", () => {
    // 26 Stories in 90 days: 2.02 a week, so 2 this week.
    const stories = Array.from({ length: 26 }, (_, i) => daysAgo(1 + i * 3));
    expect(storyRhythm(stories, NOW, "2026-10-26")).toEqual({ stories: 26, average: 2.02, perWeek: 2 });
    // Older than 90 days does not count.
    expect(storyRhythm([daysAgo(100), daysAgo(120)], NOW, "2026-10-26")).toEqual({ stories: 0, average: 0, perWeek: 0 });
    expect(storyRhythm([], NOW, "2026-10-26")).toEqual({ stories: 0, average: 0, perWeek: 0 });
  });

  it("spreads a rate under one a week the way the feed rhythm does", () => {
    const stories = Array.from({ length: 6 }, (_, i) => daysAgo(2 + i * 14));
    const r = storyRhythm(stories, NOW, "2026-10-26");
    expect(r.average).toBe(0.47);
    expect(r.perWeek).toBe(postsInWeek(0.47, "2026-10-26"));
  });
});

describe("resolveRhythm", () => {
  it("keeps Bader's learned rhythm from its last 8 weeks (Facebook 7, YouTube 4, Instagram 2.88, LinkedIn 2.13, TikTok 1.75): the next 8 weeks hold as many posts", () => {
    const posts = [...spread("Facebook", 175), ...spread("YouTube", 32), ...spread("Instagram", 23), ...spread("LinkedIn", 17), ...spread("TikTok", 14)];
    const weeks = mondays(8).map((monday) => resolveRhythm(input({ own: posts, monday })));
    // QA 2 Dec 2026, C2-02: a rate above one a week is spread over the weeks, so they keep its pace, never rounded the same way every week.
    const sum = totals(weeks);
    for (const l of weeks[0].applied) expect(Math.abs(sum[l.platform] - Math.min(7, l.average) * 8), l.platform).toBeLessThan(1);
    for (const r of weeks) {
      expect(perWeek(r.applied)).toMatchObject({ Facebook: 7, YouTube: 4 });
      expect(new Set(Object.values(sources(r.applied)))).toEqual(new Set(["published_8w"]));
      expect(r.needsAllTracked).toBe(false);
      expect(r.sources.platforms).toBe("published_90d");
    }
    // The voice profile's description of the rhythm rounds each pace.
    expect(perWeek(rhythmFromPosts(posts, NOW, "America/New_York"))).toEqual({ Facebook: 7, YouTube: 4, Instagram: 3, LinkedIn: 2, TikTok: 2 });
  });

  it("keeps Moburst's LinkedIn at 2.63 a week (2 or 3) and Instagram 1 (0.88 a week is a weekly habit), and posts its Facebook (0.25 a week) every fourth week", () => {
    const posts = [...spread("LinkedIn", 21), ...spread("Instagram", 7), ...spread("Facebook", 2)];
    const weeks = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]
      .map((monday) => resolveRhythm(input({ own: posts, monday })));
    for (const r of weeks) expect(perWeek(r.applied)).toMatchObject({ Instagram: 1 });
    // QA 2 Dec 2026, C2-02: LinkedIn's 21 posts in 8 weeks are spread, 2 or 3 a week, about 21 in the next 8.
    const linkedIn = weeks.map((r) => perWeek(r.applied).LinkedIn);
    expect(new Set(linkedIn)).toEqual(new Set([2, 3]));
    expect(Math.abs(linkedIn.reduce((a, b) => a + b, 0) - 21)).toBeLessThanOrEqual(1);
    expect(weeks.map((r) => perWeek(r.applied).Facebook ?? 0)).toEqual([0, 1, 0, 0, 0, 1, 0, 0]);
    expect(weeks[0].learned.find((l) => l.platform === "Facebook")).toMatchObject({ average: 0.25, perWeek: 0, source: "published_8w" });
    expect(weeks[0].learned.find((l) => l.platform === "Instagram")).toMatchObject({ average: 0.88, perWeek: 1 });
  });

  it("keeps a quiet month from shrinking the calendar: the faster of the 8-week and 90-day pace (Pay The Pyper)", () => {
    // 2 posts each in the last 8 weeks (0.25 a week), 10 and 8 over 90 days (0.78 and 0.62).
    const own = [...spread("Facebook", 8, "2026-07-25", 50), ...spread("Facebook", 2), ...spread("Instagram", 6, "2026-07-25", 50), ...spread("Instagram", 2)];
    const weeks = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"].map((monday) => resolveRhythm(input({ own, monday })));
    expect(weeks[0].learned.find((l) => l.platform === "Facebook")).toMatchObject({ source: "published_90d", average: 0.78 });
    expect(weeks[0].learned.find((l) => l.platform === "Instagram")).toMatchObject({ source: "published_90d", average: 0.62 });
    for (const r of weeks) expect(perWeek(r.applied).Facebook).toBe(1);
  });

  it("never plans an empty week: when every platform's spread comes to 0, its most used platform gets one post", () => {
    const own = [...spread("Facebook", 2), ...spread("Instagram", 1)];
    for (const monday of ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"]) {
      const r = resolveRhythm(input({ own, monday }));
      expect(r.applied.length).toBeGreaterThan(0);
      expect(r.applied.every((l) => l.perWeek >= 1)).toBe(true);
    }
    // A platform staff set to 0 stays out even then.
    const r = resolveRhythm(input({ own: spread("Facebook", 2), setting: { facebook: 0 } }));
    expect(r.applied).toEqual([]);
  });

  it("takes the 90-day rate for a platform with no posts in the last 8 weeks", () => {
    const r = resolveRhythm(input({ own: [...spread("Facebook", 3, "2026-07-25", 25), ...spread("Instagram", 2)] }));
    expect(r.learned.find((l) => l.platform === "Facebook")).toMatchObject({ source: "published_90d", average: 0.23 });
    expect(r.learned.find((l) => l.platform === "Instagram")).toMatchObject({ source: "published_8w", average: 0.25 });
    // Only the platforms it posted on: its primary platforms are not added.
    expect(r.learned.map((l) => l.platform).sort()).toEqual(["Facebook", "Instagram"]);
  });

  it("uses the median of its competitors when it has no posts, with their usual days and hour in its time zone", () => {
    const competitors = { weeks: 10, posts: [...tracked("benchapp", "Instagram", 20), ...tracked("teamsnap", "Instagram", 10), ...tracked("teamsnap", "Facebook", 30)] };
    const r = resolveRhythm(input({ own: [], primaryPlatforms: ["instagram", "facebook"], competitors, allTracked: null }));
    expect(r.needsAllTracked).toBe(false);
    // BenchApp 2 a week, TeamSnap 1 a week: the median is 1.5, planned 1 or 2 a week (QA 2 Dec 2026, C2-02).
    expect(r.learned.find((l) => l.platform === "Instagram")).toMatchObject({ source: "competitors", average: 1.5, perWeek: postsInWeek(1.5, "2026-10-26"), time: "17:00" });
    expect(r.learned.find((l) => l.platform === "Facebook")).toMatchObject({ source: "competitors", average: 3 });
    expect(r.learned.find((l) => l.platform === "Instagram")?.days.length).toBeGreaterThan(0);
    expect(r.sources).toMatchObject({ platforms: "primary_platforms", competitor_weeks: 10, competitor_companies: 2 });
  });

  it("asks for every tracked company's rates only when a platform needs them, then uses them", () => {
    const competitors = { weeks: 10, posts: tracked("benchapp", "Instagram", 20) };
    const first = resolveRhythm(input({ primaryPlatforms: ["Instagram", "TikTok"], competitors, allTracked: null }));
    expect(first.needsAllTracked).toBe(true);
    const second = resolveRhythm(input({ primaryPlatforms: ["Instagram", "TikTok"], competitors }));
    expect(sources(second.learned)).toEqual({ Instagram: "competitors", TikTok: "all_tracked" });
    expect(perWeek(second.applied)).toEqual({ Instagram: 2, TikTok: postsInWeek(ALL_TRACKED.TikTok, "2026-10-26") });
  });

  it("leaves out a platform no source has a rate for, and plans every tracked platform when nothing resolves", () => {
    const some = resolveRhythm(input({ primaryPlatforms: ["X", "Instagram"] }));
    expect(some.learned.map((l) => l.platform)).toEqual(["Instagram"]);
    expect(some.sources.unrated).toEqual(["X"]);
    const none = resolveRhythm(input({ primaryPlatforms: ["X"] }));
    expect(none.sources.platforms).toBe("all_tracked");
    expect(perWeek(none.applied)).toEqual(Object.fromEntries(Object.entries(ALL_TRACKED).map(([p, rate]) => [p, postsInWeek(rate, "2026-10-26")])));
    expect(resolveRhythm(input({ primaryPlatforms: [] })).applied).toHaveLength(5);
    expect(resolveRhythm(input({ primaryPlatforms: null, allTracked: null })).needsAllTracked).toBe(true);
  });

  it("lets staff's setting override a platform, add one or remove one, and leaves it optional", () => {
    const posts = [...spread("LinkedIn", 24), ...spread("Instagram", 8), ...spread("Facebook", 2)];
    const competitors = { weeks: 10, posts: tracked("benchapp", "TikTok", 20) };
    const r = resolveRhythm(input({ own: posts, competitors, setting: { linkedin: 5, instagram: 0, tiktok: 2, facebook: null } }));
    expect(perWeek(r.applied)).toEqual({ LinkedIn: 5, TikTok: 2 });
    expect(r.applied.find((l) => l.platform === "LinkedIn")).toMatchObject({ source: "setting", days: expect.any(Array) });
    // TikTok isn't one of its platforms; its usual days and hour come from the competitors.
    expect(r.applied.find((l) => l.platform === "TikTok")).toMatchObject({ source: "setting", time: "17:00" });
    // The learned rhythm is what the plan would follow without the setting.
    expect(perWeek(r.learned)).toMatchObject({ LinkedIn: 3, Instagram: 1 });
    expect(perWeek(resolveRhythm(input({ own: posts, setting: {} })).applied)).toEqual({ LinkedIn: 3, Instagram: 1 });
  });
});

// Lital, 1 Dec 2026: every client's weekly plan follows its content strategy's platform decisions and its real posting.
describe("resolveRhythm with a content strategy", () => {
  const strategy = (...rows: Array<[string, string, number | null]>) => rows.map(([platform, state, perWeek]) => ({ platform, state, perWeek }));
  // EPIC Studios' shape: posting on TikTok (76 posts in 90 days), launching Instagram, YouTube not now.
  const tiktok = spread("TikTok", 47, "2026-08-24", 56);
  const epic = strategy(["TikTok", "posting", 5.91], ["Instagram", "new", 3], ["YouTube", "not_now", 2]);

  it("plans the strategy's posting and new platforms, never a not now one, and records where each rate came from", () => {
    const r = resolveRhythm(input({ own: tiktok, primaryPlatforms: ["YouTube"], strategy: epic }));
    expect(r.sources.platforms).toBe("strategy");
    expect(r.learned.map((l) => l.platform).sort()).toEqual(["Instagram", "TikTok"]);
    // TikTok at its own pace (47 posts in the last 8 weeks), Instagram at the strategy's.
    expect(r.learned.find((l) => l.platform === "TikTok")).toMatchObject({ source: "published_8w", average: 5.88, perWeek: 6 });
    expect(r.learned.find((l) => l.platform === "Instagram")).toMatchObject({ source: "strategy", average: 3, perWeek: 3 });
    expect(perWeek(r.applied)).toEqual({ TikTok: 6, Instagram: 3 });
  });

  it("gives a new platform with no cadence in the strategy its competitors' pace, then every tracked company's", () => {
    const competitors = { weeks: 10, posts: tracked("benchapp", "Instagram", 20) };
    const plan = strategy(["TikTok", "posting", 5.91], ["Instagram", "new", null], ["LinkedIn", "new", null]);
    const first = resolveRhythm(input({ own: tiktok, competitors, allTracked: null, strategy: plan }));
    expect(first.needsAllTracked).toBe(true);
    const r = resolveRhythm(input({ own: tiktok, competitors, strategy: plan }));
    expect(sources(r.learned)).toEqual({ TikTok: "published_8w", Instagram: "competitors", LinkedIn: "all_tracked" });
  });

  it("keeps planning a posting platform that went quiet at the strategy's pace before the fallbacks", () => {
    const r = resolveRhythm(input({ own: [], strategy: strategy(["Facebook", "posting", 1.5]) }));
    expect(r.learned).toEqual([expect.objectContaining({ platform: "Facebook", source: "strategy", average: 1.5, perWeek: postsInWeek(1.5, "2026-10-26") })]);
  });

  it("plans a platform the client posts on that the strategy does not name, at its own pace", () => {
    const r = resolveRhythm(input({ own: [...tiktok, ...spread("LinkedIn", 16)], strategy: epic }));
    expect(sources(r.learned)).toEqual({ TikTok: "published_8w", Instagram: "strategy", LinkedIn: "published_8w" });
  });

  it("leaves a not now platform out even when the client still posts there", () => {
    const r = resolveRhythm(input({ own: [...tiktok, ...spread("YouTube", 16)], strategy: epic }));
    expect(r.learned.map((l) => l.platform)).not.toContain("YouTube");
  });

  it("plans a not now platform when staff's setting names it, and lets the setting override or remove any platform", () => {
    const r = resolveRhythm(input({ own: tiktok, strategy: epic, setting: { youtube: 1, tiktok: 4, instagram: 0 } }));
    expect(perWeek(r.applied)).toEqual({ TikTok: 4, YouTube: 1 });
    expect(sources(r.applied)).toEqual({ TikTok: "setting", YouTube: "setting" });
    // What the plan would follow without the setting.
    expect(sources(r.learned)).toEqual({ TikTok: "published_8w", Instagram: "strategy" });
  });

  it("works as before without a strategy, or with one that plans no platform", () => {
    const posts = [...spread("LinkedIn", 21), ...spread("Instagram", 7)];
    const before = resolveRhythm(input({ own: posts }));
    for (const s of [null, undefined, [], strategy(["YouTube", "not_now", 2])]) {
      const r = resolveRhythm(input({ own: posts, strategy: s }));
      expect(r.applied).toEqual(before.applied);
      expect(r.sources.platforms).toBe("published_90d");
    }
  });

  it("never falls back to a platform the strategy leaves out when nothing resolves", () => {
    const r = resolveRhythm(input({ strategy: strategy(["X", "new", null], ["YouTube", "not_now", null]) }));
    expect(r.sources.platforms).toBe("all_tracked");
    expect(r.learned.map((l) => l.platform)).not.toContain("YouTube");
    expect(r.learned.length).toBeGreaterThan(0);
  });

  it("keeps a week from being empty: a new platform at under one a week still gets its one post", () => {
    const weeks = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"].map((monday) => resolveRhythm(input({ monday, strategy: strategy(["Instagram", "new", 0.5]) })));
    for (const r of weeks) expect(r.applied.length).toBe(1);
  });
});

describe("scoreOwnPosts and hidden engagement", () => {
  it("counts a post whose platform hides its engagement as a post, never in a median or a score", () => {
    const posts = [10, 12, 11, 40].map((e, i) => own(`ig${i}`, "Instagram", "image", `2026-09-0${i + 1}T12:00:00Z`, null, e));
    const hidden = { ...own("ig9", "Instagram", "image", "2026-09-09T12:00:00Z", null, 0), engagementKnown: false };
    const scored = scoreOwnPosts([...posts, hidden], NOW);
    expect([...scored.top, ...scored.low].map((s) => s.post.id)).not.toContain("ig9");
    expect(scored.platforms.Instagram.posts).toBe(4);
  });
});

describe("posting rates from the competitor feeds", () => {
  const post = (id: string, companyId: string, companyName: string, channel: string, publishedAt: string | null, extra: Record<string, unknown> = {}) =>
    ({ postId: id, companyId, companyName, channel, publishedAt, message: "Long text the rates never need", ...extra });
  const rows = [
    compactFeedRow({ client_id: "ptp", feed_window: { start: "2026-10-06", end: "2026-10-12" }, client_company_id: "1", posts: [
      post("a", "1", "Pay The Pyper", "instagram", "2026-10-07T15:00:00Z"),
      post("b", "2", "BenchApp", "instagram", "2026-10-08T15:00:00Z"),
      post("c", "3", "TeamSnap, Inc.", "facebook", "2026-10-09T15:00:00Z"),
      post("x", "3", "TeamSnap, Inc.", "twitter", null),
    ] }),
    // Overlaps the first window by three days; post b again.
    compactFeedRow({ client_id: "ptp", feed_window: { start: "2026-10-10", end: "2026-10-16" }, client_company_id: "1", posts: [
      post("b", "2", "BenchApp", "instagram", "2026-10-08T15:00:00Z"),
      post("d", "2", "BenchApp", "instagram", "2026-10-14T15:00:00Z"),
      post("e", "99", "Another Client's Rival", "instagram", "2026-10-14T15:00:00Z"),
    ] }),
    compactFeedRow({ client_id: "bader", feed_window: { start: "2026-10-06", end: "2026-10-19" }, client_company_id: "7", posts: [
      post("f", "8", "TeamSnap", "facebook", "2026-10-09T15:00:00Z"),
    ] }),
  ];

  it("keeps each post once, only with a date, and counts overlapping windows once", () => {
    expect(rows[0].posts[0]).not.toHaveProperty("message");
    const h = feedHistories(rows, { ptp: "Pay The Pyper" }).get("ptp")!;
    expect(h.weeks).toBeCloseTo(11 / 7);
    expect(h.posts).toHaveLength(5);
    expect(h.posts.find((p) => p.companyName === "Pay The Pyper")?.own).toBe(true);
    expect(h.posts.some((p) => p.platform === "X")).toBe(false);
  });

  it("counts only the companies in the client's competitor set, by RivalIQ id when stored and by name otherwise", () => {
    const h = feedHistories(rows, { ptp: "Pay The Pyper" }).get("ptp");
    const c = competitorPosts(h, [{ name: "Bench App LLC", rivaliq_company_id: "2" }, { name: "TeamSnap", rivaliq_company_id: null }]);
    expect(c.posts.map((p) => p.company).sort()).toEqual(["benchapp", "benchapp", "teamsnap"]);
    expect(competitorPosts(h, []).posts).toEqual([]);
  });

  it("takes the median across companies, each company once from the feed covering the most weeks", () => {
    const rates = medianRates([...feedHistories(rows).values()]);
    // TeamSnap is in both clients' feeds: counted once, from Bader's two weeks (1 post, 0.5 a week).
    expect(rates.Facebook).toBe(0.5);
    expect(rates.Instagram).toBeGreaterThan(0);
    expect(medianRates([{ weeks: 2, posts: [...tracked("a", "LinkedIn", 2), ...tracked("b", "LinkedIn", 6), ...tracked("c", "LinkedIn", 10)] }])).toEqual({ LinkedIn: 3 });
  });
});

// Copy sources, 17 Nov 2026 (invented companies): a competitor's post is read by its subject, and
// the whole captions of outside posts are kept for the copy check only.
describe("outside posts in the evidence", () => {
  const competitors = scoreCompetitorPosts([
    comp("h1", "Brightside Wax", "2026-10-01T10:00:00Z", 10), comp("n1", "Brightside Wax", "2026-10-14T10:00:00Z", 40),
    comp("h2", "Glow Parlor", "2026-10-02T10:00:00Z", 10), comp("n2", "Glow Parlor", "2026-10-15T10:00:00Z", 30),
  ], "2026-10-12", 4);
  const topics = [
    { topic: "Summer memberships", summary: "Two studios posted offers", companies: ["Brightside Wax", "Glow Parlor"], post_urls: ["https://c/zz", "https://c/n1"] },
    { topic: "Later topic", summary: "Also lists it", companies: ["Brightside Wax"], post_urls: ["https://c/n1"] },
  ];
  const inputs = [
    trend({ link: "https://t/a", author: "@ledgerlane", text: `A long caption. ${"word ".repeat(80)}The end of the caption.`, fit: 90 }),
    trend({ link: "https://t/b", author: "", text: "A short caption.", fit: 50 }),
  ];
  const items = numberEvidence({ ownTop: [], competitors, topics, trends: scoreTrendItems(inputs), findings: [] });

  it("gives a competitor's post the topic that lists its link as its subject, the first such topic, and none otherwise", () => {
    const listed = items.find((i) => i.kind === "competitor" && i.link === "https://c/n1")!;
    const unlisted = items.find((i) => i.kind === "competitor" && i.link === "https://c/n2")!;
    expect(listed.subject).toBe("Summer memberships");
    expect(unlisted).not.toHaveProperty("subject");
    // The stored excerpt and the company stay on the item: the reason's words and the content strategy read them.
    expect(listed).toMatchObject({ company: "Brightside Wax", text: "Competitor post n1" });
  });

  it("returns each outside post's author and whole caption by evidence id, and nothing for the client's own evidence", () => {
    const outside = outsideSources(items, inputs, competitors);
    expect(outside.map((o) => [o.id, o.kind, o.author])).toEqual(items.filter((i) => i.kind === "competitor" || i.kind === "trend").map((i) => [i.id, i.kind, i.kind === "trend" ? (i.company ?? "") : i.company]));
    const n1 = outside.find((o) => o.id === "N1")!;
    // The whole caption, not the 220 characters the item keeps.
    expect(n1.text).toBe(inputs[0].text);
    expect(n1.text.length).toBeGreaterThan(items.find((i) => i.id === "N1")!.text.length);
    expect(n1.text.endsWith("The end of the caption.")).toBe(true);
    expect(outside.find((o) => o.id === "C1")).toMatchObject({ kind: "competitor", text: competitors[0].post.text, author: competitors[0].post.company });
    expect(outsideSources([{ id: "P1", kind: "own", text: "x" }, { id: "T1", kind: "topic", text: "y" }, { id: "N9", kind: "trend", text: "z", link: "https://t/unknown" }, { id: "C9", kind: "competitor", text: "w" }], inputs, competitors)).toEqual([]);
  });
});
