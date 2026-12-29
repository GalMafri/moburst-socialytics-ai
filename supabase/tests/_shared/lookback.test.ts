import { describe, expect, it } from "vitest";
import { LOOKBACK_MONTHS, lookbackDays, spreadOver } from "../../functions/_shared/lookback";

// How far back past posts count, per client (Social AI sync, 23 Dec 2026): 1, 2, 3, 6 or 12 months, 3 to start.
const NOW = new Date("2026-12-29T10:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

describe("how far back past posts count", () => {
  it("is 1, 2, 3, 6 or 12 months, and today's 90 days for anything else", () => {
    expect(LOOKBACK_MONTHS.map(lookbackDays)).toEqual([30, 60, 90, 180, 365]);
    for (const other of [undefined, null, 0, 4, 24, "x"]) expect(lookbackDays(other)).toBe(90);
    expect(lookbackDays("6")).toBe(180);
  });
});

describe("posts spread over the period", () => {
  const post = (days: number) => ({ days, at: ago(days) });
  const take = (days: number[], n: number, period: number) => spreadOver(days.map(post), (p) => p.at, { now: NOW, days: period, take: n }).map((p) => p.days);

  it("takes them from the whole period, not only the busiest or newest part of it", () => {
    // Twenty posts this month and one in each of three older months.
    const busy = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(take([...busy, 100, 200, 300], 4, 365).sort((a, b) => a - b)).toEqual([1, 100, 200, 300]);
  });
  it("fills up from the parts that have more when some have none, in the order given", () => {
    expect(take([1, 2, 3, 300], 3, 360)).toEqual([1, 300, 2]);
  });
  it("answers every post when there are no more than asked for, and none for none", () => {
    expect(take([5, 40], 25, 90).sort((a, b) => a - b)).toEqual([5, 40]);
    expect(take([], 25, 90)).toEqual([]);
  });
  it("still counts a post dated a little ahead of now or on the period's first day", () => {
    expect(take([-0.1, 90], 2, 90)).toEqual([-0.1, 90]);
  });
});
