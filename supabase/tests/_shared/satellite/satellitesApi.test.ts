// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SatellitesError, getSite, recentArticles, sessionsByPath } from "../../../functions/_shared/satellite/satellitesApi";

const BASE = "https://satellites.test/api/public/v1";
const env: Record<string, string | undefined> = {};
beforeEach(() => {
  env.SATELLITES_API_URL = `${BASE}/`;
  env.SATELLITES_API_TOKEN = "tok";
  vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const site = { site_id: 24, domain: "news.example.com", site_name: "News Daily", niche: "veterans", brands: ["X"], status: "online", language: "en", content: {} };
const article = (id: number) => ({ site_id: 24, article_id: id, title: `T${id}`, status: "published", wp_post_id: id + 1, slug: `t-${id}`, url: "u", canonical_url: `https://news.example.com/t-${id}/`, published_at: null, created_at: "2026-12-09T15:18:05+00:00", category: null, prompts: ["x"] });

describe("Satellites API reader", () => {
  it("reads one site by id", async () => {
    const f = vi.fn(async () => json({ data: [site], meta: { has_more: false } }));
    const s = await getSite(24, f as unknown as typeof fetch);
    expect(s).toEqual({ site_id: 24, domain: "news.example.com", site_name: "News Daily", niche: "veterans", language: "en", status: "online" });
    expect(f.mock.calls[0][0]).toBe(`${BASE}/sites?site_id=24&limit=1`);
  });

  it("answers null when the site is not there and nulls a missing niche", async () => {
    expect(await getSite(1, (async () => json({ data: [] })) as unknown as typeof fetch)).toBeNull();
    const s = await getSite(24, (async () => json({ data: [{ ...site, niche: undefined, language: null }] })) as unknown as typeof fetch);
    expect(s?.niche).toBeNull();
    expect(s?.language).toBeNull();
  });

  it("sends the token as a bearer", async () => {
    const f = vi.fn(async () => json({ data: [] }));
    await getSite(24, f as unknown as typeof fetch);
    expect((f.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok" });
  });

  it("throws not_configured with no token", async () => {
    env.SATELLITES_API_TOKEN = "";
    const f = vi.fn();
    await expect(getSite(24, f as unknown as typeof fetch)).rejects.toMatchObject({ code: "not_configured" });
    expect(f).not.toHaveBeenCalled();
    env.SATELLITES_API_TOKEN = "tok"; env.SATELLITES_API_URL = undefined;
    await expect(getSite(24, f as unknown as typeof fetch)).rejects.toBeInstanceOf(SatellitesError);
  });

  it("names a network failure unreachable and a non-2xx answer refused with its status", async () => {
    await expect(getSite(24, (async () => { throw new Error("down"); }) as unknown as typeof fetch)).rejects.toMatchObject({ code: "unreachable" });
    await expect(getSite(24, (async () => json({}, 403)) as unknown as typeof fetch)).rejects.toMatchObject({ code: "refused", status: 403, message: expect.stringContaining("403") });
    await expect(getSite(24, (async () => json({}, 503)) as unknown as typeof fetch)).rejects.toMatchObject({ code: "refused", status: 503 });
  });

  it("gives each request 20 seconds, and names an answer that does not come in time unreachable", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const f = vi.fn(async () => json({ data: [] }));
    await getSite(24, f as unknown as typeof fetch);
    expect(timeout).toHaveBeenCalledWith(20_000);
    expect((f.mock.calls[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
    timeout.mockRestore();

    const late = () => new DOMException("The operation timed out.", "TimeoutError");
    await expect(getSite(24, (async () => { throw late(); }) as unknown as typeof fetch))
      .rejects.toMatchObject({ code: "unreachable", message: "The Satellites API did not answer within 20 seconds." });
    // The time runs out while the answer is being read.
    const slowBody = { ok: true, status: 200, json: async () => { throw late(); } } as unknown as Response;
    await expect(getSite(24, (async () => slowBody) as unknown as typeof fetch))
      .rejects.toMatchObject({ code: "unreachable", message: "The Satellites API did not answer within 20 seconds." });
    // A request stopped another way is unreachable too.
    await expect(getSite(24, (async () => { throw new DOMException("stopped", "AbortError"); }) as unknown as typeof fetch)).rejects.toMatchObject({ code: "unreachable" });
  });

  it("pages through articles until has_more is false", async () => {
    const f = vi.fn(async (url: string) => {
      const offset = new URL(url).searchParams.get("offset");
      return offset === "0"
        ? json({ data: [article(1), article(2)], meta: { has_more: true, next_offset: 2 } })
        : json({ data: [article(3)], meta: { has_more: false, next_offset: null } });
    });
    const rows = await recentArticles("news.example.com", "2026-11-01", f as unknown as typeof fetch);
    expect(rows.map((r) => r.article_id)).toEqual([1, 2, 3]);
    expect(rows[0]).toEqual({ article_id: 1, title: "T1", slug: "t-1", canonical_url: "https://news.example.com/t-1/", category: null, created_at: "2026-12-09T15:18:05+00:00", published_at: null, wp_post_id: 2 });
    const q = new URL(f.mock.calls[0][0]).searchParams;
    expect(Object.fromEntries(q)).toEqual({ domain: "news.example.com", date_field: "created_at", date_from: "2026-11-01", status: "published", limit: "500", offset: "0" });
  });

  it("stops after 20 pages when the API keeps saying there is more", async () => {
    const f = vi.fn(async () => json({ data: [article(1)], meta: { has_more: true, next_offset: 1 } }));
    const rows = await recentArticles("news.example.com", "2026-11-01", f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(20);
    expect(rows).toHaveLength(20);
  });

  it("sums sessions per path across days and leaves out the home page", async () => {
    const row = (path: string, sessions: number) => ({ path, day: "d", traffic: { total: { sessions } } });
    const f = vi.fn(async (url: string) => new URL(url).searchParams.get("offset") === "0"
      ? json({ data: [row("/a/", 5), row("/", 99), row("/b/", 2)], meta: { has_more: true, next_offset: 3 } })
      : json({ data: [row("/a/", 4)], meta: { has_more: false } }));
    const m = await sessionsByPath("news.example.com", "2026-12-01", "2026-12-08", f as unknown as typeof fetch);
    expect([...m]).toEqual([["/a/", 9], ["/b/", 2]]);
    expect(f.mock.calls[0][0]).toContain("/pages/daily?domain=news.example.com&date_from=2026-12-01&date_to=2026-12-08&limit=5000");
  });
});
