// QA 2 Dec 2026, new platform pace (owner decision, 2 Dec): a platform the content strategy marks new gets a real
// target and is planned. Moburst's strategy launches YouTube (state new, cadence 1.19 a week from every tracked
// company's pace, no posts and no handle yet) beside LinkedIn, Facebook and Instagram, which it posts on now. The
// weekly plan reads the stored platforms as they are (no rewrite of the strategy): YouTube is planned at its
// strategy pace, spread over the weeks with postsInWeek, unless staff's posts-per-week setting names it with 0.
// A YouTube post is a clip: a still the planner writes for it is stored as a video, and the planner is told so.
import { describe, expect, it } from "vitest";
import { postsInWeek, resolveRhythm, type RhythmInput } from "../../../functions/_shared/calendar/evidence";
import { plannedPlatforms, teamNotNow } from "../../../functions/_shared/strategy/platforms";
import { parseWeekPlan, weekPrompt, type WeekContext } from "../../../functions/_shared/calendar/weekPlan";

// content_strategies.platforms as Moburst's strategy stores it (the parts the plan reads).
const STORED = [
  { platform: "LinkedIn", key: "linkedin", state: "posting", cadence: { per_week: 2.75, source: "published_8w" } },
  { platform: "Facebook", key: "facebook", state: "posting", cadence: { per_week: 1, source: "published_8w" } },
  { platform: "Instagram", key: "instagram", state: "posting", cadence: { per_week: 1, source: "published_8w" } },
  { platform: "YouTube", key: "youtube", state: "new", handle: null, cadence: { per_week: 1.19, source: "all_tracked" } },
  { platform: "TikTok", key: "tiktok", state: "not_now", cadence: null },
];
// The team's not now list, as Moburst's people wrote it.
const EDITS = [{ section_key: "not_now", text: "TikTok: We put short video into LinkedIn and YouTube first.\nX: Moburst does not use X.", value: null }];
const MONDAYS = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"];

const input = (monday: string, setting: Record<string, unknown> | null = null): RhythmInput => ({
  own: [], primaryPlatforms: ["Instagram", "Facebook", "LinkedIn"], competitors: { weeks: 1, posts: [] }, allTracked: {}, setting,
  strategy: plannedPlatforms(STORED, teamNotNow(EDITS, {})), monday, now: new Date("2026-12-02T12:00:00Z"), timeZone: "Asia/Jerusalem",
});

describe("a platform the strategy launches", () => {
  it("is planned every week at its strategy pace, read from the stored platforms as they are", () => {
    for (const monday of MONDAYS) {
      const youTube = resolveRhythm(input(monday)).applied.find((l) => l.platform === "YouTube");
      expect(youTube).toMatchObject({ source: "strategy", average: 1.19, perWeek: postsInWeek(1.19, monday) });
      expect(youTube!.perWeek).toBeGreaterThanOrEqual(1);
    }
    const weeks = MONDAYS.map((m) => resolveRhythm(input(m)).applied.find((l) => l.platform === "YouTube")!.perWeek);
    // 8 weeks at 1.19 a week: about 9.5 posts, spread over the weeks.
    expect(weeks.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(9);
    expect(weeks.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(10);
  });

  it("is left out when staff's posts-per-week setting names it with 0, and a not now platform stays out", () => {
    const r = resolveRhythm(input("2026-12-14", { YouTube: 0 }));
    expect(r.applied.map((l) => l.platform)).not.toContain("YouTube");
    expect(resolveRhythm(input("2026-12-14")).applied.map((l) => l.platform)).not.toContain("TikTok");
  });
});

const CTX: WeekContext = {
  brand: "Moburst", voiceBlock: "", pillars: [], market: [], languages: [], monday: "2026-12-14", firstDate: "2026-12-14",
  rhythm: [
    { platform: "LinkedIn", perWeek: 3, days: ["Monday"], time: "12:00", average: 2.75, source: "published_8w" },
    { platform: "YouTube", perWeek: 2, days: [], time: null, average: 1.19, source: "strategy" },
  ],
  evidence: [], avoid: [], competitiveBrief: "", existing: [], recent: [], thin: [], canFilm: false, hashtags: {},
};
const post = (over: Record<string, unknown>) => ({ date: "2026-12-15", platform: "YouTube", format: "image", posting_time: "12:00", copy: "Copy", reason_type: "performance", evidence_ids: [], fit: "", test: false, ...over });

describe("the formats a YouTube post takes", () => {
  it("stores a still the planner wrote for YouTube as a video, and keeps a Short tall", () => {
    const text = JSON.stringify({ posts: [post({ format: "Single image" }), post({ format: "Short", date: "2026-12-16" })] });
    expect(parseWeekPlan(text, CTX).map((p) => p.format)).toEqual(["video", "short video"]);
    // Other platforms keep the kind the planner wrote.
    expect(parseWeekPlan(JSON.stringify({ posts: [post({ platform: "LinkedIn", format: "image" })] }), CTX).map((p) => p.format)).toEqual(["image"]);
  });

  it("tells the planner a YouTube post is a video", () => {
    const p = weekPrompt(CTX);
    expect(p).toContain("- YouTube: 2 posts, video or short video only");
    // A platform that takes every kind is told nothing more.
    expect(p).toContain("- LinkedIn: 3 posts, on different days, most often Monday around 12:00");
  });
});
