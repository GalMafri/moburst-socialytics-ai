// QA 2 Dec 2026, C2-02: the weekly plan follows the strategy's posts a week on average. resolveRhythm turns each
// platform's rate into a week's count with postsInWeek, which spreads the fractional part of every rate over the
// weeks by a fixed rule; a weekly habit (0.75 a week or more) still posts at least once every week (19 Oct rule).
// A strategy of LinkedIn 2.6, Instagram 0.9 and Facebook 0.9 plans LinkedIn 2 or 3 a week (2.6 on average) and
// Instagram and Facebook once every week: about 36.8 feed posts in 8 weeks, never 5 every week (40). Stories are
// planned on top and are not part of this count.
import { expect, it } from "vitest";
import { resolveRhythm, type RhythmInput } from "../../../functions/_shared/calendar/evidence";

const strategy = [
  { platform: "LinkedIn", state: "new", perWeek: 2.6 },
  { platform: "Instagram", state: "new", perWeek: 0.9 },
  { platform: "Facebook", state: "new", perWeek: 0.9 },
];
const input = (monday: string): RhythmInput => ({
  own: [], primaryPlatforms: [], competitors: { weeks: 1, posts: [] }, allTracked: {}, setting: null, strategy,
  monday, now: new Date("2026-11-30T12:00:00Z"), timeZone: "America/New_York",
});
const MONDAYS = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"];

it("plans the strategy's pace over two months, the weekly habits at least once a week, not 5 every week", () => {
  const weeks = MONDAYS.map((m) => resolveRhythm(input(m)).applied);
  const total = weeks.map((w) => w.reduce((s, l) => s + l.perWeek, 0)).reduce((a, b) => a + b, 0);
  // 8 x (2.6 + 1 + 1) = 36.8.
  expect(Math.abs(total - 36.8)).toBeLessThan(1);
  expect(total).toBeLessThan(40);
  const linkedIn = weeks.map((w) => w.find((l) => l.platform === "LinkedIn")!.perWeek);
  expect(new Set(linkedIn)).toEqual(new Set([2, 3]));
  for (const w of weeks) expect(w.filter((l) => l.platform !== "LinkedIn").map((l) => l.perWeek)).toEqual([1, 1]);
});

it("keeps a weekly habit of 0.88 every week beside a 2.6 rate: about 3.6 a week, never 4 every week", () => {
  const strategyOf = [{ platform: "LinkedIn", state: "new", perWeek: 2.6 }, { platform: "Instagram", state: "new", perWeek: 0.88 }];
  const totals = MONDAYS.map((m) => resolveRhythm({ ...input(m), strategy: strategyOf }).applied.reduce((s, l) => s + l.perWeek, 0));
  expect(totals.every((t) => t === 3 || t === 4)).toBe(true);
  const average = totals.reduce((a, b) => a + b, 0) / totals.length;
  expect(average).toBeGreaterThan(3.4);
  expect(average).toBeLessThan(3.8);
});
