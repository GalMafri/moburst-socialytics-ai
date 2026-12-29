// A week that shares Facebook and Instagram posts (spec: docs/superpowers/specs/
// 2026-12-29-shared-post-and-reference-choice-design.md, part B).
import { describe, expect, it } from "vitest";
import type { RhythmLine } from "../../../functions/_shared/calendar/evidence";
import { markShared, shareRhythm } from "../../../functions/_shared/calendar/sharePlan";
import { parseWeekPlan, spreadDays, withStories, type PlannedPost } from "../../../functions/_shared/calendar/weekPlan";

const line = (platform: string, perWeek: number, over: Partial<RhythmLine> = {}): RhythmLine => ({ platform, perWeek, days: [], time: null, average: perWeek, source: "published_8w", ...over });
const post = (platform: string, over: Partial<PlannedPost> = {}): PlannedPost => ({
  post_date: "2027-01-04", platform, format: "image", posting_time: null, pillar: null, copy: "Copy.", hashtags: [], cta: null, visual_direction: null, reasons: [], source: "plan", ...over,
});
const week = { monday: "2027-01-04", firstDate: "2027-01-04", evidence: [] };
const reply = (posts: Array<[string, string]>) => JSON.stringify({ posts: posts.map(([date, platform], i) => ({ date, platform, copy: `Post ${i}.`, evidence_ids: [] })) });

describe("the rhythm of a shared week", () => {
  it("is one Instagram line with as many posts as the busier of the two, other platforms as they were", () => {
    const shared = shareRhythm([line("Facebook", 4, { days: ["Friday"] }), line("LinkedIn", 2), line("Instagram", 3, { days: ["Monday"], time: "17:00" })]);
    expect(shared).toEqual([line("LinkedIn", 2), line("Instagram", 4, { days: ["Monday"], time: "17:00", average: 3, also: "Facebook" })]);
  });

  it("leaves a week with only one of them as it is", () => {
    const only = [line("Instagram", 3), line("LinkedIn", 2)];
    expect(shareRhythm(only)).toEqual(only);
    expect(shareRhythm([line("Facebook", 1)])).toEqual([line("Facebook", 1)]);
  });
});

describe("the posts of a shared week", () => {
  const rhythm = shareRhythm([line("Instagram", 2), line("Facebook", 2), line("LinkedIn", 1)]);

  it("marks its Instagram posts for Facebook too, and nothing else", () => {
    expect(markShared([post("Instagram"), post("LinkedIn")], rhythm).map((p) => p.also_on)).toEqual(["Facebook", undefined]);
    const each = [post("Instagram"), post("Facebook")];
    expect(markShared(each, [line("Instagram", 1), line("Facebook", 1)])).toBe(each);
  });

  it("keeps their Stories on Instagram", () => {
    const rows = withStories(markShared([post("Instagram")], rhythm), 1, { type: "story", label: "One Story with each Instagram post." } as never);
    expect(rows.map((r) => [r.format, r.also_on])).toEqual([["image", "Facebook"], ["Story", undefined]]);
  });
});

describe("a shared post already on the calendar", () => {
  const existing = [{ date: "2027-01-05", platform: "Facebook", also: "Instagram", copy: "Made by a person." }];

  it("counts toward both platforms' posts", () => {
    const c = { ...week, rhythm: [line("Instagram", 1), line("Facebook", 2)], existing };
    expect(parseWeekPlan(reply([["2027-01-06", "Instagram"], ["2027-01-07", "Facebook"], ["2027-01-08", "Facebook"]]), c).map((p) => p.platform)).toEqual(["Facebook"]);
  });

  it("takes its day on both, as one post of that day", () => {
    const c = { ...week, rhythm: [line("Instagram", 2), line("LinkedIn", 1)], existing };
    // Six more posts fill the other days, one each.
    const full = { ...c, existing: [...existing, ...["04", "06", "07", "08", "09", "10"].map((d) => ({ date: `2027-01-${d}`, platform: "X", copy: "x" }))] };
    const day = (platform: string) => spreadDays([post(platform, { post_date: "2027-01-05" })], full)[0].post_date;
    // The shared post took one place of its day, not two, so another platform's post fits beside it.
    expect(day("LinkedIn")).toBe("2027-01-05");
    // Instagram has its post that day already, so a new Instagram post moves.
    expect(day("Instagram")).not.toBe("2027-01-05");
  });
});
