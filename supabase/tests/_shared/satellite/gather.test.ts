import { describe, expect, it, vi } from "vitest";
import { satelliteGather, type GatherDeps } from "../../../functions/_shared/satellite/gather";
import type { SatelliteArticle } from "../../../functions/_shared/satellite/satellitesApi";
import { fakeDb } from "../../support/dbFake";

const NOW = new Date("2026-12-09T07:30:00Z");
const CLIENT = { id: "sat-1", name: "Pet News Daily", satellite_site_id: 42 };
const art = (id: number, createdDay: string): SatelliteArticle => ({
  article_id: id, title: `Title ${id}`, slug: `slug-${id}`, canonical_url: `https://news.example.com/slug-${id}/`, category: "Pets",
  created_at: `${createdDay}T10:00:00Z`, published_at: `${createdDay}T11:00:00Z`, wp_post_id: id * 10,
});

function db(site: Record<string, unknown>, used: unknown[] = [], caps: Record<string, number> | null = null) {
  return fakeDb((call) => {
    if (call.table === "satellite_sites") return { data: site };
    if (call.table === "calendar_posts") return { data: used };
    if (call.table === "app_settings") return { data: caps ? { value: JSON.stringify(caps) } : null };
    return { data: null };
  });
}

function deps(over: Partial<GatherDeps> = {}): GatherDeps {
  return {
    recentArticles: vi.fn(async () => [art(1, "2026-12-08"), art(2, "2026-12-07"), art(3, "2026-12-06"), art(4, "2026-12-05"), art(5, "2026-12-04")]),
    sessionsByPath: vi.fn(async () => new Map([["/slug-5/", 50]])),
    readWpPost: vi.fn(async (_d: string, id: number) => ({ excerpt: `Excerpt ${id}`, text: `Body ${id}`, featuredMediaId: null })),
    featuredImageUrl: vi.fn(async () => null),
    ...over,
  };
}

describe("satelliteGather", () => {
  it("gives each platform posts_per_week posts when there are enough articles", async () => {
    const { db: admin, calls } = db({ domain: "news.example.com", platforms: ["Instagram", "Facebook"], posts_per_week: 3 }, [{ raw: { article: { article_id: 1, title: "Title 1" } } }]);
    const d = deps();
    const g = await satelliteGather(admin, CLIENT, NOW, { week: "2026-12-14" }, d);
    expect(g.rhythm).toEqual([
      { platform: "Instagram", perWeek: 3, days: [], time: null, average: 3, source: "setting" },
      { platform: "Facebook", perWeek: 3, days: [], time: null, average: 3, source: "setting" },
    ]);
    // Article 1 was used; 5 has the most traffic, then the freshest.
    expect(g.evidence.map((e) => [e.id, e.articleId, e.title, e.link])).toEqual([
      ["A1", 5, "Title 5", "https://news.example.com/slug-5/"],
      ["A2", 2, "Title 2", "https://news.example.com/slug-2/"],
      ["A3", 3, "Title 3", "https://news.example.com/slug-3/"],
    ]);
    expect(g.avoid).toEqual(["Title 1"]);
    // Articles of the last 30 days, sessions of the 14 days before today.
    expect(d.recentArticles).toHaveBeenCalledWith("news.example.com", "2026-11-09");
    expect(d.sessionsByPath).toHaveBeenCalledWith("news.example.com", "2026-11-25", "2026-12-08");
    expect(calls[0].table).toBe("satellite_sites");
    // Nothing social is read or carried.
    expect(g).toMatchObject({ own: [], learnedRhythm: [], thin: [], outside: [], examples: {}, stories: { stories: 0, average: 0, perWeek: 0 } });
  });

  it("gives fewer when fewer articles can be read", async () => {
    const { db: admin } = db({ domain: "news.example.com", platforms: ["Instagram"], posts_per_week: 3 });
    // Only two of the five articles can be read from WordPress.
    const d = deps({ readWpPost: vi.fn(async (_d: string, id: number) => (id === 20 || id === 40 ? { excerpt: "", text: `Body ${id}`, featuredMediaId: null } : null)) });
    const g = await satelliteGather(admin, CLIENT, NOW, { week: "2026-12-14" }, d);
    expect(g.rhythm).toEqual([{ platform: "Instagram", perWeek: 2, days: [], time: null, average: 2, source: "setting" }]);
    expect(g.evidence.map((e) => e.articleId)).toEqual([2, 4]);
  });

  it("plans nothing when no article can be read", async () => {
    const { db: admin } = db({ domain: "news.example.com", platforms: ["Instagram"], posts_per_week: 3 });
    const g = await satelliteGather(admin, CLIENT, NOW, { week: "2026-12-14" }, deps({ recentArticles: vi.fn(async () => []) }));
    expect(g.evidence).toEqual([]);
    expect(g.rhythm.map((r) => [r.platform, r.perWeek])).toEqual([["Instagram", 0]]);
  });

  it("holds a site linked before the caps were lowered to the caps as they are now", async () => {
    // Linked at 3 posts a week on three platforms; the caps are now 2 posts a week and 2 platforms.
    const { db: admin, calls } = db({ domain: "news.example.com", platforms: ["Instagram", "Facebook", "LinkedIn"], posts_per_week: 3 }, [], { sites: 10, posts_per_week: 2, platforms: 2 });
    const d = deps();
    const g = await satelliteGather(admin, CLIENT, NOW, { week: "2026-12-14" }, d);
    expect(g.rhythm.map((r) => [r.platform, r.perWeek])).toEqual([["Instagram", 2], ["Facebook", 2]]);
    expect(g.evidence).toHaveLength(2);
    expect(calls.some((c) => c.table === "app_settings")).toBe(true);

    // Caps above the site's own settings leave them as they are.
    const { db: roomy } = db({ domain: "news.example.com", platforms: ["Instagram", "Facebook", "LinkedIn"], posts_per_week: 3 }, [], { sites: 10, posts_per_week: 5, platforms: 4 });
    const wide = await satelliteGather(roomy, CLIENT, NOW, { week: "2026-12-14" }, deps());
    expect(wide.rhythm.map((r) => [r.platform, r.perWeek])).toEqual([["Instagram", 3], ["Facebook", 3], ["LinkedIn", 3]]);
  });

  it("reads no article for a site with no platforms", async () => {
    const { db: admin } = db({ domain: "news.example.com", platforms: [], posts_per_week: 3 });
    const d = deps();
    const g = await satelliteGather(admin, CLIENT, NOW, { week: "2026-12-14" }, d);
    expect(g.rhythm).toEqual([]);
    expect(g.evidence).toEqual([]);
    expect(d.recentArticles).not.toHaveBeenCalled();
  });
});
