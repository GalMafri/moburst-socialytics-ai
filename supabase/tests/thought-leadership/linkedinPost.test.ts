// @vitest-environment node
// Posting an approved thought leadership post straight to the person's
// LinkedIn (the actions linkedin.status, linkedin.connect,
// linkedin.disconnect and piece.post_linkedin). LinkedIn is a fetch double:
// no request in these tests reaches it. What is checked: the request shape
// (the image uploaded first, the member as author, the version headers, the
// commentary escaped as LinkedIn's little text), one post per piece however
// often it is pressed, articles never posted, the token never in an answer,
// and nothing at all while the LinkedIn app is not set up.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { type TlAction, type TlCaller, targetOf } from "../../functions/thought-leadership/access.ts";
import { HttpError, Reply } from "../../functions/thought-leadership/http.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import { IMAGE_BUCKET } from "../../functions/thought-leadership/common.ts";
import { commentaryOf, escapeLittle, IMAGES_INIT_URL, LINKEDIN_VERSION, POSTS_URL } from "../../functions/thought-leadership/linkedin/posts.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));
vi.stubGlobal("fetch", async (url: unknown) => { throw new Error(`no network in these tests: ${String(url)}`); });

const NOW = new Date("2026-12-02T10:00:00.000Z");
const DAY = 86_400_000;
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1);
const STAFF = u(11), USER_A = u(12), DANA = u(13);
const P_DANA = u(20), P_OMER = u(21);
const PC_POST = u(30), PC_ARTICLE = u(31), PC_DRAFT = u(32), PC_OMER = u(33);
const V_POST = u(60), V_ARTICLE = u(61), V_DRAFT = u(62), V_OMER = u(63);
const STAFF_C: TlCaller = { userId: STAFF, staff: true, admin: false };
const USER_A_C: TlCaller = { userId: USER_A, staff: false, admin: false };
const DANA_C: TlCaller = { userId: DANA, staff: false, admin: false };
const CONFIG = { clientId: "client-id-123", clientSecret: "client-secret-abcdefgh" };
const TOKEN = "AQV-member-access-token-0123456789";
const MEMBER = "urn:li:person:782bbtaQ";
const IMAGE = "urn:li:image:C4E10AQFoyyAjHPMQuQ";
const UPLOAD = "https://www.linkedin.com/dms-uploads/C4E10AQFoyyAjHPMQuQ/uploaded-image/0?ca=vector_ads";
const POST_URN = "urn:li:share:6844785523593134080";

type Row = Record<string, unknown>;
type Call = { url: string; method: string; headers: Headers; body: unknown };

const piece = (id: string, person: string, version: string, extra: Row = {}): Row => ({
  id, client_id: A, person_id: person, kind: "post", status: "approved", title: null,
  hook: "We stopped A/B testing onboarding (really).", body: "Here is why:\n\n* fewer steps\n* one price", sections: null, hashtags: ["growth", "#saas"],
  image_path: `${A}/tl/${id}-1.png`, image_source: "generated", current_version_id: version, approved_version_id: version, claim_job_id: null,
  proof_id: null, own_post_id: null, published_url: null, published_at: null, ...extra,
});

function world(o: { configured?: boolean; connected?: boolean; expires?: string; pieces?: Row[]; posts?: Row[]; enabled?: boolean; linkedin?: (c: Call) => Response } = {}) {
  const vault = new Map<string, string>();
  if (o.connected !== false) vault.set(P_DANA, TOKEN);
  const m = memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: A, name: "Acme", archived_at: null, thought_leadership_enabled: o.enabled ?? true, tl_spend_allowed: true, hub_company_name: "Acme", company_slug: "acme" }],
    user_roles: [{ user_id: STAFF, role: "moburst_user" }, { user_id: USER_A, role: "client" }, { user_id: DANA, role: "client" }],
    tl_people: [
      { id: P_DANA, client_id: A, full_name: "Dana Levi", linkedin_slug: "dana-levi", status: "ready", archived_at: null, user_id: DANA },
      { id: P_OMER, client_id: A, full_name: "Omer Katz", linkedin_slug: "omerkatz", status: "ready", archived_at: null, user_id: null },
    ],
    tl_pieces: o.pieces ?? [
      piece(PC_POST, P_DANA, V_POST),
      piece(PC_ARTICLE, P_DANA, V_ARTICLE, { kind: "article", title: "Why pricing is retention" }),
      piece(PC_DRAFT, P_DANA, V_DRAFT, { status: "waiting_approval", approved_version_id: null }),
      piece(PC_OMER, P_OMER, V_OMER, { status: "draft", approved_version_id: null }),
    ],
    tl_piece_versions: [],
    tl_linkedin_pending: [],
    tl_linkedin_connections: o.connected === false ? [] : [{
      person_id: P_DANA, client_id: A, member_id: "782bbtaQ", member_urn: MEMBER, member_name: "Dana Levi", scope: "w_member_social",
      expires_at: o.expires ?? new Date(NOW.getTime() + 50 * DAY).toISOString(), connected_by: DANA, connected_at: NOW.toISOString(), refused_reason: null, refused_at: null,
    }],
    tl_linkedin_posts: o.posts ?? [],
    scheduled_jobs: [],
  }, {
    now: () => NOW,
    files: { [IMAGE_BUCKET]: [`${A}/tl/${PC_POST}-1.png`, `${A}/tl/${PC_DRAFT}-1.png`] },
    rpc: {
      user_can_access_client: () => true,
      tl_linkedin_token_save: (a) => { vault.set(String(a.p_person), String(a.p_token)); return null; },
      tl_linkedin_token_read: (a) => vault.get(String(a.p_person)) ?? null,
      tl_linkedin_token_clear: (a) => { vault.delete(String(a.p_person)); return null; },
    },
  });

  const calls: Call[] = [];
  const answer = o.linkedin ?? ((c: Call) => {
    if (c.url === IMAGES_INIT_URL) return new Response(JSON.stringify({ value: { uploadUrl: UPLOAD, image: IMAGE, uploadUrlExpiresAt: 1 } }), { status: 200 });
    if (c.url === UPLOAD) return new Response(null, { status: 201 });
    if (c.url === POSTS_URL) return new Response(null, { status: 201, headers: { "x-restli-id": POST_URN } });
    throw new Error(`unexpected request to ${c.url}`);
  });
  const f = async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, method: String(init.method ?? "GET"), headers: new Headers(init.headers), body: init.body };
    calls.push(call);
    return answer(call);
  };
  const actions = tlActions({
    now: () => NOW,
    linkedin: { config: () => (o.configured === false ? null : CONFIG), fetch: f, redirectUri: () => "https://rwouwxqggjjacbpbhqsn.supabase.co/functions/v1/linkedin-auth" },
  });
  return { ...m, vault, calls, actions };
}

type World = ReturnType<typeof world>;

async function act(w: World, action: TlAction, caller: TlCaller, body: Row): Promise<{ status: number; body: Row }> {
  try {
    const target = await targetOf(w.db, action, body);
    const out = await w.actions[action]!(w.db, caller, target, body);
    return out instanceof Reply ? { status: out.status, body: out.body as Row } : { status: 200, body: (out ?? { ok: true }) as Row };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

const post = (w: World, caller: TlCaller = DANA_C, id = PC_POST, version = V_POST) => act(w, "piece.post_linkedin", caller, { piece_id: id, version_id: version });
const pieceOf = (w: World, id: string) => w.rows("tl_pieces").find((r) => r.id === id)!;
const toLinkedIn = (w: World) => w.calls.filter((c) => c.url.includes("linkedin.com"));

describe("the commentary", () => {
  it("is the opening line, the body and the hashtags, with LinkedIn's reserved characters escaped", () => {
    expect(escapeLittle("a (b) [c] {d} <e> @f #g *h _i ~j |k \\l")).toBe("a \\(b\\) \\[c\\] \\{d\\} \\<e\\> \\@f \\#g \\*h \\_i \\~j \\|k \\\\l");
    expect(commentaryOf({ hook: "Hook (1)", body: "Body", hashtags: ["growth", "#saas", "bad tag!", ""] }))
      .toBe("Hook \\(1\\)\n\nBody\n\n{hashtag|\\#|growth} {hashtag|\\#|saas} {hashtag|\\#|badtag}");
    expect(commentaryOf({ hook: "Only a hook", body: null, hashtags: [] })).toBe("Only a hook");
  });
});

describe("linkedin.status", () => {
  it("answers only that it is not available while the LinkedIn app is not set up", async () => {
    const w = world({ configured: false });
    const r = await act(w, "linkedin.status", STAFF_C, { person_id: P_DANA });
    expect(r).toEqual({ status: 200, body: { available: false } });
  });

  it("says whether the person is connected, without the token", async () => {
    const w = world();
    const r = await act(w, "linkedin.status", USER_A_C, { person_id: P_DANA });
    expect(r.body).toMatchObject({ available: true, connected: true, member_name: "Dana Levi", expired: false, holds: {} });
    expect(JSON.stringify(r.body)).not.toContain(TOKEN);
  });

  it("names a piece whose post is under way or may already be on LinkedIn", async () => {
    const w = world({ posts: [
      { piece_id: PC_POST, client_id: A, person_id: P_DANA, version_id: V_POST, status: "posting", started_at: new Date(NOW.getTime() - 60_000).toISOString() },
      { piece_id: PC_DRAFT, client_id: A, person_id: P_DANA, version_id: V_DRAFT, status: "posting", started_at: new Date(NOW.getTime() - 3_600_000).toISOString() },
    ] });
    const r = await act(w, "linkedin.status", STAFF_C, { person_id: P_DANA });
    expect(r.body.holds).toEqual({ [PC_POST]: "posting", [PC_DRAFT]: "unknown" });
  });
});

describe("linkedin.connect", () => {
  it("answers LinkedIn's sign-in link and never a token", async () => {
    const w = world({ connected: false });
    const r = await act(w, "linkedin.connect", STAFF_C, { person_id: P_DANA, return_origin: "https://socialytics.moburst.ai" });
    expect(r.status).toBe(200);
    const url = new URL(String(r.body.authorize_url));
    expect(url.hostname).toBe("www.linkedin.com");
    expect(url.searchParams.get("redirect_uri")).toBe("https://rwouwxqggjjacbpbhqsn.supabase.co/functions/v1/linkedin-auth");
    expect(w.rows("tl_linkedin_pending")[0]).toMatchObject({ person_id: P_DANA, user_id: STAFF, return_origin: "https://socialytics.moburst.ai" });
    expect(toLinkedIn(w)).toHaveLength(0);
  });

  it("is refused while the LinkedIn app is not set up", async () => {
    const w = world({ configured: false, connected: false });
    expect((await act(w, "linkedin.connect", STAFF_C, { person_id: P_DANA })).status).toBe(400);
    expect(w.rows("tl_linkedin_pending")).toHaveLength(0);
  });
});

describe("linkedin.disconnect", () => {
  it("removes the token and the connection", async () => {
    const w = world();
    expect((await act(w, "linkedin.disconnect", DANA_C, { person_id: P_DANA })).body).toEqual({ connected: false });
    expect(w.vault.size).toBe(0);
    expect(w.rows("tl_linkedin_connections")).toHaveLength(0);
  });
});

describe("piece.post_linkedin", () => {
  it("uploads the image, then posts the approved version as the member, and marks the piece posted", async () => {
    const w = world();
    const r = await post(w);
    expect(r).toEqual({ status: 200, body: { status: "published", published_url: `https://www.linkedin.com/feed/update/${POST_URN}/`, post_urn: POST_URN } });

    const [init, upload, create] = toLinkedIn(w);
    expect(toLinkedIn(w)).toHaveLength(3);
    // 1. Register the upload, owned by the member.
    expect(init).toMatchObject({ url: IMAGES_INIT_URL, method: "POST" });
    expect(JSON.parse(String(init.body))).toEqual({ initializeUploadRequest: { owner: MEMBER } });
    // 2. The image's bytes to the upload address.
    expect(upload).toMatchObject({ url: UPLOAD, method: "PUT" });
    expect(upload.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(upload.body).toBeInstanceOf(Uint8Array);
    // 3. The post itself.
    expect(create).toMatchObject({ url: POSTS_URL, method: "POST" });
    for (const c of [init, create]) {
      expect(c.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
      expect(c.headers.get("LinkedIn-Version")).toBe(LINKEDIN_VERSION);
      expect(c.headers.get("X-Restli-Protocol-Version")).toBe("2.0.0");
      expect(c.headers.get("Content-Type")).toBe("application/json");
    }
    expect(LINKEDIN_VERSION).toMatch(/^20\d{4}$/);
    expect(JSON.parse(String(create.body))).toEqual({
      author: MEMBER,
      commentary: "We stopped A/B testing onboarding \\(really\\).\n\nHere is why:\n\n\\* fewer steps\n\\* one price\n\n{hashtag|\\#|growth} {hashtag|\\#|saas}",
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content: { media: { id: IMAGE, altText: "We stopped A/B testing onboarding (really)." } },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    });

    expect(pieceOf(w, PC_POST)).toMatchObject({ status: "published", published_url: `https://www.linkedin.com/feed/update/${POST_URN}/`, published_at: NOW.toISOString(), posted_without_approval: false });
    expect(w.rows("tl_linkedin_posts")[0]).toMatchObject({ piece_id: PC_POST, status: "posted", post_urn: POST_URN, image_urn: IMAGE, version_id: V_POST, started_by: DANA });
    expect(JSON.stringify(r.body)).not.toContain(TOKEN);
  });

  it("posts the words alone when the piece has no image", async () => {
    const w = world({ pieces: [piece(PC_POST, P_DANA, V_POST, { image_path: null, image_source: "none" })] });
    expect((await post(w)).status).toBe(200);
    expect(toLinkedIn(w).map((c) => c.url)).toEqual([POSTS_URL]);
    expect(JSON.parse(String(toLinkedIn(w)[0].body)).content).toBeUndefined();
  });

  it("writes the intent before it calls LinkedIn", async () => {
    const seen: unknown[] = [];
    const w: World = world({
      linkedin: (c) => {
        seen.push(w.rows("tl_linkedin_posts").map((r) => r.status));
        if (c.url === IMAGES_INIT_URL) return new Response(JSON.stringify({ value: { uploadUrl: UPLOAD, image: IMAGE } }), { status: 200 });
        if (c.url === UPLOAD) return new Response(null, { status: 201 });
        return new Response(null, { status: 201, headers: { "x-restli-id": POST_URN } });
      },
    });
    await post(w);
    expect(seen).toEqual([["posting"], ["posting"], ["posting"]]);
  });

  it("never posts twice: a second press answers what the first did, and calls LinkedIn no more", async () => {
    const w = world();
    const first = await post(w);
    const n = toLinkedIn(w).length;
    const again = await act(w, "piece.post_linkedin", STAFF_C, { piece_id: PC_POST, version_id: V_POST });
    // The piece is published now, so the piece read refuses it before LinkedIn is reached.
    expect(again.status).toBe(409);
    expect(toLinkedIn(w)).toHaveLength(n);
    expect(first.status).toBe(200);
  });

  it("repairs the piece from a post already made, instead of posting again", async () => {
    const w = world({ posts: [{ piece_id: PC_POST, client_id: A, person_id: P_DANA, version_id: V_POST, status: "posted", post_urn: POST_URN, post_url: `https://www.linkedin.com/feed/update/${POST_URN}/`, started_at: NOW.toISOString() }] });
    const r = await post(w);
    expect(r.body).toMatchObject({ status: "published", post_urn: POST_URN });
    expect(toLinkedIn(w)).toHaveLength(0);
    expect(pieceOf(w, PC_POST).status).toBe("published");
  });

  it("refuses while a post is under way or may already be on LinkedIn, without calling it", async () => {
    for (const startedAgo of [60_000, 3_600_000]) {
      const w = world({ posts: [{ piece_id: PC_POST, client_id: A, person_id: P_DANA, version_id: V_POST, status: "posting", started_at: new Date(NOW.getTime() - startedAgo).toISOString() }] });
      expect((await post(w)).status).toBe(409);
      expect(toLinkedIn(w)).toHaveLength(0);
    }
  });

  it("leaves the piece unposted and may be pressed again when LinkedIn refused the post", async () => {
    let refuse = true;
    const w = world({
      linkedin: (c) => {
        if (c.url === IMAGES_INIT_URL) return new Response(JSON.stringify({ value: { uploadUrl: UPLOAD, image: IMAGE } }), { status: 200 });
        if (c.url === UPLOAD) return new Response(null, { status: 201 });
        if (refuse) return new Response(JSON.stringify({ message: "FIELD_LENGTH_TOO_LONG" }), { status: 422 });
        return new Response(null, { status: 201, headers: { "x-restli-id": POST_URN } });
      },
    });
    const r = await post(w);
    expect(r.status).toBe(502);
    expect(String(r.body.error)).not.toMatch(/[—–]/);
    expect(pieceOf(w, PC_POST).status).toBe("approved");
    expect(w.rows("tl_linkedin_posts")[0].status).toBe("failed");
    refuse = false;
    expect((await post(w)).status).toBe(200);
    expect(pieceOf(w, PC_POST).status).toBe("published");
  });

  it("holds the piece when LinkedIn's answer was lost, so a retry never doubles it", async () => {
    const w = world({
      linkedin: (c) => {
        if (c.url === IMAGES_INIT_URL) return new Response(JSON.stringify({ value: { uploadUrl: UPLOAD, image: IMAGE } }), { status: 200 });
        if (c.url === UPLOAD) return new Response(null, { status: 201 });
        throw new TypeError("connection reset");
      },
    });
    const r = await post(w);
    expect(r.status).toBe(502);
    expect(w.rows("tl_linkedin_posts")[0].status).toBe("unknown");
    const n = toLinkedIn(w).length;
    expect((await post(w)).status).toBe(409);
    expect(toLinkedIn(w)).toHaveLength(n);
  });

  it("marks the connection out of date when LinkedIn no longer takes the token", async () => {
    const w = world({ linkedin: () => new Response(JSON.stringify({ message: "EXPIRED_ACCESS_TOKEN" }), { status: 401 }) });
    expect((await post(w)).status).toBe(409);
    expect(w.rows("tl_linkedin_posts")[0].status).toBe("failed");
    expect((await act(w, "linkedin.status", STAFF_C, { person_id: P_DANA })).body).toMatchObject({ connected: false, expired: true });
  });

  it("never posts an article: those go through LinkedIn's article editor", async () => {
    const w = world();
    const r = await post(w, DANA_C, PC_ARTICLE, V_ARTICLE);
    expect(r.status).toBe(409);
    expect(toLinkedIn(w)).toHaveLength(0);
    expect(w.rows("tl_linkedin_posts")).toHaveLength(0);
  });

  it("posts only the version the person approved, and only the one the dialog showed", async () => {
    const w = world();
    expect((await post(w, DANA_C, PC_DRAFT, V_DRAFT)).status).toBe(409);
    expect((await post(w, DANA_C, PC_POST, u(99))).status).toBe(409);
    expect((await act(w, "piece.post_linkedin", DANA_C, { piece_id: PC_POST })).status).toBe(409);
    const unlinked = world();
    expect((await post(unlinked, STAFF_C, PC_OMER, V_OMER)).status).toBe(409);
    expect(toLinkedIn(w)).toHaveLength(0);
    expect(toLinkedIn(unlinked)).toHaveLength(0);
  });

  it("waits for an image that is still being made", async () => {
    const w = world({ pieces: [piece(PC_POST, P_DANA, V_POST, { image_source: "pending" })] });
    expect((await post(w)).status).toBe(409);
    expect(toLinkedIn(w)).toHaveLength(0);
  });

  it("is refused when the person is not connected, or the connection is out of date", async () => {
    for (const w of [world({ connected: false }), world({ expires: new Date(NOW.getTime() - 1000).toISOString() })]) {
      expect((await post(w)).status).toBe(409);
      expect(toLinkedIn(w)).toHaveLength(0);
    }
  });

  it("is refused, and calls nothing, while the LinkedIn app is not set up", async () => {
    const w = world({ configured: false });
    expect((await post(w)).status).toBe(400);
    expect(toLinkedIn(w)).toHaveLength(0);
    expect(w.rows("tl_linkedin_posts")).toHaveLength(0);
  });

  it("refuses a post longer than LinkedIn takes, before calling it", async () => {
    const w = world({ pieces: [piece(PC_POST, P_DANA, V_POST, { body: "x".repeat(3100) })] });
    const r = await post(w);
    expect(r.status).toBe(409);
    expect(toLinkedIn(w)).toHaveLength(0);
  });
});
