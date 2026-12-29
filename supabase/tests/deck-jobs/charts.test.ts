// @vitest-environment node
// The deck's charts as SVG: the department's color for the brand, every bar with its figure, the brand never left out,
// names never cut in the mix, nothing outside the picture, and no chart when there is nothing to draw.
import { describe, expect, it } from "vitest";
import { ACCENT, mixChart, OTHERS, periodChart, RANKED_ROWS, rankedChart, rankedRows, short } from "../../functions/deck-jobs/deck/charts";
import { measure } from "./deckHarness";

const texts = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
const bars = (svg: string, fill: string) => [...svg.matchAll(new RegExp(`<rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)" height="([\\d.]+)" rx="4" fill="${fill}"`, "g"))].map((m) => m.slice(1).map(Number));
const inside = (svg: string) => { for (const f of [...Object.values(ACCENT), OTHERS]) for (const [x, y, w, h] of bars(svg, f)) { expect(x).toBeGreaterThanOrEqual(0); expect(x + w).toBeLessThanOrEqual(992.1); expect(y).toBeGreaterThanOrEqual(0); expect(y + h).toBeLessThanOrEqual(352.1); } };

describe("the ranked chart", () => {
  const row = (name: string, value: number, brand = false) => ({ name, value, brand });
  it("ranks two measures side by side, the brand in the department's color", () => {
    const c = rankedChart("strategy", [{ title: "Posts a week", rows: [row("Acme", 2.4, true), row("BenchApp", 4.67)] }, { title: "Rate", rows: [row("Acme", 0.0123, true)], show: (v) => `${(v * 100).toFixed(2)}%` }], measure)!;
    expect(texts(c.svg)).toEqual(["Posts a week", "BenchApp", "4.7", "Acme", "2.4", "Rate", "Acme", "1.23%"]);
    expect(bars(c.svg, ACCENT.strategy)).toHaveLength(2);
    expect(bars(c.svg, OTHERS)).toHaveLength(1);
    inside(c.svg);
  });
  it("keeps the brand among the rows it has room for", () => {
    const many = [...Array.from({ length: 10 }, (_, i) => row(`Brand ${i}`, 100 - i)), row("Acme", 1, true)];
    expect(rankedRows(many)).toHaveLength(RANKED_ROWS);
    expect(rankedRows(many).at(-1)!.name).toBe("Acme");
    inside(rankedChart("organic", [{ title: "Followers", rows: many }], measure)!.svg);
  });
  // The first live decks (29 Dec 2026) cut the client's own name to "Kitcaster by Mob…" beside half-empty bars.
  it("gives the names the room they need before the bars, and cuts only one no chart could hold", () => {
    const pair = (name: string) => rankedChart("organic", [{ title: "a", rows: [row(name, 5, true), row("Interview Connections", 9)] }, { title: "b", rows: [row(name, 1, true)] }], measure)!.svg;
    expect(texts(pair("Kitcaster by Moburst"))).toEqual(expect.arrayContaining(["Kitcaster by Moburst", "Interview Connections"]));
    inside(pair("Kitcaster by Moburst"));
    const long = pair("The Very Long Brand Name Company of North America");
    expect(texts(long).some((t) => t.endsWith("…"))).toBe(true);
    inside(long);
  });
  it("is not drawn with nothing to rank", () => {
    expect(rankedChart("organic", [{ title: "x", rows: [] }, { title: "y", rows: [row("Acme", 0, true)] }], measure)).toBeNull();
  });
});

describe("the period chart", () => {
  it("sets each figure against the period before, and leaves out a figure with neither", () => {
    const c = periodChart("organic", [{ name: "Impressions", current: 12_400, previous: 9_800 }, { name: "Shares", current: 0, previous: 0 }, { name: "Comments", current: 7, previous: null }])!;
    expect(texts(c.svg)).toEqual(["This period", "Previous period", "Impressions", "12.4K", "9,800", "Comments", "7"]);
    inside(c.svg);
    expect(periodChart("organic", [])).toBeNull();
  });
});

describe("the pillar mix", () => {
  // Moburst's deck of 8 Nov 2026 cut five long pillar names to "Moburst - Service Spotlig…" and set them edge to edge.
  it("wraps a long pillar name within its column, never cutting it, and keeps the bars inside", () => {
    const names = ["Service Spotlight & Company Impact", "Innovation in Execution, AI & Technology", "Victory Vault, Case Studies & Wins", "Visionary Voices, Thought Leadership", "Inside the Company, Culture & Careers"];
    const c = mixChart("strategy", names.map((name, i) => ({ name, current: [23, 18, 10, 41, 5][i], planned: [20, 20, 20, 35, 5][i] })), measure)!;
    expect(c.svg).not.toContain("…");
    const labels = [...c.svg.matchAll(/<text[^>]*font-weight="500"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    expect(labels.join(" ").split(" ")).toEqual(names.join(" ").split(" "));
    for (const l of labels) expect(measure(l, 9, "Medium")).toBeLessThanOrEqual(496 / 5 - 10);
    inside(c.svg);
  });
  it("shows the planned shares alone when no posts are behind it", () => {
    const c = mixChart("strategy", [{ name: "Captain Life", current: null, planned: 100 }], measure)!;
    expect(c.svg).not.toContain("Last 8 weeks");
    expect(c.svg).toContain("100%");
    expect(mixChart("strategy", [], measure)).toBeNull();
  });
});

it("writes figures short", () => {
  expect([short(4.666), short(42), short(1_234), short(12_400), short(1_250_000), short(NaN)]).toEqual(["4.7", "42", "1,234", "12.4K", "1.3M", "0"]);
});
