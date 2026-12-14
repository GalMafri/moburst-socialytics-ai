// @vitest-environment node
// The Satellite week and post routes (spec 2026-12-09-satellite-publisher-design.md, sections 5 and 6) through the
// API's own request path: listing and reading posts, a copy edit, approve and reject on the current design and copy,
// a redesign and a rewrite (paid, so refused while Satellite spending is off), results, and planning a week now.
import { describe, expect, it, vi } from "vitest";
import { handleRequest, type CoreDeps } from "../../functions/_shared/api/core";
import { hashKey } from "../../functions/_shared/api/keys";
import type { CallResult } from "../../functions/_shared/invoke";
import { satellitePostStatus, type ReviewRow, type ResultRow } from "../../functions/_shared/satellite/status";
import { DEFAULT_CAPS, SPEND_OFF } from "../../functions/_shared/satellite/spend";
import type { CalendarPostRow } from "../../functions/_shared/socialytics-api/actions";
import type { SatellitePostFilters, SatellitePostRow, SatelliteSiteRow, SatelliteStore } from "../../functions/_shared/socialytics-api/satellite-store";
import type { Page } from "../../functions/_shared/socialytics-api/store";
import { satelliteRoutes, type SatelliteRouteDeps } from "../../functions/api/routes-satellite";
import { CardError } from "../../functions/_shared/satellite/cards/text";

const OWNER = "00000000-0000-4000-8000-0000000000aa";
const NOW = "2026-12-09T08:00:00.000Z";
const SAT_KEY = "soc_satellites", OTHER_KEY = "soc_other", READ_KEY = "soc_read";
const P1 = "11111111-1111-4111-8111-111111111111", P2 = "22222222-2222-4222-8222-222222222222", P3 = "33333333-3333-4333-8333-333333333333";
const DESIGN = { id: "it-1", media_urls: ["https://cdn.example.com/p1.png"] };
const ARTICLE = { article_id: 901, title: "Ten ways to save on rent", url: "https://site24.example.com/rent" };

const site = (siteId: number, over: Partial<SatelliteSiteRow> = {}): SatelliteSiteRow => ({
  client_id: `c-${siteId}`, site_id: siteId, domain: `site${siteId}.example.com`, platforms: ["Facebook"], posts_per_week: 3, review_required: true, paused: false, callback_url: null,
  setup_status: "ready", setup_error: null, setup_at: NOW, linked_by: OWNER, linked_at: NOW, updated_at: NOW, client: { name: `Site ${siteId}`, language: "en", timezone: "America/New_York" }, ...over,
});

type Row = Omit<SatellitePostRow, "status">;
const withStatus = (p: Row): SatellitePostRow => ({
  ...p, status: satellitePostStatus({ copyHash: p.copy_hash, selected: p.selected, openRequest: p.open_request, review: p.review, result: p.result, reviewRequired: p.review_required }),
});
const post = (id: string, over: Partial<Row> = {}): SatellitePostRow => withStatus({
  id, client_id: "c-24", plan_id: "plan-1", post_key: `post:${id}`, post_date: "2026-12-16", posting_time: "09:30", platform: "Facebook", format: "image",
  copy: "Rent is the biggest bill most people pay.", hashtags: ["#rent"], cta: "Read it: https://site24.example.com/rent", article: ARTICLE,
  created_at: NOW, updated_at: NOW, site_id: 24, timezone: "America/New_York", review_required: true, copy_hash: "hash-1",
  selected: DESIGN, open_request: false, review: null, result: null, ...over,
});

/** The store in memory: one linked site (24), its posts, and what the routes wrote. */
function memoryStore(posts: SatellitePostRow[], sites: SatelliteSiteRow[] = [site(24)]) {
  const byId = new Map(posts.map((p) => [p.id, p]));
  const lists: Array<{ f: SatellitePostFilters; page: Page }> = [];
  const reviews: Array<{ id: string; decision: string; note: string | null }> = [];
  const results: Array<{ id: string; body: unknown }> = [];
  const none = async () => { throw new Error("not used by the post routes"); };
  const store: SatelliteStore = {
    reachesSatellites: async (auth) => auth.kind === "admin" || auth.keyId === "k-sat",
    sites: async () => sites,
    site: async (id) => sites.find((s) => s.site_id === id) ?? null,
    clientOfSite: async (id) => sites.find((s) => s.site_id === id)?.client_id ?? null,
    linkSite: none, updateSite: none, unlinkSite: none, setupQueued: none, brand: none, updateBrand: none,
    lastWeeks: async () => new Map(),
    posts: async (f, page) => {
      lists.push({ f, page });
      const data = [...byId.values()].filter((p) => (f.siteId === undefined || p.site_id === f.siteId) && (!f.status || p.status === f.status) && (!f.from || p.post_date >= f.from) && (!f.to || p.post_date <= f.to));
      return { data, next_cursor: "cursor-after-the-cap" };
    },
    post: async (id) => byId.get(id) ?? null,
    review: async (id, decision, note) => {
      const p = byId.get(id);
      if (!p) return null;
      reviews.push({ id, decision, note });
      const review: ReviewRow = { decision, note, iteration_id: p.selected?.id ?? null, copy_hash: p.copy_hash, copy_at: p.updated_at, decided_at: NOW };
      const next = withStatus({ ...p, review });
      byId.set(id, next);
      return next;
    },
    result: async (id, body) => {
      const p = byId.get(id);
      if (!p) return null;
      results.push({ id, body });
      const result: ResultRow = { status: body.status, post_url: body.post_url ?? null, posted_at: body.posted_at ?? null, error: body.error ?? null, reported_at: NOW };
      const next = withStatus({ ...p, result });
      byId.set(id, next);
      return next;
    },
  };
  return { store, byId, lists, reviews, results };
}

const answer = (status: number, data: unknown): CallResult => ({ ok: status >= 200 && status < 300, status, data, text: JSON.stringify(data) });

async function app(o: { posts?: SatellitePostRow[]; sites?: SatelliteSiteRow[]; spend?: boolean; answers?: Record<string, CallResult>; actor?: string | null; requeue?: string | null; now?: string; cardsFail?: Error } = {}) {
  const mem = memoryStore(o.posts ?? [post(P1)], o.sites);
  const calls: Array<{ name: string; body: Record<string, unknown>; actAs: string }> = [];
  const requeued: Array<{ clientId: string; planId: string }> = [];
  const cards: Array<{ post: unknown; opts: unknown }> = [];
  const cal: CalendarPostRow = {
    client_id: "c-24", post_key: `post:${P1}`, report_id: null, platform: "Facebook", format: "image", pillar: "Money", copy: "Rent is the biggest bill most people pay.",
    cta: "Read it: https://site24.example.com/rent", visual_direction: "A key on a kitchen table.", rationale: "The article's first tip, as a question.",
  };
  const satellite: SatelliteRouteDeps = {
    store: mem.store,
    satellites: { getSite: async () => { throw new Error("not used by the post routes"); } },
    spendOn: async () => o.spend ?? true,
    caps: async () => DEFAULT_CAPS,
    queueJob: async () => { throw new Error("not used by the post routes"); },
    call: async (name, body, actAs) => {
      const b = body as Record<string, unknown>;
      calls.push({ name, body: b, actAs });
      const key = b.action ? `${name} ${b.action}` : name;
      return o.answers?.[key] ?? answer(200, { ok: true });
    },
    actingUser: async () => (o.actor === undefined ? OWNER : o.actor),
    calendarPost: async (clientId, postKey) => (clientId === cal.client_id && postKey === cal.post_key ? cal : null),
    requeuePack: async (clientId, planId) => { requeued.push({ clientId, planId }); return o.requeue ?? null; },
    makeCards: async (post, opts) => {
      cards.push({ post, opts });
      if (o.cardsFail) throw o.cardsFail;
      // Like cards/make.ts: the cards become the post's design in use.
      const p = mem.byId.get(post.id)!;
      mem.byId.set(post.id, withStatus({ ...p, selected: { id: "it-cards", media_urls: ["https://cdn.example.com/cards/1.png"] } }));
      return { iterationId: "it-cards", slides: 1 };
    },
    now: () => new Date(o.now ?? NOW),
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
    return { status: res.status, body: await res.json() };
  };
  return { send, calls, mem, requeued, cards };
}

const WRITES: Array<[string, string, unknown]> = [
  ["POST", "/v1/satellite/sites/24/weeks", {}], ["PATCH", `/v1/satellite/posts/${P1}`, { copy: "New copy" }], ["POST", `/v1/satellite/posts/${P1}/approve`, {}],
  ["POST", `/v1/satellite/posts/${P1}/reject`, { note: "Off brand" }], ["POST", `/v1/satellite/posts/${P1}/redesign`, {}], ["POST", `/v1/satellite/posts/${P1}/rewrite`, { note: "Shorter" }],
  ["POST", `/v1/satellite/posts/${P1}/results`, { status: "posted" }],
];

describe("who reaches the week and post routes", () => {
  it("refuses a key without the satellites company with 403, and a read key a write", async () => {
    const { send, calls, mem } = await app();
    for (const [method, path, body] of [["GET", "/v1/satellite/posts"], ["GET", `/v1/satellite/posts/${P1}`], ...WRITES] as Array<[string, string, unknown]>) {
      const r = await send(method, path, body, OTHER_KEY);
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", message: "This route is for the Satellites key." });
    }
    for (const [method, path, body] of WRITES) expect((await send(method, path, body, READ_KEY)).status, `${method} ${path}`).toBe(403);
    expect((await send("GET", "/v1/satellite/posts", undefined, READ_KEY)).status).toBe(200);
    expect(calls).toEqual([]);
    expect(mem.reviews).toEqual([]);
    expect(mem.results).toEqual([]);
  });

  it("answers 404 for a post that is not a linked site's", async () => {
    const { send, calls } = await app();
    for (const [method, path, body] of [["GET", `/v1/satellite/posts/${P2}`], ...WRITES.slice(1).map(([m, p, b]) => [m, p.replace(P1, P2), b])] as Array<[string, string, unknown]>) {
      const r = await send(method, path, body);
      expect(r.status, `${method} ${path}`).toBe(404);
    }
    expect(calls).toEqual([]);
  });
});

describe("reading posts", () => {
  it("lists ready posts for one site between two dates", async () => {
    const approved: ReviewRow = { decision: "approved", note: null, iteration_id: "it-1", copy_hash: "hash-1", copy_at: NOW, decided_at: NOW };
    const { send, mem } = await app({
      posts: [post(P1, { review: approved }), post(P2, { post_date: "2026-12-30", review: approved }), post(P3)],
    });
    const r = await send("GET", "/v1/satellite/posts?site_id=24&status=ready&from=2026-12-14&to=2026-12-20&limit=10");
    expect(r.status).toBe(200);
    expect(mem.lists).toEqual([{ f: { siteId: 24, status: "ready", from: "2026-12-14", to: "2026-12-20" }, page: { limit: 10, cursor: null } }]);
    expect(r.body).toEqual({
      data: [{
        id: P1, site_id: 24, client_id: "c-24", week_start: "2026-12-14", post_date: "2026-12-16", posting_time: "09:30", timezone: "America/New_York",
        platform: "Facebook", format: "image", copy: "Rent is the biggest bill most people pay.", hashtags: ["#rent"], cta: "Read it: https://site24.example.com/rent",
        link: "https://site24.example.com/rent", media_urls: ["https://cdn.example.com/p1.png"], status: "ready", article: ARTICLE,
        review: { decision: "approved", note: null, decided_at: NOW }, result: null, updated_at: NOW,
      }],
      // The store's own cursor (past its candidate cap) is passed on as it is.
      next_cursor: "cursor-after-the-cap",
    });
  });

  it("refuses a filter it cannot read", async () => {
    const { send, mem } = await app();
    const refused = async (query: string, message: string) => {
      const r = await send("GET", `/v1/satellite/posts?${query}`);
      expect(r.status, query).toBe(400);
      expect(r.body.error.message).toBe(message);
    };
    await refused("site_id=abc", "site_id must be a whole number above 0.");
    await refused("status=published", "status must be one of designing, no_design, needs_review, ready, rejected, posted, post_failed, skipped.");
    await refused("from=2026-13-01", "from must be a date (yyyy-mm-dd).");
    await refused("from=2026-12-20&to=2026-12-14", "from must be on or before to.");
    expect(mem.lists).toEqual([]);
  });

  it("reads one post with no article and no design", async () => {
    const { send } = await app({ posts: [post(P1, { article: null, selected: null })] });
    const r = await send("GET", `/v1/satellite/posts/${P1}`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ id: P1, status: "no_design", article: null, link: null, media_urls: [] });
  });
});

describe("editing the copy", () => {
  it("saves copy, hashtags and the CTA through the calendar's copy save", async () => {
    const { send, calls } = await app();
    const r = await send("PATCH", `/v1/satellite/posts/${P1}`, { copy: "  Rent eats a third of a paycheck.  ", hashtags: ["#rent", " #money "], cta: "Read the tips" });
    expect(r.status).toBe(200);
    expect(calls).toEqual([{
      name: "calendar-posts", actAs: OWNER,
      body: { action: "save_copy", client_id: "c-24", calendar_post_key: `post:${P1}`, post_copy: "Rent eats a third of a paycheck.", hashtags: ["#rent", "#money"], cta: "Read the tips", source: "calendar" },
    }]);
    expect(r.body.data).toMatchObject({ id: P1 });
  });

  it("keeps the copy when only the hashtags change, and refuses an empty edit", async () => {
    const { send, calls } = await app();
    expect((await send("PATCH", `/v1/satellite/posts/${P1}`, { hashtags: ["#rent"] })).status).toBe(200);
    expect(calls[0].body).toEqual({ action: "save_copy", client_id: "c-24", calendar_post_key: `post:${P1}`, post_copy: "Rent is the biggest bill most people pay.", hashtags: ["#rent"], source: "calendar" });
    const empty = await send("PATCH", `/v1/satellite/posts/${P1}`, {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.message).toBe("Send copy, hashtags or cta.");
    const blank = await send("PATCH", `/v1/satellite/posts/${P1}`, { copy: "   " });
    expect(blank.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it("passes a refusal from the copy save on as a refusal, never a 500", async () => {
    const { send } = await app({ answers: { "calendar-posts save_copy": answer(409, { error: "This post changed." }) } });
    const r = await send("PATCH", `/v1/satellite/posts/${P1}`, { copy: "New copy" });
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "This post changed." });
  });
});

describe("review", () => {
  it("approves the current design and copy", async () => {
    const { send, mem } = await app();
    const r = await send("POST", `/v1/satellite/posts/${P1}/approve`);
    expect(r.status).toBe(200);
    expect(mem.reviews).toEqual([{ id: P1, decision: "approved", note: null }]);
    expect(r.body.data).toMatchObject({ id: P1, status: "ready", review: { decision: "approved", note: null, decided_at: NOW } });
  });

  it("refuses to approve a post with no design", async () => {
    const { send, mem } = await app({ posts: [post(P1, { selected: null, open_request: true }), post(P2, { selected: { id: "it-2", media_urls: [] } })] });
    for (const id of [P1, P2]) {
      const r = await send("POST", `/v1/satellite/posts/${id}/approve`);
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual({ code: "conflict", message: "There is no design to approve yet." });
    }
    expect(mem.reviews).toEqual([]);
  });

  it("rejects with a note, and works while spending is off", async () => {
    const { send, mem } = await app({ spend: false });
    const r = await send("POST", `/v1/satellite/posts/${P1}/reject`, { note: "  The picture is off brand.  " });
    expect(r.status).toBe(200);
    expect(mem.reviews).toEqual([{ id: P1, decision: "rejected", note: "The picture is off brand." }]);
    expect(r.body.data).toMatchObject({ status: "rejected", review: { decision: "rejected", note: "The picture is off brand." } });
    expect((await send("POST", `/v1/satellite/posts/${P1}/approve`)).status).toBe(200);
  });
});

describe("redesign", () => {
  it("makes new text cards now, with the note, and answers with the post's new design", async () => {
    const { send, calls, cards } = await app();
    const r = await send("POST", `/v1/satellite/posts/${P1}/redesign`, { note: "Lead with the number." });
    expect(r.status).toBe(202);
    expect(cards).toEqual([{
      post: { id: P1, client_id: "c-24", post_key: `post:${P1}`, platform: "Facebook", format: "image", copy: "Rent is the biggest bill most people pay." },
      opts: { actAs: OWNER, actor: "api", executionId: P1, note: "Lead with the number." },
    }]);
    // No design request: the cards are made in the request.
    expect(calls).toEqual([]);
    expect(r.body.data).toMatchObject({ id: P1, media_urls: ["https://cdn.example.com/cards/1.png"], status: "needs_review" });
  });

  it("refuses a redesign while a design from before the cards is still being made", async () => {
    const { send, cards } = await app({ posts: [post(P1, { open_request: true })] });
    const r = await send("POST", `/v1/satellite/posts/${P1}/redesign`, {});
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "A design is already being made." });
    expect(cards).toEqual([]);
  });

  it("refuses a video post", async () => {
    const { send, cards } = await app({ posts: [post(P1, { format: "Reel", platform: "Instagram" })] });
    const r = await send("POST", `/v1/satellite/posts/${P1}/redesign`, {});
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "Video is not made in this release." });
    expect(cards).toEqual([]);
  });

  it("answers 502 in plain words when the card words fail their checks", async () => {
    const { send } = await app({ cardsFail: new CardError("The card words did not pass their checks: Slide 2: \"40\" is not written that way in the post.") });
    const r = await send("POST", `/v1/satellite/posts/${P1}/redesign`, {});
    expect(r.status).toBe(502);
    expect(r.body.error).toEqual({ code: "upstream_failed", message: "The design could not be made: The card words did not pass their checks: Slide 2: \"40\" is not written that way in the post." });
  });
});

describe("rewrite", () => {
  it("writes the copy again from the note and saves it as a regeneration", async () => {
    const { send, calls } = await app({ answers: { "regenerate-post-copy": answer(200, { post: { caption_angle: "Rent is a third of your pay. Here is how to cut it.", CTA: "Read the tips", hashtags: ["#rent", "#budget"] } }) } });
    const r = await send("POST", `/v1/satellite/posts/${P1}/rewrite`, { note: "Shorter, and lead with the number." });
    expect(r.status).toBe(200);
    expect(calls).toEqual([
      {
        name: "regenerate-post-copy", actAs: OWNER,
        body: {
          client_id: "c-24", platform: "Facebook", concept: "The article's first tip, as a question.", pillar: "Money", format: "image",
          current_copy: "Rent is the biggest bill most people pay.", current_cta: "Read it: https://site24.example.com/rent", current_visual: "A key on a kitchen table.", note: "Shorter, and lead with the number.",
        },
      },
      {
        name: "calendar-posts", actAs: OWNER,
        body: {
          action: "save_copy", client_id: "c-24", report_id: null, calendar_post_key: `post:${P1}`, platform: "Facebook", format: "image",
          post_copy: "Rent is a third of your pay. Here is how to cut it.", hashtags: ["#rent", "#budget"], cta: "Read the tips",
          source: "regeneration", note: "Shorter, and lead with the number.", previous_copy: "Rent is the biggest bill most people pay.",
        },
      },
    ]);
  });

  it("needs a note, and saves nothing when no copy came back", async () => {
    const { send, calls } = await app({ answers: { "regenerate-post-copy": answer(500, { error: "Failed to parse copy from AI response" }) } });
    const none = await send("POST", `/v1/satellite/posts/${P1}/rewrite`, {});
    expect(none.status).toBe(400);
    expect(none.body.error.message).toBe("note must be 1 to 2000 characters.");
    // The function's failure is logged for the team, and answered as an upstream failure.
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await send("POST", `/v1/satellite/posts/${P1}/rewrite`, { note: "Shorter" });
    expect(failed.status).toBe(502);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
    expect(calls.map((c) => c.name)).toEqual(["regenerate-post-copy"]);
  });
});

describe("the spend switch", () => {
  it("answers 409 spend_off for redesign and rewrite while spending is off, and still takes results", async () => {
    const { send, calls, mem } = await app({ spend: false });
    for (const [path, body] of [[`/v1/satellite/posts/${P1}/redesign`, {}], [`/v1/satellite/posts/${P1}/rewrite`, { note: "Shorter" }], ["/v1/satellite/sites/24/weeks", {}]] as const) {
      const r = await send("POST", path, body);
      expect(r.status, path).toBe(409);
      expect(r.body.error).toEqual({ code: "spend_off", message: SPEND_OFF });
    }
    expect(calls).toEqual([]);
    expect((await send("PATCH", `/v1/satellite/posts/${P1}`, { copy: "New copy" })).status).toBe(200);
    const result = await send("POST", `/v1/satellite/posts/${P1}/results`, { status: "skipped", error: "The page was offline." });
    expect(result.status).toBe(200);
    expect(mem.results).toEqual([{ id: P1, body: { status: "skipped", post_url: null, posted_at: null, error: "The page was offline." } }]);
  });
});

describe("results", () => {
  it("stores a posted result with its URL", async () => {
    const { send, mem } = await app({ posts: [post(P1, { selected: null })] });
    const r = await send("POST", `/v1/satellite/posts/${P1}/results`, { status: "posted", post_url: "https://facebook.com/site24/posts/1", posted_at: "2026-12-16T14:30:00Z" });
    expect(r.status).toBe(200);
    expect(mem.results).toEqual([{ id: P1, body: { status: "posted", post_url: "https://facebook.com/site24/posts/1", posted_at: "2026-12-16T14:30:00.000Z", error: null } }]);
    expect(r.body.data).toMatchObject({ status: "posted", result: { status: "posted", post_url: "https://facebook.com/site24/posts/1", posted_at: "2026-12-16T14:30:00.000Z", error: null } });
  });

  it("refuses a status, an address or a time it cannot take", async () => {
    const { send, mem } = await app();
    const refused = async (body: unknown, message: string) => {
      const r = await send("POST", `/v1/satellite/posts/${P1}/results`, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error.message).toBe(message);
    };
    await refused({ status: "published" }, "status must be posted, failed or skipped.");
    await refused({ status: "posted", post_url: "http://facebook.com/site24/posts/1" }, "post_url must be an https:// address.");
    await refused({ status: "posted", posted_at: "yesterday" }, "posted_at must be a date and time (ISO 8601), such as 2026-12-16T14:30:00Z.");
    expect(mem.results).toEqual([]);
  });
});

describe("planning a week", () => {
  it("plans a week now", async () => {
    const { send, calls } = await app({ answers: { "calendar-posts plan_next_week": answer(202, { plan: { id: "plan-9", week_start: "2026-12-21", status: "queued" }, week: "2026-12-21" }) } });
    const r = await send("POST", "/v1/satellite/sites/24/weeks", { week: "2026-12-21" });
    expect(r.status).toBe(202);
    expect(r.body.data).toEqual({ plan_id: "plan-9", week: "2026-12-21" });
    expect(calls).toEqual([{ name: "calendar-posts", actAs: OWNER, body: { action: "plan_next_week", client_id: "c-24", week: "2026-12-21" } }]);
  });

  it("plans the earliest open week when none is named, and passes a full month on as 409", async () => {
    const full = await app({ answers: { "calendar-posts plan_next_week": answer(409, { error: "The next four weeks are already planned." }) } });
    const r = await full.send("POST", "/v1/satellite/sites/24/weeks");
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: "conflict", message: "The next four weeks are already planned." });
    expect(full.calls[0].body).toEqual({ action: "plan_next_week", client_id: "c-24" });
  });

  it("refuses a week outside the weeks that can be planned, and plans no other week in its place", async () => {
    // 9 Dec 2026 in New York: the weeks of 7 Dec to 4 Jan can be planned.
    const { send, calls } = await app();
    for (const week of ["2026-11-30", "2027-01-11", "2027-06-07"]) {
      const r = await send("POST", "/v1/satellite/sites/24/weeks", { week });
      expect(r.status, week).toBe(400);
      expect(r.body.error).toEqual({ code: "invalid_request", message: "week must be one of the weeks that can be planned now: a Monday from 2026-12-07 to 2027-01-04.", details: { field: "week" } });
    }
    expect(calls).toEqual([]);
    for (const week of ["2026-12-07", "2027-01-04"]) expect((await send("POST", "/v1/satellite/sites/24/weeks", { week })).status, week).toBe(202);
  });

  it("counts the weeks in the site's own time zone", async () => {
    // 10:00 on Sunday 13 Dec in New York is already Monday 14 Dec in Tokyo, so Tokyo's four weeks ahead reach 11 Jan.
    const now = "2026-12-13T15:00:00.000Z";
    const ny = await app({ now });
    const tokyo = await app({ now, sites: [site(24, { client: { name: "Site 24", language: "en", timezone: "Asia/Tokyo" } })] });
    expect((await ny.send("POST", "/v1/satellite/sites/24/weeks", { week: "2027-01-11" })).status).toBe(400);
    expect((await tokyo.send("POST", "/v1/satellite/sites/24/weeks", { week: "2027-01-11" })).status).toBe(202);
    // The week of 7 Dec has no day left after today in either.
    expect((await ny.send("POST", "/v1/satellite/sites/24/weeks", { week: "2026-12-07" })).body.error.message).toBe("week must be one of the weeks that can be planned now: a Monday from 2026-12-14 to 2027-01-04.");
  });

  it("asks for a ready week's designs again when the week is planned again", async () => {
    const ready = await app({ answers: { "calendar-posts plan_next_week": answer(202, { plan: { id: "plan-9", week_start: "2026-12-21", status: "ready" }, week: "2026-12-21" }) } });
    const r = await ready.send("POST", "/v1/satellite/sites/24/weeks", { week: "2026-12-21" });
    expect(r.status).toBe(202);
    expect(r.body.data).toEqual({ plan_id: "plan-9", week: "2026-12-21" });
    expect(ready.requeued).toEqual([{ clientId: "c-24", planId: "plan-9" }]);

    // A week on its way has its pack queued when it is ready, by the planner.
    const queued = await app({ answers: { "calendar-posts plan_next_week": answer(202, { plan: { id: "plan-9", week_start: "2026-12-21", status: "queued" }, week: "2026-12-21" }) } });
    await queued.send("POST", "/v1/satellite/sites/24/weeks", { week: "2026-12-21" });
    expect(queued.requeued).toEqual([]);

    // A pack that cannot be queued is an error the caller can retry.
    const down = await app({ requeue: "The week is ready, but its designs could not be queued: queue down", answers: { "calendar-posts plan_next_week": answer(202, { plan: { id: "plan-9", week_start: "2026-12-21", status: "ready" }, week: "2026-12-21" }) } });
    expect((await down.send("POST", "/v1/satellite/sites/24/weeks", { week: "2026-12-21" })).status).toBe(500);
  });

  it("refuses a week that is not a Monday, a site not linked and a paused site", async () => {
    const { send, calls } = await app({ sites: [site(24), site(25, { client_id: "c-25", paused: true })] });
    const tuesday = await send("POST", "/v1/satellite/sites/24/weeks", { week: "2026-12-22" });
    expect(tuesday.status).toBe(400);
    expect(tuesday.body.error.message).toBe("week must be a Monday (yyyy-mm-dd).");
    expect((await send("POST", "/v1/satellite/sites/99/weeks", {})).status).toBe(404);
    const paused = await send("POST", "/v1/satellite/sites/25/weeks", {});
    expect(paused.status).toBe(409);
    expect(paused.body.error).toEqual({ code: "conflict", message: "The site is paused. Resume it to plan a week." });
    expect(calls).toEqual([]);
  });
});
