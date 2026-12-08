// @vitest-environment node
// B8-05: a LinkedIn company page is written as the company and is not a member's own profile, so nobody connects a
// personal LinkedIn sign-in to it and nothing for it is posted to a personal profile.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { type TlAction, type TlCaller, targetOf } from "../../functions/thought-leadership/access.ts";
import { HttpError, Reply } from "../../functions/thought-leadership/http.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import { sealToken } from "../../functions/_shared/linkedin/tokenBox.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

const NOW = new Date("2026-12-08T10:00:00.000Z");
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1), STAFF = u(11), PAGE = u(20), PERSON = u(21), PC_PAGE = u(30), PC_PERSON = u(31), V1 = u(60), V2 = u(61);
const STAFF_C: TlCaller = { userId: STAFF, staff: true, admin: false };
const CONFIG = { clientId: "client-id-123", clientSecret: "client-secret-abcdefgh" };
const sealed = await sealToken(CONFIG.clientSecret, PAGE, "AQV-member-access-token-0123456789");
const fetched: string[] = [];

function world() {
  const piece = (id: string, person: string, v: string) => ({
    id, client_id: A, person_id: person, kind: "post", status: "approved", title: null, hook: "We shipped it.", body: "Here is why.", sections: null, hashtags: [],
    image_path: null, image_source: "none", current_version_id: v, approved_version_id: v, claim_job_id: null, published_url: null,
  });
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: A, name: "Acme", archived_at: null, tl_only: true, thought_leadership_enabled: true, tl_spend_allowed: true }],
    user_roles: [{ user_id: STAFF, role: "moburst_user" }],
    tl_people: [
      { id: PAGE, client_id: A, kind: "page", full_name: "Acme", linkedin_slug: "acme", status: "ready", archived_at: null, user_id: STAFF },
      { id: PERSON, client_id: A, kind: "person", full_name: "Dana Levi", linkedin_slug: "dana", status: "ready", archived_at: null, user_id: STAFF },
    ],
    tl_pieces: [piece(PC_PAGE, PAGE, V1), piece(PC_PERSON, PERSON, V2)],
    tl_linkedin_pending: [], tl_linkedin_posts: [],
    tl_linkedin_connections: [{ person_id: PAGE, client_id: A, member_urn: "urn:li:person:x", member_name: "Acme", scope: "w_member_social", expires_at: new Date(NOW.getTime() + 50 * 86_400_000).toISOString(), token_sealed: sealed }],
    scheduled_jobs: [],
  }, { now: () => NOW, rpc: { user_can_access_client: () => true } });
}

const actions = tlActions({
  now: () => NOW,
  linkedin: { config: () => CONFIG, redirectUri: () => "https://x.supabase.co/functions/v1/linkedin-auth", fetch: async (url: string) => { fetched.push(url); throw new Error("no network"); } },
});

async function act(m: ReturnType<typeof world>, action: TlAction, body: Record<string, unknown>) {
  try {
    const out = await actions[action]!(m.db, STAFF_C, await targetOf(m.db, action, body), body);
    return { status: out instanceof Reply ? out.status : 200, body: out as Record<string, unknown> };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

describe("LinkedIn for a company page", () => {
  it("refuses to start a personal sign-in for a page, and starts one for a person", async () => {
    const m = world();
    const page = await act(m, "linkedin.connect", { action: "linkedin.connect", person_id: PAGE });
    expect(page.status).toBe(409);
    expect(m.rows("tl_linkedin_pending")).toHaveLength(0);
    const person = await act(m, "linkedin.connect", { action: "linkedin.connect", person_id: PERSON });
    expect(person.status).toBe(200);
  });

  it("refuses to post a page's piece to LinkedIn, calling nothing", async () => {
    const m = world();
    const r = await act(m, "piece.post_linkedin", { action: "piece.post_linkedin", piece_id: PC_PAGE, version_id: V1 });
    expect(r.status).toBe(409);
    expect(fetched).toEqual([]);
    expect(m.rows("tl_linkedin_posts")).toHaveLength(0);
  });
});
