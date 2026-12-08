// @vitest-environment node
// G8-02 (8 Dec 2026): PR #167 made sprout-analytics leave a page Sprout no longer has out and read the rest.
// The other Sprout reader of a client's own posts (collectOwnedCompetitive, used by the weekly calendar
// and, since 2 Dec, the strategy write) still throws on that same 403, so a client with one disconnected
// page reads as "Sprout posts failed" for everything: strategy/write.ts:262 then waits for ever.
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectOwnedCompetitive } from "../../../functions/_shared/competitive/ownedSource";

const profiles = [
  { sprout_profile_id: 111, network_type: "linkedin", native_name: "gone", profile_name: "Gone", native_link: "https://linkedin.com/company/gone" },
  { sprout_profile_id: 222, network_type: "instagram", native_name: "live", profile_name: "Live", native_link: "https://instagram.com/live" },
];
const db: any = { from: () => ({ select: () => ({ eq: () => ({ neq: async () => ({ data: profiles, error: null }) }) }) }) };

(globalThis as any).Deno = { env: { get: (k: string) => (k === "SPROUT_CLIENT_ID" ? "id" : k === "SPROUT_CLIENT_SECRET" ? "x" : undefined) } };
afterEach(() => vi.unstubAllGlobals());

describe("G8-02 a disconnected Sprout page and the owned-posts read", () => {
  it("reads the pages Sprout still has instead of failing the whole read", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "***" }), { status: 200 });
      const body = JSON.parse(init.body);
      const ids = String(body.filters[0]);
      if (ids.includes("111")) return new Response("Unauthorized customer profile IDs in request: [111]", { status: 403 });
      return new Response(JSON.stringify({ data: [], paging: { current_page: body.page, total_pages: 1 } }), { status: 200 });
    }));
    const out = await collectOwnedCompetitive(db, { id: "c1" }, { start: "2026-11-01", end: "2026-11-30" });
    expect(out.coverage).toBe("complete");
    expect(out.profiles.map((p: any) => p.id)).toEqual(["222"]);
  });

  it("reads a client with no page left as one Sprout does not cover", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "***" }), { status: 200 });
      return new Response("Unauthorized customer profile IDs in request: [111, 222]", { status: 403 });
    }));
    const out = await collectOwnedCompetitive(db, { id: "c1" }, { start: "2026-11-01", end: "2026-11-30" });
    expect(out.coverage).toBe("not_connected");
  });

  it("still fails on any other refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "***" }), { status: 200 });
      return new Response("nope", { status: 500 });
    }));
    await expect(collectOwnedCompetitive(db, { id: "c1" }, { start: "2026-11-01", end: "2026-11-30" })).rejects.toThrow(/\[500\]/);
  });
});
