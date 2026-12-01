// @vitest-environment node
// Brand new or set up, decided from data (spec: docs/superpowers/specs/2026-
// 11-02-content-strategy-tab-design.md): each platform's state from the
// client's own posts, its chosen platforms, its Sprout accounts and the trend
// profile; cadence from the calendar's own rhythm and its fallbacks; and the
// baselines a strategy's targets are stated against.
import { describe, expect, it } from "vitest";
import { baselineOf, notNowKeys, notNowPlatforms, notNowReasons, plannedPlatforms, platformKey, platformSectionKey, platformStates, teamCalls, teamNotNow, withoutNotNow, withTeamNotNow, type PlatformInput } from "../../../functions/_shared/strategy/platforms";
import type { OwnPost, RhythmLine } from "../../../functions/_shared/calendar/evidence";

const NOW = new Date("2026-11-02T10:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const post = (platform: string, days: number, over: Partial<OwnPost> = {}): OwnPost => ({
  id: `${platform}-${days}-${Math.random()}`, platform, format: "image", publishedAt: ago(days), text: "A post", link: null, impressions: null, engagement: 10, ...over,
});
const line = (platform: string, average: number, source: RhythmLine["source"] = "published_8w", perWeek = Math.round(average)): RhythmLine =>
  ({ platform, perWeek, days: [], time: null, average, source });

const input = (over: Partial<PlatformInput> = {}): PlatformInput => ({
  own: [], now: NOW, primary: [], primarySet: true, accounts: [], profile: [], rhythm: [],
  rates: { competitors: {}, allTracked: {} }, ...over,
});

describe("each platform's state, from data", () => {
  it("is posting now where the client published in the last 90 days, by its own posts", () => {
    const { platforms } = platformStates(input({ own: [post("Instagram", 3), post("Instagram", 40), post("Facebook", 80)], primary: ["Instagram", "Facebook"] }));
    expect(platforms.map((p) => [p.platform, p.state])).toEqual([["Instagram", "posting"], ["Facebook", "posting"]]);
  });

  it("is new for a chosen platform or an active Sprout account with no posts in 90 days, and names a quiet account's handle", () => {
    const { platforms } = platformStates(input({
      own: [post("Instagram", 5)],
      primary: ["Instagram", "TikTok"],
      accounts: [{ network_type: "linkedin_company", native_name: "moburst" }, { network_type: "fb_instagram_account", native_name: "moburst.agency" }],
    }));
    expect(platforms.map((p) => [p.platform, p.state, p.handle])).toEqual([
      ["Instagram", "posting", "moburst.agency"],
      ["TikTok", "new", null],
      ["LinkedIn", "new", "moburst"],
    ]);
    // A post older than 90 days does not make a platform posting now.
    const quiet = platformStates(input({ own: [post("TikTok", 120)], primary: ["TikTok"] })).platforms;
    expect(quiet.map((p) => p.state)).toEqual(["new"]);
  });

  it("offers the trend profile's other platforms as candidates, with the profile's reason", () => {
    const { platforms } = platformStates(input({
      own: [post("Instagram", 5)], primary: ["Instagram"],
      profile: [{ platform: "instagram", reason: "primary" }, { platform: "pinterest", reason: "Recipe searches start there." }],
    }));
    expect(platforms.map((p) => [p.platform, p.state, p.profile_reason])).toEqual([["Instagram", "posting", "primary"], ["Pinterest", "candidate", "Recipe searches start there."]]);
  });

  it("gives a client with nothing the profile's whole list, since platforms nobody chose are no choice", () => {
    const { platforms } = platformStates(input({
      primary: ["Instagram", "TikTok", "Facebook", "LinkedIn"], primarySet: false,
      profile: [{ platform: "tiktok", reason: "a" }, { platform: "instagram", reason: "b" }, { platform: "youtube", reason: "c" }],
    }));
    expect(platforms.map((p) => [p.platform, p.state])).toEqual([["TikTok", "candidate"], ["Instagram", "candidate"], ["YouTube", "candidate"]]);
  });

  it("names platforms one way whatever the source wrote", () => {
    const { platforms } = platformStates(input({ primary: ["Twitter/X"], accounts: [{ network_type: "twitter", native_name: "brand" }] }));
    expect(platforms).toHaveLength(1);
    expect(platforms[0]).toMatchObject({ platform: "X", key: "x", state: "new", handle: "brand" });
    expect(platformKey("YouTube")).toBe("youtube");
    expect(platformSectionKey("Twitter/X", "posting")).toBe("platform:x:posting");
  });
});

describe("cadence", () => {
  it("is the calendar's own rhythm wherever the calendar has a line, a setting as set", () => {
    const { platforms } = platformStates(input({
      own: [post("Instagram", 5), post("Facebook", 6)], primary: ["Instagram", "Facebook"],
      rhythm: [line("Instagram", 2.4), line("Facebook", 1, "setting", 3)],
    }));
    expect(platforms.map((p) => [p.platform, p.cadence])).toEqual([
      ["Instagram", { per_week: 2.4, source: "published_8w" }],
      ["Facebook", { per_week: 3, source: "setting" }],
    ]);
  });

  it("is a new platform's tracked competitors' median, else every tracked company's, else none", () => {
    const rates = { competitors: { TikTok: 3.5 }, allTracked: { TikTok: 2, LinkedIn: 1.25 } };
    const { platforms } = platformStates(input({ primary: ["TikTok", "LinkedIn", "Threads"], rates }));
    expect(platforms.map((p) => [p.platform, p.cadence])).toEqual([
      ["TikTok", { per_week: 3.5, source: "competitors" }],
      ["LinkedIn", { per_week: 1.25, source: "all_tracked" }],
      ["Threads", null],
    ]);
  });

  it("asks for every tracked company's rates only when a platform needs them", () => {
    expect(platformStates(input({ primary: ["TikTok"], rates: { competitors: { TikTok: 2 }, allTracked: null } })).needsAllTracked).toBe(false);
    expect(platformStates(input({ primary: ["TikTok"], rates: { competitors: {}, allTracked: null } })).needsAllTracked).toBe(true);
  });
});

describe("baselines", () => {
  it("counts posts per week over 90 days, and median engagement and engagement per impression over settled organic posts", () => {
    const posts = [
      post("Instagram", 1, { engagement: 900, impressions: 1000 }), // not settled: counts toward posts per week only
      post("Instagram", 5, { engagement: 10, impressions: 200 }),
      post("Instagram", 10, { engagement: 30, impressions: 600 }),
      post("Instagram", 20, { engagement: 50, impressions: null }),
      post("Instagram", 30, { engagement: 5000, impressions: 90000, boosted: true }), // paid: left out of the measures
      post("Instagram", 100, { engagement: 1 }), // older than 90 days
      post("Facebook", 5, { engagement: 2 }),
    ];
    expect(baselineOf(posts, "Instagram", NOW)).toEqual({ posts: 5, posts_per_week: 0.39, median_engagement: 30, engagement_rate: 0.05 });
    expect(baselineOf([post("TikTok", 1, { engagement: 4 })], "TikTok", NOW)).toEqual({ posts: 1, posts_per_week: 0.08, median_engagement: null, engagement_rate: null });
  });

  it("is on every posting platform and on no other", () => {
    const { platforms } = platformStates(input({ own: [post("Instagram", 5)], primary: ["Instagram", "TikTok"] }));
    expect(platforms.find((p) => p.platform === "Instagram")?.baseline).toMatchObject({ posts: 1 });
    expect(platforms.find((p) => p.platform === "TikTok")?.baseline).toBeNull();
  });
});

// Lital, 1 Dec 2026: the weekly plan follows the strategy's platform decisions, the team's own not now list included.
describe("the platforms a written strategy plans", () => {
  const written = [
    { platform: "TikTok", state: "posting", cadence: { per_week: 5.91, source: "published_90d" } },
    { platform: "instagram", state: "new", cadence: { per_week: 3, source: "competitors" } },
    { platform: "YouTube", state: "not_now", cadence: null },
  ];

  it("keeps each platform's written state and cadence when the team never edited the not now list", () => {
    expect(plannedPlatforms(written, null)).toEqual([
      { platform: "TikTok", state: "posting", perWeek: 5.91 },
      { platform: "Instagram", state: "new", perWeek: 3 },
      { platform: "YouTube", state: "not_now", perWeek: null },
    ]);
    expect(plannedPlatforms(null, null)).toEqual([]);
  });

  it("follows the team's not now list: a platform it lists is not now, one it took off is new, one only it names is not now", () => {
    const team = { items: [{ platform: "Instagram", reason: "Not yet." }, { platform: "linkedin", reason: "No time." }] };
    expect(plannedPlatforms(written, team)).toEqual([
      { platform: "TikTok", state: "posting", perWeek: 5.91 },
      { platform: "Instagram", state: "not_now", perWeek: 3 },
      { platform: "YouTube", state: "new", perWeek: null },
      { platform: "LinkedIn", state: "not_now", perWeek: null },
    ]);
  });

  it("reads the not now list as fields or as a 2 Nov text", () => {
    expect(notNowPlatforms({ items: [{ platform: "youtube", reason: "Costly." }, { platform: "" }] })).toEqual(["YouTube"]);
    expect(notNowPlatforms("YouTube: costly.\n- Pinterest: later")).toEqual(["YouTube", "Pinterest"]);
    expect(notNowPlatforms(null)).toEqual([]);
  });
});

// Lital, 1 Dec 2026: Moburst has an X account connected in Sprout but does not use X. The team's not now list wins over the data, for every reader.
describe("the team's not now list", () => {
  const MOBURST_TEAM = "TikTok: We put short video into LinkedIn and YouTube first, where our expert and webinar content already lives.\nX: Moburst does not use X.";
  const written = [
    { platform: "LinkedIn", key: "linkedin", state: "posting", reason: null, cadence: { per_week: 3, source: "published_8w" } },
    { platform: "X", key: "x", state: "new", reason: null, cadence: { per_week: 2, source: "competitors" } },
    { platform: "Pinterest", key: "pinterest", state: "not_now", reason: "Not where buyers are.", cadence: null },
  ];

  it("reads each platform with its reason, as fields or as text", () => {
    expect([...notNowReasons(MOBURST_TEAM)]).toEqual([
      ["TikTok", "We put short video into LinkedIn and YouTube first, where our expert and webinar content already lives."],
      ["X", "Moburst does not use X."],
    ]);
    expect([...notNowReasons({ items: [{ platform: "twitter", reason: "Not used." }, { platform: "" }] })]).toEqual([["X", "Not used."]]);
    expect([...notNowReasons("- YouTube")]).toEqual([["YouTube", ""]]);
  });

  it("is the person's version as every reader shows it, or null when nobody edited it or it has no lines", () => {
    expect(teamNotNow([{ section_key: "not_now", text: MOBURST_TEAM, value: null }], {})).toBe(MOBURST_TEAM);
    const fields = { items: [{ platform: "X", reason: "Not used." }] };
    expect(teamNotNow([{ section_key: "goals", text: "x" }, { section_key: "not_now", text: "ignored", value: fields }], { not_now: { items: [] } })).toEqual(fields);
    expect(teamNotNow([{ section_key: "goals", text: "x" }], {})).toBeNull();
    expect(teamNotNow([{ section_key: "not_now", text: "  ", value: null }], {})).toBeNull();
    expect(teamNotNow(null, null)).toBeNull();
  });

  it("makes a stored platform the team lists not now with the team's reason, brings back one it took off, and adds one only it names", () => {
    const shown = withTeamNotNow<typeof written[number]>(written, MOBURST_TEAM);
    expect(shown.map((p) => [p.platform, p.state, p.reason])).toEqual([
      ["LinkedIn", "posting", null],
      ["X", "not_now", "Moburst does not use X."],
      ["Pinterest", "new", "Not where buyers are."],
      ["TikTok", "not_now", "We put short video into LinkedIn and YouTube first, where our expert and webinar content already lives."],
    ]);
    expect(shown[3]).toMatchObject({ key: "tiktok", handle: null, cadence: null });
    expect([...notNowKeys(shown)]).toEqual(["x", "tiktok"]);
    // Without a team list the stored states stand.
    expect(withTeamNotNow(written, null)).toEqual(written);
  });

  it("brings X back as new the moment the team takes it off the list", () => {
    const shown = withTeamNotNow<typeof written[number]>(written, "TikTok: Later.");
    expect(shown.find((p) => p.platform === "X")).toMatchObject({ state: "new" });
  });

  it("gives the writer the team's calls: its list with reasons, and the written not now platforms it took off", () => {
    const calls = teamCalls(MOBURST_TEAM, written)!;
    expect([...calls.notNow.keys()]).toEqual(["TikTok", "X"]);
    expect(calls.backOn).toEqual(["Pinterest"]);
    expect(teamCalls(null, written)).toBeNull();
  });

  it("wins over the data in the platforms a strategy is written for: an active account the team lists is not now, with its reason and no cadence", () => {
    const team = teamCalls(MOBURST_TEAM, written);
    const { platforms } = platformStates(input({
      own: [post("LinkedIn", 4)],
      accounts: [{ network_type: "linkedin_company", native_name: "moburst" }, { network_type: "twitter", native_name: "moburst" }],
      profile: [{ platform: "TikTok", reason: "Short video." }, { platform: "Pinterest", reason: "Boards." }],
      rates: { competitors: { X: 2, TikTok: 3 }, allTracked: {} },
      team,
    }));
    expect(platforms.map((p) => [p.platform, p.state])).toEqual([["LinkedIn", "posting"], ["X", "not_now"], ["Pinterest", "new"], ["TikTok", "not_now"]]);
    const x = platforms.find((p) => p.platform === "X")!;
    expect(x).toMatchObject({ handle: "moburst", reason: "Moburst does not use X.", cadence: null, baseline: null });
    // With no team list, X is new from its quiet account, as before.
    const before = platformStates(input({ accounts: [{ network_type: "twitter", native_name: "moburst" }], rates: { competitors: { X: 2 }, allTracked: {} } }));
    expect(before.platforms.map((p) => [p.platform, p.state])).toEqual([["X", "new"]]);
    expect(before.platforms[0]).not.toHaveProperty("reason");
  });

  it("leaves goals on a not now platform and a not now platform in the audience's where out of what is shown", () => {
    const notNow = new Set(["x"]);
    const goals = { items: [{ title: "Grow LinkedIn", platform: "LinkedIn" }, { title: "Launch X", platform: "X" }] };
    expect(withoutNotNow("goals", goals, notNow)).toEqual({ items: [{ title: "Grow LinkedIn", platform: "LinkedIn" }] });
    expect(withoutNotNow("audience", { who: "Founders", where: ["LinkedIn", "X"] }, notNow)).toEqual({ who: "Founders", where: ["LinkedIn"] });
    // Nothing to leave out, or no list: the value itself.
    const audience = { who: "Founders", where: ["LinkedIn"] };
    expect(withoutNotNow("audience", audience, notNow)).toBe(audience);
    expect(withoutNotNow("audience", audience, null)).toBe(audience);
    expect(withoutNotNow("positioning", "text", notNow)).toBe("text");
  });

  it("plans the weekly calendar by the same rule", () => {
    expect(plannedPlatforms(written, MOBURST_TEAM).map((p) => [p.platform, p.state])).toEqual([["LinkedIn", "posting"], ["X", "not_now"], ["Pinterest", "new"], ["TikTok", "not_now"]]);
  });
});
