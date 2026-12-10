// @vitest-environment node
// QA 10 Dec 2026 (BetterBee): the live Analytics figures were Sprout's page totals, ads included (Facebook 195,094
// impressions in November where its posts had 306). They are now what the monthly report counts: the posts published
// in the window, at their lifetime figures, impressions at Sprout's organic share. The page totals are kept apart.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Sprout answers untyped JSON.
type Any = any;

const g = globalThis as Any;
const profileRows = [
  { sprout_profile_id: 1, profile_name: "Brand", native_name: "Brand", network_type: "facebook" },
  { sprout_profile_id: 2, profile_name: "brand.ig", native_name: "brand.ig", network_type: "fb_instagram_account" },
];
vi.mock("../../functions/_shared/supabase", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Any = {
        select: () => q, eq: () => q,
        maybeSingle: async () => ({ data: { id: "c1", name: "Brand", sprout_customer_id: "42" }, error: null }),
        then: (res: Any, rej: Any) => Promise.resolve({ data: table === "sprout_profiles" ? profileRows : [], error: null }).then(res, rej),
      };
      return q;
    },
  }),
}));

let handler: (req: Request) => Promise<Response>;
let postReads: Any[];
const realFetch = globalThis.fetch;
const post = (profile: number, created: string, m: Record<string, number>) =>
  ({ perma_link: `https://example.com/${profile}/${created}`, created_time: created, customer_profile_id: profile, metrics: Object.fromEntries(Object.entries(m).map(([k, v]) => [`lifetime.${k}`, v])) });
// November: a boosted Facebook post (400 organic of 5,000) and an Instagram reel; the second page has one more post.
const PAGES = [
  [post(1, "2026-11-10T10:00:00Z", { impressions: 5000, impressions_organic: 400, impressions_paid: 4600, reactions: 10, comments_count: 2, shares_count: 0, post_link_clicks: 3, video_views: 0 }),
   post(2, "2026-11-12T10:00:00Z", { impressions: 199, impressions_organic: 199, reactions: 5, comments_count: 0, shares_count: 1, video_views: 199 })],
  [post(2, "2026-11-12T18:00:00Z", { impressions: 50, reactions: 4 })],
];

beforeEach(async () => {
  postReads = [];
  const env: Record<string, string> = { SOCIALYTICS_N8N_SECRET: "s", SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "k", SPROUT_CLIENT_ID: "i", SPROUT_CLIENT_SECRET: "c" };
  g.Deno = { env: { get: (k: string) => env[k] }, serve: (h: Any) => { handler = h; } };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "t" }));
    const body = JSON.parse(String(init?.body));
    const path = String(url).split("/v1/")[1].split("/").slice(1).join("/");
    if (path === "analytics/posts") {
      if (body.sort) return new Response(JSON.stringify({ data: [] }));
      postReads.push(body);
      const inNovember = String(body.filters[1]).includes("2026-11-01");
      const data = inNovember ? PAGES[body.page - 1] ?? [] : [];
      return new Response(JSON.stringify({ data, paging: { current_page: body.page, total_pages: inNovember ? 2 : 1 } }));
    }
    // The page totals, ads included.
    const day = String(body.filters[1]).match(/in\((\d{4}-\d{2}-\d{2})\./)![1];
    return new Response(JSON.stringify({ data: [
      { dimensions: { "reporting_period.by(day)": day, customer_profile_id: 1 }, metrics: { impressions: 195094, reactions: 40, comments_count: 30, shares_count: 20 } },
    ], paging: { total_pages: 1 } }));
  }) as typeof fetch;
  vi.resetModules();
  await import("../../functions/sprout-analytics/index");
});
afterEach(() => { globalThis.fetch = realFetch; delete g.Deno; });

const ask = async () => {
  const r = await handler(new Request("http://x", { method: "POST", headers: { "x-socialytics-secret": "s" }, body: JSON.stringify({ client_id: "c1", start: "2026-11-01", end: "2026-11-30" }) }));
  return { status: r.status, body: await r.json() };
};

describe("live Analytics figures are the organic figures of the window's posts", () => {
  it("adds up every page of the window's posts, impressions at the organic share", async () => {
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.totals).toEqual({ impressions: 400 + 199 + 50, reactions: 19, post_link_clicks: 3, video_views: 199, comments: 2, shares: 1 });
    expect(body.metric_scope).toBe("posts_published_organic");
    expect(postReads.filter((b) => String(b.filters[1]).includes("2026-11-01")).map((b) => b.page)).toEqual([1, 2]);
  });

  it("splits by profile and by publishing day the same way", async () => {
    const { body } = await ask();
    const byId = Object.fromEntries(body.by_profile.map((p: Any) => [p.profile_id, p]));
    expect(byId["1"]).toMatchObject({ impressions: 400, reactions: 10, comments: 2 });
    expect(byId["2"]).toMatchObject({ impressions: 249, reactions: 9, video_views: 199 });
    expect(body.daily).toEqual([
      { date: "2026-11-10", impressions: 400, reactions: 10, post_link_clicks: 3, video_views: 0, comments: 2, shares: 0 },
      { date: "2026-11-12", impressions: 249, reactions: 9, post_link_clicks: 0, video_views: 199, comments: 0, shares: 1 },
    ]);
  });

  it("compares with the posts of the period before, and keeps the page totals apart", async () => {
    const { body } = await ask();
    expect(body.previous_totals.impressions).toBe(0);
    expect(body.page_totals.current.impressions).toBe(195094);
  });
});
