// @vitest-environment node
// A client with no Sprout page gets its Analytics from Socialytics' own reads of its public pages (Lital, 9 Dec 2026:
// "auto use sprout when it's connected ... if it's not, it should auto-scrape the linkedin"), and Sprout is never asked.
// Only a client none of whose own pages has been read is answered 422, the answer the page shows as no figures.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "../support/lifecycleFakeDb";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the handler answers untyped JSON.
type Any = any;

let db: FakeDb;
vi.mock("../../functions/_shared/supabase", () => ({ createClient: () => db }));

const g = globalThis as Any;
let handler: (req: Request) => Promise<Response>;
let sproutAsked = 0;

function world(read: boolean) {
  return fakeDb({
    clients: [{ id: "c1", name: "Wendover Housing", sprout_customer_id: null }],
    sprout_profiles: [],
    social_profiles: read ? [{ id: "li", client_id: "c1", competitor_id: null, platform: "linkedin", handle: "wendover-housing-partners", display_name: "Wendover Housing Partners", active: true, confirmed: true }] : [],
    social_posts: read ? [{ id: "p1", profile_id: "li", platform: "linkedin", post_key: "1", published_at: "2026-12-03T10:00:00Z", url: "https://linkedin.com/p/1", text: "Open house", format: "image", paid: false, media_url: null }] : [],
    social_post_metrics: read ? [{ post_id: "p1", read_id: "r1", read_at: "2026-12-08T00:00:00Z", likes: 12, comments: 2, shares: 1, views: null, engagement: 15 }] : [],
  });
}

beforeEach(async () => {
  sproutAsked = 0;
  const env: Record<string, string> = { SOCIALYTICS_N8N_SECRET: "s", SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "k", SPROUT_CLIENT_ID: "i", SPROUT_CLIENT_SECRET: "c" };
  g.Deno = { env: { get: (k: string) => env[k] }, serve: (h: Any) => { handler = h; } };
  globalThis.fetch = (async () => { sproutAsked++; return new Response("{}", { status: 500 }); }) as typeof fetch;
  vi.resetModules();
  await import("../../functions/sprout-analytics/index");
});

const ask = () => handler(new Request("http://x", { method: "POST", headers: { "x-socialytics-secret": "s" }, body: JSON.stringify({ client_id: "c1", start: "2026-12-01", end: "2026-12-07" }) }));

describe("Analytics for a client not on Sprout", () => {
  it("answers from the client's own public reads, never asking Sprout", async () => {
    db = world(true);
    const r = await ask();
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toMatchObject({
      client: { id: "c1", name: "Wendover Housing" }, source: "public", missing_measures: ["impressions", "post_link_clicks", "video_views"],
      range: { start: "2026-12-01", end: "2026-12-07", days: 7 }, previous_range: { start: "2026-11-24", end: "2026-11-30", days: 7 },
      totals: { reactions: 12, comments: 2, shares: 1, impressions: 0 },
      profiles: [{ id: "li", name: "Wendover Housing Partners", network: "linkedin_company" }],
    });
    expect(body.top_posts[0]).toMatchObject({ permalink: "https://linkedin.com/p/1", reactions: 12 });
    expect(sproutAsked).toBe(0);
  });

  it("answers 422 when none of the client's own pages has been read", async () => {
    db = world(false);
    const r = await ask();
    expect(r.status).toBe(422);
    expect(sproutAsked).toBe(0);
  });
});
