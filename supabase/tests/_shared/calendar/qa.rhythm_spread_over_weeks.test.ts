// QA 2 Dec 2026, C2-02: the weekly plan follows the strategy's posts a week on average. resolveRhythm turns each
// platform's rate into a week's count with postsInWeek, which spreads the fractional part of every rate over the
// weeks by a fixed rule: a strategy of LinkedIn 2.6, Instagram 0.9 and Facebook 0.9 (4.4 a week) plans about 35
// feed posts in 8 weeks, never 5 every week. Stories are planned on top and are not part of this count.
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

it("plans about the strategy's 4.4 posts a week over two months, not 5 every week", () => {
  const total = MONDAYS.map((m) => resolveRhythm(input(m)).applied.reduce((s, l) => s + l.perWeek, 0)).reduce((a, b) => a + b, 0);
  // About 8 x 4.4 = 35.2.
  expect(Math.abs(total - 35.2)).toBeLessThanOrEqual(1.5);
});
