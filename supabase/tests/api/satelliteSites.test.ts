// @vitest-environment node
// The Satellite site and brand routes (spec 2026-12-09-satellite-publisher-design.md, section 6) through the API's own
// request path: who reaches them, linking a site and its setup, the caps and the spend switch, settings, unlinking,
// and a brand correction that a later setup run keeps.
import { describe, expect, it } from "vitest";
import { handleRequest, type CoreDeps } from "../../functions/_shared/api/core";
import { hashKey } from "../../functions/_shared/api/keys";
import { lifecycleMayWrite, writeClientFields } from "../../functions/_shared/lifecycle/fields";
import { SatellitesError, type SatelliteSite } from "../../functions/_shared/satellite/satellitesApi";
import { DEFAULT_CAPS, SPEND_OFF, type SatelliteCaps } from "../../functions/_shared/satellite/spend";
import {
  makeSatelliteStore, SatelliteStoreError, type SatelliteBrandRow, type SatelliteLastWeek, type SatelliteLink, type SatelliteSiteRow, type SatelliteStore,
} from "../../functions/_shared/socialytics-api/satellite-store";
import { satelliteRoutes, type SatelliteRouteDeps } from "../../functions/api/routes-satellite";
import { fakeDb, op, type FakeCall } from "../support/dbFake";

const OWNER = "00000000-0000-4000-8000-0000000000aa";
const NOW = "2026-12-09T08:00:00.000Z";
const SAT_KEY = "soc_satellites", OTHER_KEY = "soc_other", READ_KEY = "soc_read";

const remote = (siteId: number): SatelliteSite => ({ site_id: siteId, domain: `site${siteId}.example.com`, site_name: `Site ${siteId}`, niche: null, language: "en", status: "active" });

/** The store in memory: the sites linked now, and the ones unlinked before (archived client, kept history). */
function memoryStore(opts: { reach?: (keyId: string | null) => boolean; weeks?: Record<string, SatelliteLastWeek>; brandOf?: Record<string, SatelliteBrandRow> } = {}) {
  const linked = new Map<number, SatelliteSiteRow>();
  const unlinked = new Map<number, SatelliteSiteRow>();
  const links: SatelliteLink[] = [];
  const queued: string[] = [];
  const brandChanges: unknown[] = [];
  let n = 0;
  const row = (l: SatelliteLink, clientId: string): SatelliteSiteRow => ({
    client_id: clientId, site_id: l.site_id, domain: l.domain, platforms: l.platforms, posts_per_week: l.posts_per_week ?? 3, review_required: l.review_required ?? true,
    paused: false, callback_url: l.callback_url ?? null, setup_status: "queued", setup_error: null, setup_at: null, linked_by: l.linked_by, linked_at: NOW, updated_at: NOW,
    client: { name: l.client.name, language: l.client.language, timezone: l.client.timezone },
  });
  const store: SatelliteStore = {
    reachesSatellites: async (auth) => auth.kind === "admin" || (opts.reach ?? ((k) => k === "k-sat"))(auth.keyId),
    sites: async () => [...linked.values()],
    site: async (id) => linked.get(id) ?? null,
    clientOfSite: async (id) => linked.get(id)?.client_id ?? null,
    linkSite: async (l) => {
      links.push(l);
      const now = linked.get(l.site_id);
      if (now) return { site: now, created: false };
      const before = unlinked.get(l.site_id);
      const s = before ? { ...row(l, before.client_id), setup_status: before.setup_status } : row(l, `c-${++n}`);
      unlinked.delete(l.site_id);
      linked.set(l.site_id, s);
      return { site: s, created: true };
    },
    updateSite: async (id, patch) => {
      const s = linked.get(id);
      if (!s) return null;
      const { timezone, callback_key_hash: _hash, ...fields } = patch;
      const next = { ...s, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), client: { ...s.client, ...(timezone !== undefined ? { timezone } : {}) } };
      linked.set(id, next);
      return next;
    },
    unlinkSite: async (id) => {
      const s = linked.get(id);
      if (!s) return false;
      linked.delete(id);
      unlinked.set(id, s);
      return true;
    },
    lastWeeks: async (ids) => new Map(ids.filter((id) => opts.weeks?.[id]).map((id) => [id, opts.weeks![id]])),
    setupQueued: async (clientId) => {
      for (const [id, s] of linked) if (s.client_id === clientId && s.setup_status !== "running") linked.set(id, { ...s, setup_status: "queued", setup_error: null });
    },
    brand: async (id) => (linked.get(id) ? opts.brandOf?.[linked.get(id)!.client_id] ?? null : null),
    updateBrand: async (id, change) => {
      brandChanges.push(change);
      return linked.get(id) ? { brand: opts.brandOf?.[linked.get(id)!.client_id] as SatelliteBrandRow } : null;
    },
    posts: async () => ({ data: [], next_cursor: null }),
    post: async () => null,
    review: async () => null,
    result: async () => null,
  };
  return { store, linked, unlinked, links, queued, brandChanges };
}

async function app(o: { store?: SatelliteStore; spend?: boolean; caps?: Partial<SatelliteCaps>; getSite?: (id: number) => Promise<SatelliteSite | null>; actor?: string | null; open?: Set<string> } = {}) {
  const mem = memoryStore();
  const store = o.store ?? mem.store;
  const jobs: Array<{ kind: string; clientId: string; payload: unknown }> = [];
  const satellite: SatelliteRouteDeps = {
    store,
    satellites: { getSite: o.getSite ?? (async (id) => remote(id)) },
    spendOn: async () => o.spend ?? true,
    caps: async () => ({ ...DEFAULT_CAPS, ...o.caps }),
    queueJob: async (kind, clientId, payload) => {
      // One open setup per client: a second is refused, as the partial unique index does.
      if (o.open?.has(clientId)) return false;
      jobs.push({ kind, clientId, payload });
      return true;
    },
    call: async () => { throw new Error("no function is called by the site routes"); },
    calendarPost: async () => { throw new Error("no calendar post is read by the site routes"); },
    actingUser: async () => (o.actor === undefined ? OWNER : o.actor),
    requeuePack: async () => { throw new Error("no week is planned by the site routes"); },
  };
  const keys: Record<string, { id: string; scopes: string[] }> = {
    [await hashKey(SAT_KEY)]: { id: "k-sat", scopes: ["read", "run"] },
    [await hashKey(OTHER_KEY)]: { id: "k-other", scopes: ["read", "run"] },
    [await hashKey(READ_KEY)]: { id: "k-sat", scopes: ["read"] },
  };
  const deps: CoreDeps = {
    tool: "socialytics", version: "1", routes: satelliteRoutes(satellite),
    touchKey: async (h) => {
      const k = keys[h];
      return k ? ({ id: k.id, name: k.id, key_prefix: k.id, scopes: k.scopes, company_slugs: ["satellites"], client_ids: null, rate_limit_per_minute: 120, expires_at: null, revoked_at: null, minute_count: 1 } as never) : null;
    },
    clientsForScope: async () => [], verifyAdminJwt: async () => null, cronSecret: null, serviceKey: null, audit: async () => {}, requestId: () => "r",
  };
  const send = async (method: string, path: string, body?: unknown, key = SAT_KEY) => {
    const res = await handleRequest(new Request(`https://x.supabase.co/functions/v1/api${path}`, { method, headers: { Authorization: `Bearer ${key}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), deps);
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  return { send, jobs, mem };
}

const LINK = { site_id: 24, platforms: ["Facebook", "Instagram"], posts_per_week: 3 };
const siteRow = (siteId: number): SatelliteSiteRow => ({
  client_id: `c-${siteId}`, site_id: siteId, domain: `site${siteId}.example.com`, platforms: ["Facebook"], posts_per_week: 3, review_required: true, paused: false, callback_url: null,
  setup_status: "ready", setup_error: null, setup_at: NOW, linked_by: OWNER, linked_at: NOW, updated_at: NOW, client: { name: `Site ${siteId}`, language: "en", timezone: "UTC" },
});

describe("who reaches the Satellite routes", () => {
  it("refuses a key without the satellites company with 403", async () => {
    const { send, jobs } = await app();
    for (const [method, path, body] of [["GET", "/v1/satellite/sites"], ["POST", "/v1/satellite/sites", LINK], ["GET", "/v1/satellite/sites/24"], ["PATCH", "/v1/satellite/sites/24", { paused: true }], ["DELETE", "/v1/satellite/sites/24"], ["POST", "/v1/satellite/sites/24/setup", {}], ["GET", "/v1/satellite/sites/24/brand"], ["PATCH", "/v1/satellite/sites/24/brand", { tone_of_voice: "Plain" }]] as const) {
      const r = await send(method, path, body, OTHER_KEY);
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", message: "This route is for the Satellites key." });
    }
    expect(jobs).toEqual([]);
  });

  it("needs the run scope to change anything", async () => {
    const { send } = await app();
    expect((await send("POST", "/v1/satellite/sites", LINK, READ_KEY)).status).toBe(403);
    expect((await send("GET", "/v1/satellite/sites", undefined, READ_KEY)).status).toBe(200);
  });
});

describe("linking a site", () => {
  it("links a site, queues setup and answers 201", async () => {
    const { send, jobs, mem } = await app();
    const r = await send("POST", "/v1/satellite/sites", { ...LINK, callback_url: "https://satellites.example.com/hooks/socialytics" });
    expect(r.status).toBe(201);
    expect(r.body.data).toEqual({
      site_id: 24, client_id: "c-1", domain: "site24.example.com", name: "Site 24", language: "en", status: "setting_up", setup_error: null,
      platforms: ["Facebook", "Instagram"], posts_per_week: 3, review_required: true, timezone: "America/New_York",
      callback_url: "https://satellites.example.com/hooks/socialytics", linked_at: NOW, last_week: null,
    });
    expect(mem.links).toEqual([{
      site_id: 24, domain: "site24.example.com", platforms: ["Facebook", "Instagram"], posts_per_week: 3, review_required: undefined,
      callback_url: "https://satellites.example.com/hooks/socialytics", callback_key_hash: await hashKey(SAT_KEY), linked_by: OWNER,
      client: { name: "Site 24", website_url: "https://site24.example.com", language: "en", timezone: "America/New_York", created_by: OWNER },
    }]);
    expect(jobs).toEqual([{ kind: "satellite_setup", clientId: "c-1", payload: { site_id: 24 } }]);
  });

  it("answers the same site when it is linked twice", async () => {
    const { send, jobs } = await app();
    expect((await send("POST", "/v1/satellite/sites", LINK)).status).toBe(201);
    const again = await send("POST", "/v1/satellite/sites", LINK);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ site_id: 24, client_id: "c-1" });
    expect(jobs).toHaveLength(1);
  });

  it("links an unlinked site again on its history and runs its setup again", async () => {
    const { send, jobs, mem } = await app();
    await send("POST", "/v1/satellite/sites", LINK);
    mem.linked.set(24, { ...mem.linked.get(24)!, setup_status: "ready" });
    expect((await send("DELETE", "/v1/satellite/sites/24")).status).toBe(204);
    const r = await send("POST", "/v1/satellite/sites", LINK);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ client_id: "c-1", status: "setting_up" });
    expect(jobs.map((j) => j.clientId)).toEqual(["c-1", "c-1"]);
  });

  it("refuses a platform outside the list and a pace above the cap", async () => {
    const { send, mem } = await app({ caps: { posts_per_week: 5, platforms: 2 } });
    const refused = async (body: unknown, message: string) => {
      const r = await send("POST", "/v1/satellite/sites", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error.message).toBe(message);
    };
    await refused({ ...LINK, platforms: ["Facebook", "MySpace"] }, "platforms must be some of Facebook, Instagram, X, LinkedIn, Threads, Pinterest.");
    await refused({ ...LINK, platforms: [] }, "platforms needs at least one platform.");
    await refused({ ...LINK, platforms: ["Facebook", "Instagram", "X"] }, "A site can post to at most 2 platforms.");
    await refused({ ...LINK, posts_per_week: 6 }, "posts_per_week must be a whole number from 1 to 5.");
    await refused({ ...LINK, site_id: "24" }, "site_id must be a whole number above 0.");
    await refused({ ...LINK, timezone: "Mars/Olympus" }, "timezone must be an IANA time zone, such as America/New_York.");
    await refused({ ...LINK, callback_url: "http://satellites.example.com/hook" }, "callback_url must be an https:// address, or null.");
    expect(mem.links).toEqual([]);
  });

  it("refuses a site past the sites cap, counting only the linked ones", async () => {
    const { send, mem } = await app({ caps: { sites: 1 } });
    expect((await send("POST", "/v1/satellite/sites", LINK)).status).toBe(201);
    const r = await send("POST", "/v1/satellite/sites", { ...LINK, site_id: 25 });
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "Satellite publishing is limited to 1 site. Unlink one, or ask a Socialytics admin to raise the limit." });
    await send("DELETE", "/v1/satellite/sites/24");
    expect((await send("POST", "/v1/satellite/sites", { ...LINK, site_id: 25 })).status).toBe(201);
    expect(mem.links.map((l) => l.site_id)).toEqual([24, 25]);
  });

  it("answers 409 spend_off while spending is off", async () => {
    const { send, jobs, mem } = await app({ spend: false });
    for (const [method, path, body] of [["POST", "/v1/satellite/sites", LINK]] as const) {
      const r = await send(method, path, body);
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual({ code: "spend_off", message: SPEND_OFF });
    }
    expect(mem.links).toEqual([]);
    // A site linked before spending was turned off: its setup is refused, its settings still change.
    mem.linked.set(24, siteRow(24));
    const setup = await send("POST", "/v1/satellite/sites/24/setup", {});
    expect(setup.status).toBe(409);
    expect(setup.body.error.code).toBe("spend_off");
    expect((await send("PATCH", "/v1/satellite/sites/24", { paused: true })).status).toBe(200);
    expect(jobs).toEqual([]);
  });

  it("answers 404 for a site Satellites does not know and 502 when Satellites cannot be reached", async () => {
    const unknown = await app({ getSite: async () => null });
    const r = await unknown.send("POST", "/v1/satellite/sites", LINK);
    expect(r.status).toBe(404);
    expect(r.body.error).toEqual({ code: "not_found", message: "No Satellite site 24." });
    const down = await app({ getSite: async () => { throw new SatellitesError("unreachable", "The Satellites API could not be reached: timeout"); } });
    const d = await down.send("POST", "/v1/satellite/sites", LINK);
    expect(d.status).toBe(502);
    expect(d.body.error).toEqual({ code: "upstream_failed", message: "The Satellites API could not be reached: timeout" });
    expect(unknown.jobs).toEqual([]);
  });

  it("answers 409 with the database's words when the brand already has a client", async () => {
    const mem = memoryStore();
    const store = { ...mem.store, linkSite: async () => { throw new SatelliteStoreError("Site 24 is already a client.", "23505"); } };
    const { send, jobs } = await app({ store });
    const r = await send("POST", "/v1/satellite/sites", LINK);
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "Site 24 is already a client." });
    expect(jobs).toEqual([]);
  });

  it("refuses a key with no person to act for", async () => {
    const { send } = await app({ actor: null });
    expect((await send("POST", "/v1/satellite/sites", LINK)).status).toBe(403);
  });
});

describe("a linked site", () => {
  it("lists the linked sites with their status and last week", async () => {
    const mem = memoryStore({ weeks: { "c-1": { week_start: "2026-12-07", status: "failed", reason: "No new articles to post about this week." } } });
    const { send } = await app({ store: mem.store });
    await send("POST", "/v1/satellite/sites", LINK);
    await send("POST", "/v1/satellite/sites", { ...LINK, site_id: 25 });
    mem.linked.set(24, { ...mem.linked.get(24)!, setup_status: "failed", setup_error: "The site has fewer than 3 article images to design from." });
    mem.linked.set(25, { ...mem.linked.get(25)!, setup_status: "ready" });
    const r = await send("GET", "/v1/satellite/sites");
    expect(r.status).toBe(200);
    expect(r.body.next_cursor).toBeNull();
    expect(r.body.data.map((s: Record<string, unknown>) => [s.site_id, s.status, s.setup_error, s.last_week])).toEqual([
      [24, "needs_attention", "The site has fewer than 3 article images to design from.", { week_start: "2026-12-07", status: "failed", reason: "No new articles to post about this week." }],
      [25, "ready", null, null],
    ]);
    expect((await send("GET", "/v1/satellite/sites/25")).body.data).toMatchObject({ site_id: 25, status: "ready" });
    expect((await send("GET", "/v1/satellite/sites/99")).status).toBe(404);
  });

  it("pauses a site", async () => {
    const { send, mem } = await app({ caps: { posts_per_week: 5 } });
    await send("POST", "/v1/satellite/sites", LINK);
    mem.linked.set(24, { ...mem.linked.get(24)!, setup_status: "ready" });
    const r = await send("PATCH", "/v1/satellite/sites/24", { paused: true, posts_per_week: 4, timezone: "Europe/London", callback_url: null });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: "paused", posts_per_week: 4, timezone: "Europe/London", callback_url: null });
    expect((await send("PATCH", "/v1/satellite/sites/24", { posts_per_week: 9 })).status).toBe(400);
    expect((await send("PATCH", "/v1/satellite/sites/24", { paused: "yes" })).status).toBe(400);
    expect((await send("PATCH", "/v1/satellite/sites/99", { paused: true })).status).toBe(404);
    const back = await send("PATCH", "/v1/satellite/sites/24", { paused: false });
    expect(back.body.data.status).toBe("ready");
  });

  it("archives the client on unlink", async () => {
    const { send, mem } = await app();
    await send("POST", "/v1/satellite/sites", LINK);
    const r = await send("DELETE", "/v1/satellite/sites/24");
    expect(r.status).toBe(204);
    expect(mem.linked.has(24)).toBe(false);
    expect(mem.unlinked.get(24)?.client_id).toBe("c-1");
    expect((await send("GET", "/v1/satellite/sites/24")).status).toBe(404);
    expect((await send("DELETE", "/v1/satellite/sites/24")).status).toBe(404);
  });

  it("runs setup again, once while one is open", async () => {
    const { send, jobs, mem } = await app();
    await send("POST", "/v1/satellite/sites", LINK);
    mem.linked.set(24, { ...mem.linked.get(24)!, setup_status: "failed", setup_error: "The site shows no logo to design with." });
    const r = await send("POST", "/v1/satellite/sites/24/setup", {});
    expect(r.status).toBe(202);
    expect(r.body.data).toMatchObject({ status: "setting_up", setup_error: null });
    expect(jobs).toHaveLength(2);
    const open = await app({ open: new Set(["c-1"]), store: mem.store });
    expect((await open.send("POST", "/v1/satellite/sites/24/setup", {})).status).toBe(202);
    expect(open.jobs).toEqual([]);
  });
});

describe("the brand", () => {
  const CLIENT = "00000000-0000-4000-8000-0000000000c1";

  /** The real store over a small client row, with lifecycle_write_client's rule: a person's field is never written, a portal one never by the lifecycle. */
  function brandWorld() {
    const client: Record<string, unknown> = {
      id: CLIENT, logo_url: "https://site24.example.com/logo.png", field_sources: { brand_identity: { by: "lifecycle" }, content_pillars: { by: "lifecycle" } },
      brand_identity: { primary_color: "#112233", secondary_color: "#445566", accent_color: "#778899", font_family: "Inter", tone_of_voice: "Generic and upbeat" },
      content_pillars: [{ name: "News", description: "What happened" }],
      harvested_design_references: [{ path: `${CLIENT}/satellite/9.jpg`, kept: true }, { path: `${CLIENT}/old/1.jpg` }],
    };
    const site = { client_id: CLIENT, site_id: 24, domain: "site24.example.com", platforms: ["Facebook"], posts_per_week: 3, review_required: true, paused: false, callback_url: null, setup_status: "ready", setup_error: null, setup_at: null, linked_by: OWNER, linked_at: NOW, updated_at: NOW, clients: { name: "Site 24", language: "en", timezone: "UTC", archived_at: null } };
    const fake = fakeDb((call: FakeCall) => {
      if (call.table === "api_keys") return { data: { company_slugs: ["satellites"], owner_user_id: null } };
      if (call.table === "satellite_sites") return { data: op(call, "maybeSingle") ? site : [site] };
      if (call.table === "clients") return { data: { ...client } };
      if (call.table === "rpc:lifecycle_write_client") {
        const { p_fields, p_by } = (op(call, "rpc")![0]) as { p_fields: Record<string, unknown>; p_by: string };
        const sources = { ...(client.field_sources as Record<string, { by: string }>) };
        const written: string[] = [], skipped: string[] = [];
        for (const [k, v] of Object.entries(p_fields)) {
          if (k === "_from") continue;
          const owner = sources[k]?.by;
          if (owner === "person" || (owner === "portal" && p_by === "lifecycle")) { skipped.push(k); continue; }
          client[k] = v;
          sources[k] = { by: p_by };
          written.push(k);
        }
        client.field_sources = sources;
        return { data: { written, skipped } };
      }
      return { data: null };
    });
    const storage = { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://files.example.com/${p}?token=t`, error: null })), error: null }) }) };
    const db = { ...fake.db, storage };
    return { db, client, calls: fake.calls, store: makeSatelliteStore(db as never, () => new Date(NOW)) };
  }

  it("reads the logo, colors, font, tone, pillars and reference images", async () => {
    const w = brandWorld();
    const { send } = await app({ store: w.store });
    const r = await send("GET", "/v1/satellite/sites/24/brand");
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({
      logo_url: "https://site24.example.com/logo.png", colors: { primary: "#112233", secondary: "#445566", accent: "#778899" }, font: "Inter",
      tone_of_voice: "Generic and upbeat", pillars: [{ name: "News", description: "What happened" }],
      reference_images: [`https://files.example.com/${CLIENT}/satellite/9.jpg?token=t`],
    });
  });

  it("saves a tone and pillars a person set", async () => {
    const w = brandWorld();
    const { send } = await app({ store: w.store });
    const pillars = [{ name: "Benefits explained", description: "How a veteran claims what they are owed" }, { name: "Service stories", description: null }];
    const r = await send("PATCH", "/v1/satellite/sites/24/brand", { tone_of_voice: "Plain, warm and direct", pillars, colors: { accent: "#AA0000" } });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ tone_of_voice: "Plain, warm and direct", pillars, colors: { primary: "#112233", secondary: "#445566", accent: "#AA0000" }, font: "Inter" });

    // A later setup run writes as the lifecycle: the setup's own guard leaves both fields alone, and the write is refused anyway.
    expect(lifecycleMayWrite(w.client.field_sources, "brand_identity")).toBe(false);
    expect(lifecycleMayWrite(w.client.field_sources, "content_pillars")).toBe(false);
    const later = await writeClientFields(w.db, CLIENT, { brand_identity: { tone_of_voice: "Generic and upbeat" }, content_pillars: [{ name: "News" }] }, "lifecycle");
    expect(later).toEqual({ written: [], skipped: ["brand_identity", "content_pillars"] });
    expect((await send("GET", "/v1/satellite/sites/24/brand")).body.data).toMatchObject({ tone_of_voice: "Plain, warm and direct", pillars });
  });

  it("keeps a brand a Moburst person set in Socialytics, and refuses a correction it cannot read", async () => {
    const w = brandWorld();
    w.client.field_sources = { brand_identity: { by: "person" } };
    const { send } = await app({ store: w.store });
    const r = await send("PATCH", "/v1/satellite/sites/24/brand", { tone_of_voice: "Plain" });
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "A person at Moburst set the colors and tone in Socialytics, so they were kept. Ask that person to change them in Socialytics." });
    expect(w.calls.some((c) => c.table === "rpc:lifecycle_write_client")).toBe(false);
    const bad = async (body: unknown) => (await send("PATCH", "/v1/satellite/sites/24/brand", body)).status;
    expect(await bad({})).toBe(400);
    expect(await bad({ colors: { primary: "red" } })).toBe(400);
    expect(await bad({ pillars: [] })).toBe(400);
    expect(await bad({ pillars: [{ description: "no name" }] })).toBe(400);
    expect(await bad({ tone_of_voice: "" })).toBe(400);
  });
});
