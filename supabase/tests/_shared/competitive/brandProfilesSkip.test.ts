// @vitest-environment node
// The brand profile search told which handles are known to be wrong (1 Dec
// 2026, Bigo Live: its homepage links an Instagram handle that does not
// exist). Those are left out, and the platform is searched for on the web even
// though the homepage links other profiles; without the list, the homepage's
// links stand and nothing is searched, as before.
import { afterEach, describe, expect, it, vi } from "vitest";

const paidCalls: string[] = [];
vi.mock("../../../functions/_shared/paid/index", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/paid/index")>()),
  hasKey: vi.fn(async () => true),
  paid: {
    fetch: vi.fn(async (_ctx: unknown, _provider: string, path: string) => {
      paidCalls.push(path);
      if (path === "/v1/search") {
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
