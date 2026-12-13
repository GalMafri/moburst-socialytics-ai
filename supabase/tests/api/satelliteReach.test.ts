// @vitest-environment node
// A Satellite site is a client with clients.satellite_site_id set. Through the API's own request path:
// a key for the company "satellites" reaches the Satellite clients only; a key for every company does not list them;
// and a Satellite client is refused reports and competitor work (409) while its drafting, design and calendar actions run.
import { describe, expect, it } from "vitest";
import { actionRoutes, type ActionClaim, type ActionRunRecord, type ActionRunStore } from "../../functions/_shared/api/actions";
import { handleRequest, type CoreDeps } from "../../functions/_shared/api/core";
import { hashKey } from "../../functions/_shared/api/keys";
import { withSatelliteCompany, satelliteReachOver, keyReachesSatellites } from "../../functions/_shared/satellite/scope";
import { readRoutes } from "../../functions/_shared/socialytics-api/routes-read";
import { socialyticsActions } from "../../functions/_shared/socialytics-api/actions";
import { CLIENT } from "../_shared/socialytics-api/fixtures";
import { emptyData, makeFakeStore } from "../_shared/socialytics-api/store.fake";
import { eqs, fakeDb } from "../support/dbFake";

const SAT = { ...CLIENT, id: "c-sat", name: "Faceless Gadgets", company_slug: "bader-law", website_url: "https://gadgets.example", created_at: "2026-12-01T00:00:00.000Z", satellite_site_id: 42 };
const CLIENTS = [CLIENT, SAT];
const OWNER = "00000000-0000-4000-8000-0000000000aa";

type KeyRow = { id: string; client_ids: string[] | null; company_slugs: string[] | null; owner_user_id: string | null };
const KEYS: Record<string, KeyRow> = {
  soc_satellites: { id: "k-sat", client_ids: null, company_slugs: ["satellites"], owner_user_id: null },
  soc_all: { id: "k-all", client_ids: null, company_slugs: null, owner_user_id: null },
  soc_bader: { id: "k-bader", client_ids: null, company_slugs: ["bader-law"], owner_user_id: null },
  soc_personal: { id: "k-personal", client_ids: ["c-bader", "c-sat"], company_slugs: null, owner_user_id: OWNER },
};

function memoryRuns(): ActionRunStore {
  const rows = new Map<string, ActionRunRecord>();
  const k = (c: ActionClaim) => `${c.owner}|${c.action}|${c.idempotency_key}`;
  return {
    async claim(c) { const e = rows.get(k(c)); if (e) return { claimed: false, existing: e }; rows.set(k(c), { status: "running", request_hash: c.request_hash, response_status: null, response: null }); return { claimed: true }; },
    async finish(c, res) { rows.set(k(c), { status: "done", request_hash: c.request_hash, response_status: res.status, response: res.body }); },
    async release(c) { rows.delete(k(c)); },
  };
}

async function app() {
  const store = makeFakeStore(emptyData({ clients: CLIENTS }));
  const calls: string[] = [];
  const keyRows = fakeDb((call) => ({ data: Object.values(KEYS).find((r) => r.id === eqs(call).id) ?? null })).db;
  const reads = readRoutes({ store, analytics: async () => ({ ok: true, status: 200, data: {} }), health: async () => ({}), satelliteReach: satelliteReachOver(keyRows) });
  const actions = actionRoutes(socialyticsActions({
    store,
    call: async (name) => { calls.push(name); return { ok: true, status: 200, data: {}, text: "{}" }; },
    actingUser: async () => OWNER,
    calendarPost: async () => null,
  }), { runs: memoryRuns() });
  const byHash = new Map<string, string>();
  for (const k of Object.keys(KEYS)) byHash.set(await hashKey(k), k);
  const deps: CoreDeps = {
    tool: "socialytics", version: "1", routes: [...reads, ...actions],
    touchKey: async (h) => {
      const k = byHash.get(h);
      if (!k) return null;
      const r = KEYS[k];
      return { id: r.id, name: k, key_prefix: k, scopes: ["read", "run"], company_slugs: r.company_slugs, client_ids: r.client_ids, rate_limit_per_minute: 120, expires_at: null, revoked_at: null, minute_count: 1 } as never;
    },
    clientsForScope: async () => withSatelliteCompany(CLIENTS),
    verifyAdminJwt: async () => null, cronSecret: null, serviceKey: null, audit: async () => {}, requestId: () => "r",
  };
  const send = async (method: string, path: string, key: string, body?: unknown) => {
    const res = await handleRequest(new Request(`https://x.supabase.co/functions/v1/api${path}`, { method, headers: { Authorization: `Bearer ${key}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), deps);
    return { status: res.status, body: await res.json() };
  };
  return { get: (path: string, key: string) => send("GET", path, key), post: (path: string, key: string, body: unknown = {}) => send("POST", path, key, body), calls };
}
const ids = (r: { body: { data: Array<{ id: string }> } }) => r.body.data.map((x) => x.id).sort();

describe("the Satellites key", () => {
  it("gives a satellites key the Satellite clients only", async () => {
    const { get } = await app();
    expect(ids(await get("/v1/clients", "soc_satellites"))).toEqual(["c-sat"]);
    expect((await get("/v1/clients/c-sat", "soc_satellites")).status).toBe(200);
    // A normal client is not found, whatever its company.
    expect((await get("/v1/clients/c-bader", "soc_satellites")).status).toBe(404);
  });

  it("treats company_slug=satellites as the Satellite clients, as the key's reach does", async () => {
    const { get } = await app();
    expect(ids(await get("/v1/clients?company_slug=satellites", "soc_satellites"))).toEqual(["c-sat"]);
    expect(ids(await get("/v1/clients?company_slug=bader-law", "soc_satellites"))).toEqual([]);
  });

  it("lists no Satellite client to a key for all companies, to a key for another company or to a personal key", async () => {
    const { get } = await app();
    expect(ids(await get("/v1/clients", "soc_all"))).toEqual(["c-bader"]);
    expect(ids(await get("/v1/clients", "soc_bader"))).toEqual(["c-bader"]);
    expect(ids(await get("/v1/clients", "soc_personal"))).toEqual(["c-bader"]);
    // A key for another company, even one the Satellite client's own company_slug names, does not reach it.
    expect((await get("/v1/clients/c-sat", "soc_bader")).status).toBe(404);
  });

  it("reads the reach from the key: only a tool key that names satellites and is not for every company", () => {
    const narrow = { kind: "key" as const, clients: { all: false, ids: new Set(["c-sat"]), allows: () => true } };
    const wide = { kind: "key" as const, clients: { all: true, ids: new Set<string>(), allows: () => true } };
    expect(keyReachesSatellites(narrow, { company_slugs: ["satellites"], owner_user_id: null })).toBe(true);
    expect(keyReachesSatellites(narrow, { company_slugs: ["satellites", "bader-law"], owner_user_id: null })).toBe(true);
    expect(keyReachesSatellites(wide, { company_slugs: ["satellites"], owner_user_id: null })).toBe(false);
    expect(keyReachesSatellites(narrow, { company_slugs: ["satellites"], owner_user_id: OWNER })).toBe(false);
    expect(keyReachesSatellites(narrow, { company_slugs: ["bader-law"], owner_user_id: null })).toBe(false);
    expect(keyReachesSatellites({ kind: "admin", clients: wide.clients }, null)).toBe(false);
  });
});

describe("a Satellite client's actions", () => {
  it("refuses a social report for a Satellite client with 409, and calls nothing", async () => {
    const { post, calls } = await app();
    for (const path of ["/v1/clients/c-sat/reports", "/v1/clients/c-sat/competitive-reports", "/v1/clients/c-sat/competitor-proposals", "/v1/clients/c-sat/competitor-feed"]) {
      const r = await post(path, "soc_satellites");
      expect(r.status).toBe(409);
      expect(r.body.error.message).toBe("Faceless Gadgets is a Satellite site, so reports and competitor work do not run for it.");
    }
    expect(calls).toEqual([]);
  });

  it("still plans its calendar weeks and drafts its posts", async () => {
    const { post, calls } = await app();
    // The stand-in function answers an empty body, so the adapters' own answers are not the point: not a 404 or a 409, and the function is called.
    expect([404, 409]).not.toContain((await post("/v1/clients/c-sat/calendar-weeks", "soc_satellites", {})).status);
    expect([404, 409]).not.toContain((await post("/v1/clients/c-sat/post-drafts", "soc_satellites", { platform: "Instagram", topic: "A new gadget" })).status);
    expect(calls).toHaveLength(2);
  });

  it("runs a normal client's report as before", async () => {
    const { post, calls } = await app();
    expect((await post("/v1/clients/c-bader/reports", "soc_all")).status).toBe(202);
    expect(calls).toEqual(["run-report"]);
  });
});
