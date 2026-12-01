// @vitest-environment node
// The brand profile search told which handles are known to be wrong (1 Dec
// 2026, Bigo Live: its homepage links an Instagram handle that does not
// exist). Those are left out, and the platform is searched for on the web even
// though the homepage links other profiles; without the list, the homepage's
// links stand and nothing is searched, as before.
import { afterEach, describe, expect, it, vi } from "vitest";

const paidCalls: string[] = [];
/** The web search's answer status; 200 unless a test says otherwise. */
let searchStatus = 200;
vi.mock("../../../functions/_shared/paid/index", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/paid/index")>()),
  hasKey: vi.fn(async () => true),
  paid: {
    fetch: vi.fn(async (_ctx: unknown, _provider: string, path: string) => {
      paidCalls.push(path);
      if (path === "/v1/search") {
        if (searchStatus !== 200) return new Response(JSON.stringify({ success: false }), { status: searchStatus });
        return new Response(JSON.stringify({ success: true, data: [
          { url: "https://www.instagram.com/bigolive_global/", title: "Bigo Live (@bigolive_global) • Instagram", description: "Live streaming. www.bigolive.tv" },
          { url: "https://www.instagram.com/bigolive.official/", title: "Bigo Live (@bigolive.official) • Instagram", description: "bigolive.tv" },
        ] }));
      }
      return new Response(JSON.stringify({ success: true, data: { rawHtml: "", links: [] } }));
    }),
  },
}));

const { findBrandProfiles } = await import("../../../functions/_shared/competitive/detectHandles");
const { costCtx } = await import("../../../functions/_shared/paid/index");

const HOME = `<html><body><footer class="footer social">
  <a href="https://www.instagram.com/bigolive.official/">Bigo Live on Instagram</a>
  <a href="https://www.facebook.com/bigoliveofficial">Bigo Live on Facebook</a>
</footer></body></html>`;

afterEach(() => {
  vi.unstubAllGlobals();
  paidCalls.length = 0;
  searchStatus = 200;
});

const cost = costCtx({ clientId: "c1", feature: "competitors.profile_search", actor: "schedule" });
const brand = { name: "Bigo Live", website: "https://www.bigolive.tv" };

describe("findBrandProfiles with handles known to be wrong", () => {
  it("leaves them out and searches the web for their platform", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).replace(/\/$/, "") === "https://www.bigolive.tv" ? new Response(HOME) : new Response("", { status: 404 }))));
    const found = await findBrandProfiles(cost, brand, { skip: ["instagram:bigolive.official"] });
    expect(paidCalls).toContain("/v1/search");
    const got = Object.fromEntries(found.handles.map((h) => [h.platform, h.handle]));
    expect(got.instagram).toBe("bigolive_global");
    expect(got.facebook).toBe("bigoliveofficial");
  });

  it("without the list, keeps the homepage's links and does not search", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).replace(/\/$/, "") === "https://www.bigolive.tv" ? new Response(HOME) : new Response("", { status: 404 }))));
    const found = await findBrandProfiles(cost, brand);
    expect(paidCalls).not.toContain("/v1/search");
    expect(Object.fromEntries(found.handles.map((h) => [h.platform, h.handle])).instagram).toBe("bigolive.official");
  });
});

// QA 1 Dec 2026 (D01): whether the lookup reached an answer, so a search that
// could not run is never recorded as done (social-read/competitorSearch.ts).
describe("findBrandProfiles says whether it searched", () => {
  const home = () => vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).replace(/\/$/, "") === "https://www.bigolive.tv" ? new Response(HOME) : new Response("", { status: 404 }))));

  it("searched when the web search answered", async () => {
    home();
    expect(await findBrandProfiles(cost, brand, { skip: ["instagram:bigolive.official"] })).toMatchObject({ ok: true, searched: true });
  });

  it("not searched when the web search was refused, although the homepage loaded", async () => {
    home();
    searchStatus = 402;
    const found = await findBrandProfiles(cost, brand, { skip: ["instagram:bigolive.official"] });
    expect(paidCalls).toContain("/v1/search");
    expect(found).toMatchObject({ ok: true, searched: false });
  });

  it("searched without the web when the homepage links a profile on every platform asked about", async () => {
    home();
    expect(await findBrandProfiles(cost, brand, { want: ["facebook"] })).toMatchObject({ searched: true });
    expect(paidCalls).not.toContain("/v1/search");
  });

  it("a platform wanted that the homepage does not link is searched for on the web", async () => {
    home();
    searchStatus = 503;
    const found = await findBrandProfiles(cost, brand, { want: ["tiktok"] });
    expect(paidCalls).toContain("/v1/search");
    expect(found.searched).toBe(false);
  });

  it("not searched with no website when the search cannot run", async () => {
    searchStatus = 500;
    expect(await findBrandProfiles(cost, { name: "Bigo Live", website: null })).toMatchObject({ ok: false, searched: false, handles: [] });
  });
});
