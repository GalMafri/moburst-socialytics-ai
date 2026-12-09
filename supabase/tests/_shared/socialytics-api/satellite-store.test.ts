// @vitest-environment node
// The Satellite API's reads and writes (spec 2026-12-09-satellite-publisher-design.md, sections 5 and 6): who
// reaches the Satellite routes, posts listed with a status worked out from their design, request, review and
// result, and the review and unlink writes.
import { describe, expect, it } from "vitest";
import { CANDIDATE_BATCH, CANDIDATE_LIMIT, LAST_WEEK_ROWS, makeSatelliteStore } from "../../../functions/_shared/socialytics-api/satellite-store";
import { copyHash } from "../../../functions/_shared/satellite/status";
import type { AuthContext } from "../../../functions/_shared/api/router";
import { decodeCursor } from "../../../functions/_shared/api/cursor";
import { eqs, fakeDb, op, type FakeAnswer, type FakeCall } from "../../support/dbFake";

const CLIENT = "00000000-0000-4000-8000-0000000000aa";
const KEY = "00000000-0000-4000-8000-0000000000kk";
const NOW = new Date("2026-12-09T08:00:00Z");

const auth = (over: Partial<AuthContext> = {}): AuthContext => ({
  kind: "key", keyId: KEY, keyHash: "hash", scopes: ["read", "run"], clients: { all: false, ids: new Set<string>(), allows: () => false } as unknown as AuthContext["clients"], ...over,
});

const site = { client_id: CLIENT, site_id: 24, domain: "veteransnewsdaily.com", platforms: ["Facebook"], posts_per_week: 3, review_required: true, paused: false, callback_url: null, setup_status: "ready", setup_error: null, setup_at: null, linked_by: "u-1", linked_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", clients: { name: "Veterans News Daily", language: "en", timezone: "America/New_York", archived_at: null } };
const post = (n: number, created_at = `2026-12-08T0${n}:00:00+00:00`) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, client_id: CLIENT, plan_id: "plan-1", post_key: `post:p-${n}`, post_date: "2026-12-15", posting_time: "09:00", platform: "Facebook", format: "image",
  copy: `Copy ${n}`, hashtags: [], cta: null, article: { article_id: n, title: `Article ${n}`, url: `https://veteransnewsdaily.com/a-${n}/` }, created_at, updated_at: `2026-12-08T1${n}:00:00+00:00`,
});

interface World { posts?: ReturnType<typeof post>[] | ((call: FakeCall) => ReturnType<typeof post>[]); iterations?: unknown[]; requests?: unknown[]; reviews?: unknown[]; results?: unknown[]; key?: unknown }
function world(w: World = {}) {
  return fakeDb((call: FakeCall): FakeAnswer => {
    const writes = call.ops.some(([n]) => ["insert", "upsert", "update", "delete"].includes(n));
    if (writes) return { data: null };
    if (call.table === "api_keys") return { data: w.key ?? null };
    if (call.table === "satellite_sites") return { data: op(call, "maybeSingle") ? site : [site] };
    if (call.table === "calendar_posts") {
      const rows = typeof w.posts === "function" ? w.posts(call) : w.posts ?? [];
      return { data: op(call, "maybeSingle") ? rows[0] ?? null : rows };
    }
    if (call.table === "post_iterations") return { data: w.iterations ?? [] };
    // Like PostgREST, the status filter keeps the open requests only.
    if (call.table === "design_requests") return { data: ((w.requests ?? []) as Array<{ status: string }>).filter((r) => !eqs(call).status || r.status === eqs(call).status) };
    if (call.table === "satellite_post_reviews") return { data: w.reviews ?? [] };
    if (call.table === "satellite_post_results") return { data: w.results ?? [] };
    return { data: null };
  });
}
const store = (db: unknown) => makeSatelliteStore(db as never, () => NOW);

describe("reachesSatellites", () => {
  it("answers false reach for a key without the satellites company", async () => {
    const { db, calls } = world({ key: { company_slugs: ["acme"], owner_user_id: null } });
    expect(await store(db).reachesSatellites(auth())).toBe(false);
    expect(eqs(calls.find((c) => c.table === "api_keys")!)).toEqual({ id: KEY });
  });

  it("answers true for the Satellites key and for the admin, and false for a personal key", async () => {
    expect(await store(world({ key: { company_slugs: ["satellites"], owner_user_id: null } }).db).reachesSatellites(auth())).toBe(true);
    const admin = world();
    expect(await store(admin.db).reachesSatellites(auth({ kind: "admin", keyId: null }))).toBe(true);
    expect(admin.calls).toEqual([]);
    expect(await store(world({ key: { company_slugs: ["satellites"], owner_user_id: "u-9" } }).db).reachesSatellites(auth())).toBe(false);
  });
});

const HASH_1 = await copyHash(post(1));

describe("posts", () => {
  // p1 approved as it stands (ready), p2 designed and not reviewed (needs_review), p3 being designed, p4 posted.
  const posts = [1, 2, 3, 4].map((n) => post(n));
  const facts = {
    posts,
    iterations: [
      { id: "it-1", client_id: CLIENT, calendar_post_key: "post:p-1", media_urls: ["https://cdn.example.com/1.png"], created_at: "2026-12-08T12:00:00Z" },
      { id: "it-2", client_id: CLIENT, calendar_post_key: "post:p-2", media_urls: ["https://cdn.example.com/2.png"], created_at: "2026-12-08T12:00:00Z" },
    ],
    requests: [{ client_id: CLIENT, calendar_post_key: "post:p-3", status: "preparing" }, { client_id: CLIENT, calendar_post_key: "post:p-2", status: "ready" }],
    reviews: [{ post_id: posts[0].id, decision: "approved", note: null, iteration_id: "it-1", copy_hash: HASH_1, copy_at: posts[0].updated_at, decided_at: "2026-12-09T07:00:00Z" }],
    results: [{ post_id: posts[3].id, status: "posted", post_url: "https://facebook.com/p/4", posted_at: "2026-12-09T07:30:00Z", error: null, reported_at: "2026-12-09T07:31:00Z" }],
  };

  it("filters posts by status after computing it", async () => {
    const { db, calls } = world(facts);
    const { data: all, next_cursor } = await store(db).posts({ siteId: 24 }, { limit: 10, cursor: null });
    expect(next_cursor).toBeNull();
    expect(all.map((p) => [p.id, p.status])).toEqual([[posts[0].id, "ready"], [posts[1].id, "needs_review"], [posts[2].id, "designing"], [posts[3].id, "posted"]]);
    expect(all[0]).toMatchObject({ site_id: 24, timezone: "America/New_York", selected: { id: "it-1" }, review: { decision: "approved" }, article: { article_id: 1 } });

    const ready = await store(db).posts({ siteId: 24, status: "ready", from: "2026-12-14", to: "2026-12-20" }, { limit: 10, cursor: null });
    expect(ready).toEqual({ data: [expect.objectContaining({ id: posts[0].id })], next_cursor: null });
    // The status is never a column: the candidates are the site's posts in the window, read in a batch.
    const read = calls.filter((c) => c.table === "calendar_posts").at(-1)!;
    expect(eqs(read)).toEqual({ client_id: CLIENT });
    expect(op(read, "gte")).toEqual(["post_date", "2026-12-14"]);
    expect(op(read, "lte")).toEqual(["post_date", "2026-12-20"]);
    expect(op(read, "limit")).toEqual([CANDIDATE_BATCH]);
  });

  it("reads further candidates when a batch has too few matches, and stops at a full page", async () => {
    const filler = Array.from({ length: CANDIDATE_BATCH }, (_, i) => ({ ...post(3), id: `filler-${i}`, post_key: `post:filler-${i}` }));
    const { db, calls } = world({ ...facts, posts: (call) => (op(call, "or") ? posts : filler) });
    const page = await store(db).posts({ status: "needs_review" }, { limit: 1, cursor: null });
    // The fillers have no design (no_design); the second batch, read after the last filler, holds p2.
    expect(page.data.map((p) => p.id)).toEqual([posts[1].id]);
    expect(page.next_cursor).toBeNull();
    const reads = calls.filter((c) => c.table === "calendar_posts");
    expect(reads).toHaveLength(2);
    expect(op(reads[1], "or")?.[0]).toContain(`id.lt.filler-${CANDIDATE_BATCH - 1}`);
  });

  it("gives a full page the cursor of its last post", async () => {
    const { db } = world(facts);
    const page = await store(db).posts({ siteId: 24 }, { limit: 2, cursor: null });
    expect(page.data.map((p) => p.id)).toEqual([posts[0].id, posts[1].id]);
    expect(decodeCursor(page.next_cursor)).toEqual({ c: posts[1].created_at, i: posts[1].id });
  });

  it("ends a page at the candidate limit with a cursor after the last post looked at, and the next call goes on from there", async () => {
    // Each read up to the limit is a batch of posts with no design (no_design); a read after the last of them holds the four posts.
    let batch = 0;
    const capBatch = `filler-${CANDIDATE_LIMIT / CANDIDATE_BATCH}-`;
    const { db, calls } = world({
      ...facts,
      posts: (call) => {
        if (String(op(call, "or")?.[0] ?? "").includes(capBatch)) return posts;
        batch += 1;
        return Array.from({ length: CANDIDATE_BATCH }, (_, i) => ({ ...post(3), id: `filler-${batch}-${i}`, post_key: `post:filler-${batch}-${i}` }));
      },
    });
    const first = await store(db).posts({ status: "needs_review" }, { limit: 10, cursor: null });
    expect(first.data).toEqual([]);
    expect(calls.filter((c) => c.table === "calendar_posts")).toHaveLength(CANDIDATE_LIMIT / CANDIDATE_BATCH);
    const last = `filler-${CANDIDATE_LIMIT / CANDIDATE_BATCH}-${CANDIDATE_BATCH - 1}`;
    expect(decodeCursor(first.next_cursor)).toEqual({ c: post(3).created_at, i: last });

    const next = await store(db).posts({ status: "needs_review" }, { limit: 10, cursor: decodeCursor(first.next_cursor) });
    expect(next).toEqual({ data: [expect.objectContaining({ id: posts[1].id })], next_cursor: null });
    expect(op(calls.filter((c) => c.table === "calendar_posts").at(-1)!, "or")?.[0]).toContain(`id.lt.${last}`);
  });

  it("lists nothing for a site that is not linked", async () => {
    const { db, calls } = fakeDb((call) => ({ data: call.table === "satellite_sites" ? null : [post(1)] }));
    expect(await store(db).posts({ siteId: 99 }, { limit: 10, cursor: null })).toEqual({ data: [], next_cursor: null });
    expect(calls.some((c) => c.table === "calendar_posts")).toBe(false);
  });
});

describe("writes", () => {
  it("records a review with the selected design and the copy it saw, then works the status out again", async () => {
    const p = post(2);
    const { db, calls } = world({ posts: [p], iterations: [{ id: "it-2", client_id: CLIENT, calendar_post_key: p.post_key, media_urls: ["https://cdn.example.com/2.png"], created_at: "2026-12-08T12:00:00Z" }] });
    const out = await store(db).review(p.id, "approved", "Looks right.");
    expect(out?.status).toBe("ready");
    const write = calls.find((c) => c.table === "satellite_post_reviews" && op(c, "upsert"))!;
    expect(op(write, "upsert")).toEqual([
      { client_id: CLIENT, post_id: p.id, decision: "approved", note: "Looks right.", iteration_id: "it-2", copy_hash: await copyHash(p), copy_at: p.updated_at, decided_at: NOW.toISOString() },
      { onConflict: "post_id" },
    ]);
  });

  describe("an approval stands until the copy or the design changes (Review Focus 3)", () => {
    const p = { ...post(2), hashtags: ["#veterans"], cta: "Read the article" };
    const designed = (id: string) => [{ id, client_id: CLIENT, calendar_post_key: p.post_key, media_urls: [`https://cdn.example.com/${id}.png`], created_at: "2026-12-08T12:00:00Z" }];
    const approvedWorld = async (now: typeof p, design = "it-2") => {
      const approval = { post_id: p.id, decision: "approved", note: null, iteration_id: "it-2", copy_hash: await copyHash(p), copy_at: p.updated_at, decided_at: "2026-12-09T07:00:00Z" };
      return world({ posts: [now], iterations: designed(design), reviews: [approval] });
    };

    it("keeps the approval through a move to another day and time", async () => {
      const moved = { ...p, post_date: "2026-12-17", posting_time: "14:30", updated_at: "2026-12-09T09:00:00+00:00" };
      expect((await store((await approvedWorld(moved)).db).post(p.id))?.status).toBe("ready");
    });

    it("sets the approval aside after a copy edit", async () => {
      expect((await store((await approvedWorld({ ...p, copy: "Edited copy." })).db).post(p.id))?.status).toBe("needs_review");
      expect((await store((await approvedWorld({ ...p, hashtags: [] })).db).post(p.id))?.status).toBe("needs_review");
      expect((await store((await approvedWorld({ ...p, cta: "Learn more" })).db).post(p.id))?.status).toBe("needs_review");
    });

    it("sets the approval aside after a new design", async () => {
      expect((await store((await approvedWorld(p, "it-3")).db).post(p.id))?.status).toBe("needs_review");
    });
  });

  it("keeps a reported result, and answers null for a post that is not a Satellite post", async () => {
    const p = post(1);
    const { db, calls } = world({ posts: [p] });
    const out = await store(db).result(p.id, { status: "failed", error: "Token expired." });
    expect(out?.status).toBe("post_failed");
    const write = calls.find((c) => c.table === "satellite_post_results" && op(c, "upsert"))!;
    expect(op(write, "upsert")).toEqual([
      { post_id: p.id, client_id: CLIENT, status: "failed", post_url: null, posted_at: null, error: "Token expired.", reported_at: NOW.toISOString() },
      { onConflict: "post_id" },
    ]);
    const none = world({ posts: [] });
    expect(await store(none.db).result("00000000-0000-4000-8000-000000000999", { status: "posted" })).toBeNull();
    expect(none.calls.some((c) => op(c, "upsert"))).toBe(false);
  });

  const link = {
    site_id: 24, domain: "veteransnewsdaily.com", platforms: ["Facebook"], callback_key_hash: "hash", linked_by: "u-1",
    client: { name: "Veterans News Daily", website_url: "https://veteransnewsdaily.com", language: "en", timezone: "America/New_York", created_by: "u-1" },
  };
  const linking = (client: unknown) => fakeDb((call: FakeCall): FakeAnswer => {
    if (call.table === "clients" && op(call, "insert")) return { data: { id: CLIENT } };
    if (call.table === "clients") return { data: client };
    if (call.table === "satellite_sites") return { data: site };
    return { data: null };
  });
  const writesOf = (calls: FakeCall[]) => calls.filter((c) => c.ops.some(([n]) => ["insert", "upsert", "update", "delete"].includes(n)));

  it("links a new site: makes the client with its site id, then the site row", async () => {
    const { db, calls } = linking(null);
    expect(await store(db).linkSite(link)).toMatchObject({ created: true, site: { site_id: 24, client_id: CLIENT } });
    const [client, row] = writesOf(calls);
    expect(op(client, "insert")).toEqual([{ ...link.client, satellite_site_id: 24 }]);
    expect(op(row, "insert")).toEqual([{ client_id: CLIENT, site_id: 24, domain: "veteransnewsdaily.com", platforms: ["Facebook"], callback_key_hash: "hash", linked_by: "u-1" }]);
  });

  it("answers a linked site as it is, and links an unlinked one again on its kept history with the client's new details", async () => {
    const already = linking({ id: CLIENT, archived_at: null });
    expect(await store(already.db).linkSite(link)).toMatchObject({ created: false, site: { site_id: 24 } });
    expect(writesOf(already.calls)).toEqual([]);

    const again = linking({ id: CLIENT, archived_at: "2026-12-05T00:00:00Z" });
    expect(await store(again.db).linkSite(link)).toMatchObject({ created: true });
    const [row, client] = writesOf(again.calls);
    expect(op(row, "upsert")).toEqual([
      { client_id: CLIENT, site_id: 24, domain: "veteransnewsdaily.com", platforms: ["Facebook"], callback_key_hash: "hash", linked_by: "u-1", paused: false, linked_at: NOW.toISOString(), updated_at: NOW.toISOString() },
      { onConflict: "client_id" },
    ]);
    expect(op(client, "update")).toEqual([{ name: "Veterans News Daily", website_url: "https://veteransnewsdaily.com", language: "en", timezone: "America/New_York", archived_at: null }]);
    expect(eqs(client)).toEqual({ id: CLIENT });
    expect(writesOf(again.calls).some((c) => op(c, "insert"))).toBe(false);
  });

  it("unlinks a site by archiving its client and keeps the site, its posts, reviews and results", async () => {
    const { db, calls } = world();
    expect(await store(db).unlinkSite(24)).toBe(true);
    const writes = calls.filter((c) => c.ops.some(([n]) => ["insert", "upsert", "update", "delete"].includes(n)));
    expect(writes.map((c) => c.table)).toEqual(["clients"]);
    expect(op(writes[0], "update")).toEqual([{ archived_at: NOW.toISOString() }]);
    expect(eqs(writes[0])).toEqual({ id: CLIENT });
    expect(op(writes[0], "is")).toEqual(["archived_at", null]);
  });
});

describe("what the site routes read and write", () => {
  it("reads every site's newest week plan in one bounded query", async () => {
    const other = "00000000-0000-4000-8000-0000000000bb";
    const { db, calls } = fakeDb((call: FakeCall): FakeAnswer => ({
      data: call.table !== "calendar_plans" ? null : [
        { client_id: CLIENT, week_start: "2026-12-14", status: "queued", error: null },
        { client_id: other, week_start: "2026-12-07", status: "failed", error: "No new articles to post about this week." },
        { client_id: CLIENT, week_start: "2026-12-07", status: "ready", error: null },
      ],
    }));
    const weeks = await store(db).lastWeeks([CLIENT, other]);
    expect([...weeks]).toEqual([
      [CLIENT, { week_start: "2026-12-14", status: "queued", reason: null }],
      [other, { week_start: "2026-12-07", status: "failed", reason: "No new articles to post about this week." }],
    ]);
    expect(calls).toHaveLength(1);
    expect(op(calls[0], "select")).toEqual(["client_id, week_start, status, error"]);
    expect(op(calls[0], "in")).toEqual(["client_id", [CLIENT, other]]);
    expect(op(calls[0], "gte")).toEqual(["week_start", "2026-09-16"]);
    expect(op(calls[0], "order")).toEqual(["week_start", { ascending: false }]);
    expect(op(calls[0], "limit")).toEqual([2 * LAST_WEEK_ROWS]);
    expect(await store(db).lastWeeks([])).toEqual(new Map());
    expect(calls).toHaveLength(1);
  });

  it("marks a site's setup queued, leaving a running one as it is", async () => {
    const { db, calls } = fakeDb(() => ({ data: null }));
    await store(db).setupQueued(CLIENT);
    expect(op(calls[0], "update")).toEqual([{ setup_status: "queued", setup_error: null, updated_at: NOW.toISOString() }]);
    expect(eqs(calls[0])).toEqual({ client_id: CLIENT });
    expect(op(calls[0], "in")).toEqual(["setup_status", ["ready", "failed"]]);
  });

  it("writes a brand correction as one the setup never overwrites, with where it came from", async () => {
    const { db, calls } = fakeDb((call: FakeCall): FakeAnswer => {
      if (call.table === "satellite_sites") return { data: site };
      if (call.table === "clients") return { data: { logo_url: null, brand_identity: { primary_color: "#111111", tone_of_voice: "Old" }, content_pillars: [], field_sources: {}, harvested_design_references: [] } };
      if (call.table === "rpc:lifecycle_write_client") return { data: { written: ["brand_identity", "content_pillars"], skipped: [] } };
      return { data: null };
    });
    const out = await store(db).updateBrand(24, { tone_of_voice: "New", pillars: [{ name: "Benefits", description: null }] });
    expect(out).toMatchObject({ brand: { brand_identity: { primary_color: "#111111" } } });
    const rpc = calls.find((c) => c.table === "rpc:lifecycle_write_client")!;
    expect(op(rpc, "rpc")).toEqual([{
      p_client: CLIENT, p_by: "portal",
      p_fields: { brand_identity: { primary_color: "#111111", tone_of_voice: "New" }, content_pillars: [{ name: "Benefits", description: null }], _from: { brand_identity: "satellites_api", content_pillars: "satellites_api" } },
    }]);
    expect(await store(fakeDb(() => ({ data: null })).db).updateBrand(99, { tone_of_voice: "New" })).toBeNull();
  });
});
