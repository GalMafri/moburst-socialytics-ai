// @vitest-environment node
// Live check 8 Dec 2026: Wendover's LinkedIn page left the agency's Sprout
// account while the client still listed it, and Sprout refused every read
// that named it ("Unauthorized customer profile IDs in request: [6832179]").
// One page Sprout no longer has made the whole Analytics read fail (500).
// The read now leaves out the pages Sprout refuses, reads the rest, and names
// the ones left out; when Sprout has none of the client's pages, the client
// has no live figures (422), as one with no pages at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Sprout answers untyped JSON.
type Any = any;

const g = globalThis as Any;
let profileRows: Any[];
vi.mock("../../functions/_shared/supabase", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Any = {
        select: () => q, eq: () => q, is: () => q,
        maybeSingle: async () => ({ data: { id: "c1", name: "Brand", sprout_customer_id: "42" }, error: null }),
        then: (res: Any, rej: Any) => Promise.resolve({ data: table === "sprout_profiles" ? profileRows : [], error: null }).then(res, rej),
      };
      return q;
    },
  }),
}));

let handler: (req: Request) => Promise<Response>;
let refused: number[];
let sproutCalls: Array<{ path: string; body: Any }>;
const realFetch = globalThis.fetch;

/** The profile ids a Sprout request names. */
const named = (body: Any): number[] => {
  const f = (body.filters ?? []).find((x: string) => x.startsWith("customer_profile_id"));
  return f ? String(f).match(/\(([^)]*)\)/)![1].split(",").map((s: string) => Number(s.trim())) : [];
};

beforeEach(async () => {
  profileRows = [
    { sprout_profile_id: 1, profile_name: "Brand", native_name: "brand", network_type: "fb_instagram_account" },
    { sprout_profile_id: 2, profile_name: "Brand Page", native_name: "brand-page", network_type: "linkedin_company" },
  ];
  refused = [2];
  sproutCalls = [];
  const env: Record<string, string> = { SOCIALYTICS_N8N_SECRET: "s", SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "k", SPROUT_CLIENT_ID: "i", SPROUT_CLIENT_SECRET: "c" };
  g.Deno = { env: { get: (k: string) => env[k] }, serve: (h: Any) => { handler = h; } };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "t" }));
    const body = JSON.parse(String(init?.body));
    const path = String(url).split("/v1/")[1].split("/").slice(1).join("/");
    sproutCalls.push({ path, body });
    const bad = named(body).filter((id) => refused.includes(id));
    if (bad.length) return new Response(JSON.stringify({ error: `Unauthorized customer profile IDs in request: [${bad.join(", ")}]` }), { status: 403 });
    // The window's posts (the organic figures, organicLive.test.ts): one per page asked for; the top posts read none.
    if (path === "analytics/posts") return new Response(JSON.stringify({ data: body.sort ? [] : named(body).map((id) => ({ perma_link: `https://example.com/${id}`, created_time: "2026-09-02T00:00:00Z", customer_profile_id: id, metrics: { "lifetime.impressions": 5 } })) }));
    const day = String(body.filters[1]).match(/in\((\d{4}-\d{2}-\d{2})\./)![1];
    return new Response(JSON.stringify({ data: named(body).map((id) => ({ dimensions: { "reporting_period.by(day)": day, customer_profile_id: id }, metrics: { impressions: 5 } })), paging: { total_pages: 1 } }));
  }) as typeof fetch;
  vi.resetModules();
  await import("../../functions/sprout-analytics/index");
});
afterEach(() => { globalThis.fetch = realFetch; delete g.Deno; });

const ask = async () => {
  const r = await handler(new Request("http://x", { method: "POST", headers: { "x-socialytics-secret": "s" }, body: JSON.stringify({ client_id: "c1", start: "2026-09-01", end: "2026-09-30" }) }));
  return { status: r.status, body: await r.json() };
};

describe("sprout-analytics when Sprout no longer has one of the client's pages", () => {
  it("reads the pages Sprout still has and names the one left out", async () => {
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.totals.impressions).toBe(5);
    expect(body.by_profile.map((p: Any) => p.profile_id)).toEqual(["1"]);
    expect(body.disconnected_profiles).toEqual([{ id: "2", name: "brand-page", network: "linkedin_company" }]);
    expect(body.profiles.map((p: Any) => p.id)).toEqual(["1"]);
  });

  it("asks Sprout for the comparison and the top posts with the connected pages only", async () => {
    await ask();
    const after = sproutCalls.filter((c) => !named(c.body).includes(2));
    expect(after.filter((c) => c.path === "analytics/profiles")).toHaveLength(2);
    expect(after.some((c) => c.path === "analytics/posts")).toBe(true);
  });

  it("answers 422, no live figures, when Sprout has none of the client's pages", async () => {
    refused = [1, 2];
    const { status, body } = await ask();
    expect(status).toBe(422);
    expect(body.disconnected_profiles.map((p: Any) => p.id)).toEqual(["1", "2"]);
  });

  it("a page every client has in Sprout reads with no page named", async () => {
    refused = [];
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.disconnected_profiles).toEqual([]);
  });
});
