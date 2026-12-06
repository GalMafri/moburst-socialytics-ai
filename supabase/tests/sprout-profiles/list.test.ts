// @vitest-environment node
// sprout-profiles' list, as Client setup reads it: each Sprout account says
// which client holds it (held_by), so the page shows an account another client
// uses as "Used by" that client and does not offer it (QA 2 Dec 2026, F1-10:
// one Sprout account belongs to one client). No Sprout call is made.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";

const st = vi.hoisted(() => ({ handler: null as null | ((req: Request) => Promise<Response>), db: null as unknown }));

vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (h: (req: Request) => Promise<Response>) => { st.handler = h; } }));
vi.mock("../../functions/_shared/auth/requireStaff.ts", () => ({ staffGate: async () => null }));
vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => st.db }));
vi.mock("../../functions/_shared/sprout/profiles.ts", () => ({
  SproutListError: class extends Error { status = 502; },
  listCustomerProfiles: async () => [
    { id: "100", name: "Parure", native_name: "parure", network_type: "fb_instagram_account", native_link: "", status: "active", groups: [] },
    { id: "200", name: "Fixture Bakery", native_name: "fixturebakery", network_type: "facebook", native_link: "", status: "active", groups: [] },
  ],
  listCustomerGroups: async () => [],
}));

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => "x" } });
  st.db = fakeDb({
    clients: [{ id: "c-parure", name: "Parure", archived_at: null, demo_job_id: null }],
    sprout_profiles: [{ client_id: "c-parure", sprout_profile_id: 100, is_active: true, parked_at: null }],
    sprout_brand_declines: [],
  });
  await import("../../functions/sprout-profiles/index.ts");
});

describe("the Sprout accounts list", () => {
  it("names the client that holds each account, and no one for a free account", async () => {
    const res = await st.handler!(new Request("http://x", { method: "POST", body: "{}" }));
    const body = await res.json();
    const byId = Object.fromEntries(body.profiles.map((p: { id: number; held_by: unknown }) => [p.id, p.held_by]));
    expect(byId).toEqual({ 100: { client_id: "c-parure", client_name: "Parure" }, 200: null });
  });
});
