// @vitest-environment node
// Live check, 30 Dec 2026 (Answerburst): the comparison reached back to November, before the client's pages had
// figures. Sprout answers such a window with a row that names the page and has no day, and the whole read was refused
// ("Sprout returned data outside the requested reporting period."), so Analytics never loaded.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Sprout answers untyped JSON.
type Any = any;

const g = globalThis as Any;
vi.mock("../../functions/_shared/supabase", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Any = {
        select: () => q, eq: () => q, is: () => q,
        maybeSingle: async () => ({ data: { id: "c1", name: "Brand", sprout_customer_id: "42" }, error: null }),
        then: (res: Any, rej: Any) => Promise.resolve({ data: table === "sprout_profiles" ? [{ sprout_profile_id: 1, profile_name: "Brand", native_name: "brand", network_type: "facebook" }] : [], error: null }).then(res, rej),
      };
      return q;
    },
  }),
}));

let handler: (req: Request) => Promise<Response>;
/** What Sprout answers for the window before. */
let before: Any[];
const realFetch = globalThis.fetch;

beforeEach(async () => {
  const env: Record<string, string> = { SOCIALYTICS_N8N_SECRET: "s", SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "k", SPROUT_CLIENT_ID: "i", SPROUT_CLIENT_SECRET: "c" };
  g.Deno = { env: { get: (k: string) => env[k] }, serve: (h: Any) => { handler = h; } };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "t" }));
    if (String(url).endsWith("/analytics/posts")) return new Response(JSON.stringify({ data: [] }));
    const start = String(JSON.parse(String(init?.body)).filters[1]).match(/in\((\d{4}-\d{2}-\d{2})\./)![1];
    const data = start === "2026-12-01" ? [{ dimensions: { "reporting_period.by(day)": "2026-12-10", customer_profile_id: 1 }, metrics: { impressions: 5 } }] : before;
    return new Response(JSON.stringify({ data, paging: { total_pages: 1 } }));
  }) as typeof fetch;
  vi.resetModules();
  await import("../../functions/sprout-analytics/index");
});
afterEach(() => { globalThis.fetch = realFetch; delete g.Deno; });

const ask = async () => {
  const r = await handler(new Request("http://x", { method: "POST", headers: { "x-socialytics-secret": "s" }, body: JSON.stringify({ client_id: "c1", start: "2026-12-01", end: "2026-12-29" }) }));
  return { status: r.status, body: await r.json() };
};

describe("sprout-analytics when a page has nothing in one of the windows", () => {
  it("answers the window's figures, and none for the window before", async () => {
    before = [{ dimensions: { "reporting_period.by(day)": null, customer_profile_id: 1 }, metrics: { impressions: null } }];
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.page_totals.current.impressions).toBe(5);
    expect(body.page_totals.previous.impressions).toBe(0);
  });

  it("still refuses figures that belong to no day, or to a day outside the window", async () => {
    before = [{ dimensions: { customer_profile_id: 1 }, metrics: { impressions: 9 } }];
    expect((await ask()).status).toBe(500);
    before = [{ dimensions: { "reporting_period.by(day)": "2026-01-01", customer_profile_id: 1 }, metrics: {} }];
    expect((await ask()).status).toBe(500);
  });
});
