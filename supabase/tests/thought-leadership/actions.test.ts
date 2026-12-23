// @vitest-environment node
// The thought leadership user actions (thought-leadership/actions/*): people,
// linking, approval by version, limits, proof, the switches and the estimate.
// Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md,
// sections 7 (roles, linking, spend, limits) and 9 (approval, marking as
// posted). Each action runs as the door runs it: the target from targetOf,
// then the action's handler. No request ever makes a paid call.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { type TlAction, type TlCaller, targetOf, TL_ACTIONS } from "../../functions/thought-leadership/access.ts";
import { HttpError, Reply } from "../../functions/thought-leadership/http.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import { runTlImage } from "../../functions/thought-leadership-jobs/imageJob.ts";
import { mergeTopics } from "../../functions/thought-leadership-jobs/learn/prompts.ts";
import { LIMITS } from "../../functions/thought-leadership/actions/limits.ts";
import { MAX_PEOPLE } from "../../../src/lib/thoughtLeadership";
import { IMAGE_BUCKET } from "../../functions/thought-leadership/common.ts";
import { isUploadedPhoto } from "../../functions/thought-leadership/reader.ts";
import type { CallEnv, CallResult, callFunction } from "../../functions/_shared/invoke.ts";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import { useTestMeter } from "../paid/testMeter";

// access.ts makes sessions with the Supabase client, which no action here uses.
vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

// Every paid call goes through the paying desk's meter, here a recording one,
// and any other request through fetch, recording too: a request reaches neither.
const paidCalls: unknown[] = [];
useTestMeter(async (url) => {
  paidCalls.push(url);
  throw new Error("no paid call in a request");
});
vi.stubGlobal("fetch", async (url: unknown) => {
  paidCalls.push(url);
  throw new Error("no network in a request");
});

const NOW = new Date("2026-11-30T09:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1), B = u(2);
const ADMIN = u(10), STAFF = u(11), USER_A = u(12), DANA = u(13), USER_B = u(14);
const P_DANA = u(20), P_OMER = u(21), P_NEW_B = u(22), P_SKIP = u(23), P_FAIL = u(24);
const PC_DANA = u(30), PC_OMER = u(31), PC_DANA2 = u(32);
const V_DANA = u(60), V_OMER = u(61);
const PR_OMER = u(40), OP_OMER = u(50);

const ADMIN_C: TlCaller = { userId: ADMIN, staff: true, admin: true };
const STAFF_C: TlCaller = { userId: STAFF, staff: true, admin: false };
const USER_A_C: TlCaller = { userId: USER_A, staff: false, admin: false };
const DANA_C: TlCaller = { userId: DANA, staff: false, admin: false };

type Row = Record<string, unknown>;
interface Seed {
  tlOnly?: boolean;
  spend?: boolean;
  clientSpend?: boolean;
  enabled?: boolean;
  people?: Row[];
  pieces?: Row[];
  versions?: Row[];
  jobs?: Row[];
  proof?: Row[];
  extra?: Record<string, Row[]>;
  files?: Record<string, string[]>;
}

const person = (id: string, extra: Row = {}): Row => ({
  id, client_id: A, kind: "person", full_name: null, linkedin_url: `https://www.linkedin.com/in/${id}`, linkedin_slug: id, status: "ready", archived_at: null,
  user_id: null, last_good_read_at: ago(30 * DAY), voice: { tone: "plain" }, topics: [], preferences: {}, created_by: STAFF, ...extra,
});

function world(o: Seed = {}) {
  const access: Record<string, string[]> = { [USER_A]: [A], [DANA]: [A], [USER_B]: [B] };
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: o.spend === false ? "false" : "true" }],
    clients: [
      { id: A, name: "Acme", website_url: "https://acme.com", archived_at: null, tl_only: o.tlOnly ?? false, thought_leadership_enabled: o.enabled ?? true, tl_spend_allowed: o.clientSpend ?? true, hub_company_name: "Acme", company_slug: "acme" },
      { id: B, name: "Beta", website_url: null, archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: false, hub_company_name: "Beta", company_slug: "beta" },
    ],
    user_roles: [
      { user_id: ADMIN, role: "admin" }, { user_id: STAFF, role: "moburst_user" },
      { user_id: USER_A, role: "client" }, { user_id: DANA, role: "client" }, { user_id: USER_B, role: "client" },
    ],
    profiles: [
      { user_id: ADMIN, display_name: "Ada Admin", email: "ada@moburst.com", hub_company_name: null, allowed_company_slugs: null },
      { user_id: STAFF, display_name: "Sam Staff", email: "sam@moburst.com", hub_company_name: null, allowed_company_slugs: null },
      { user_id: USER_A, display_name: "Avi", email: "avi@acme.com", hub_company_name: "Acme", allowed_company_slugs: null },
      { user_id: DANA, display_name: "Dana Levi", email: "dana@acme.com", hub_company_name: "acme ", allowed_company_slugs: null },
      { user_id: USER_B, display_name: "Bea", email: "bea@beta.com", hub_company_name: "Beta", allowed_company_slugs: null },
    ],
    client_users: [],
    tl_people: o.people ?? [person(P_DANA, { full_name: "Dana Levi", user_id: DANA }), person(P_OMER, { full_name: "Omer Katz" })],
    tl_pieces: o.pieces ?? [
      { id: PC_DANA, client_id: A, person_id: P_DANA, kind: "post", status: "draft", title: null, hook: "Hook D", body: "Body D", sections: null, hashtags: [], image_path: null, image_source: "none", current_version_id: V_DANA, approved_version_id: null, claim_job_id: null, proof_id: null, own_post_id: null },
      { id: PC_OMER, client_id: A, person_id: P_OMER, kind: "post", status: "draft", title: null, hook: "Hook O", body: "Body O", sections: null, hashtags: ["#ops"], image_path: null, image_source: "none", current_version_id: V_OMER, approved_version_id: null, claim_job_id: null, proof_id: null, own_post_id: null },
    ],
    tl_piece_versions: o.versions ?? [
      { id: V_DANA, piece_id: PC_DANA, client_id: A, title: null, hook: "Hook D", body: "Body D", sections: null, hashtags: [], image_path: null, by: null, at: ago(DAY), reason: "draft" },
      { id: V_OMER, piece_id: PC_OMER, client_id: A, title: null, hook: "Hook O", body: "Body O", sections: null, hashtags: ["#ops"], image_path: null, by: null, at: ago(DAY), reason: "draft" },
    ],
    tl_person_links: [{ id: u(70), person_id: P_DANA, client_id: A, user_id: DANA, set_by: ADMIN, set_at: ago(10 * DAY), cleared_at: null }],
    tl_proof: o.proof ?? [],
    tl_person_posts: [],
    tl_signals: [],
    tl_reads: [],
    scheduled_jobs: o.jobs ?? [],
    ...(o.extra ?? {}),
  }, {
    now: () => NOW,
    files: o.files,
    rpc: { user_can_access_client: (a) => [ADMIN, STAFF].includes(String(a._user)) || (access[String(a._user)] ?? []).includes(String(a._client)) },
  });
}

type World = ReturnType<typeof world>;
const actions = tlActions({ now: () => NOW });

/** Runs an action as the door does: its target, then its handler. A refusal answers its status and message. */
async function act(m: World, action: TlAction, caller: TlCaller, body: Row): Promise<{ status: number; body: Row }> {
  try {
    const target = await targetOf(m.db, action, body);
    const out = await actions[action]!(m.db, caller, target, body);
    return out instanceof Reply ? { status: out.status, body: out.body as Row } : { status: 200, body: (out ?? { ok: true }) as Row };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

const jobs = (m: World, kind?: string) => m.rows("scheduled_jobs").filter((j) => !kind || j.kind === kind);
const pieceOf = (m: World, id: string) => m.rows("tl_pieces").find((r) => r.id === id)!;
const personOf = (m: World, id: string) => m.rows("tl_people").find((r) => r.id === id);
const finishJobs = (m: World) => { for (const j of m.rows("scheduled_jobs")) j.status = "done"; };

describe("the action table", () => {
  it("has a handler for every action", () => {
    expect(Object.keys(actions).sort()).toEqual([...TL_ACTIONS].sort());
  });
});

describe("person.add", () => {
  it("adds the person, queues the read before setting reading, and the client's first proof read", async () => {
    const m = world({ people: [], pieces: [], versions: [] });
    const r = await act(m, "person.add", USER_A_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/in/Dana-Levi/?utm=x", role: "CEO" });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ restored: false, queued: true, proof_queued: true });
    const p = personOf(m, String(r.body.person_id))!;
    expect(p).toMatchObject({ client_id: A, linkedin_slug: "dana-levi", linkedin_url: "https://www.linkedin.com/in/dana-levi", role: "CEO", status: "reading", created_by: USER_A });
    expect(jobs(m, "tl_read")).toHaveLength(1);
    expect(jobs(m, "tl_read")[0].payload).toEqual({ person_id: p.id, requested_by: USER_A, requested_by_staff: false });
    expect(jobs(m, "tl_proof")[0].payload).toEqual({ site: true, requested_by: USER_A, requested_by_staff: false });
    // The read job is written before the person is set to reading.
    const readAt = m.writes.findIndex((w) => w.table === "scheduled_jobs" && w.rows[0]?.kind === "tl_read");
    const readingAt = m.writes.findIndex((w) => w.table === "tl_people" && w.op === "update" && w.rows[0]?.status === "reading");
    expect(readAt).toBeGreaterThanOrEqual(0);
    expect(readAt).toBeLessThan(readingAt);
  });

  // 8 Dec 2026: Uproar asked for posts on Wendover's company page too. A company page address adds the page.
  it("adds a company page as a page, read like a person", async () => {
    const m = world({ people: [], pieces: [], versions: [], tlOnly: true });
    const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/company/Acme-Housing/posts/?feedView=all" });
    expect(r.status).toBe(202);
    const p = personOf(m, String(r.body.person_id))!;
    expect(p).toMatchObject({ kind: "page", linkedin_slug: "acme-housing", linkedin_url: "https://www.linkedin.com/company/acme-housing", status: "reading" });
    expect(jobs(m, "tl_read")).toHaveLength(1);
  });

  // Lital, 8 Dec 2026: a company page must never overlap the client's content calendar, which plans the LinkedIn page.
  it("refuses a company page for a company with a content calendar, adding nothing", async () => {
    const m = world({ people: [], pieces: [], versions: [] });
    const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/company/acme-housing" });
    expect(r.status).toBe(409);
    expect(String(r.body.error)).toMatch(/content calendar/);
    expect(m.rows("tl_people")).toHaveLength(0);
    expect(jobs(m, "tl_read")).toHaveLength(0);
  });

  it("refuses an address that is not a LinkedIn profile or company page with 400", async () => {
    const m = world();
    for (const url of ["https://www.linkedin.com/school/acme/", "https://evil.com/in/dana", "dana"]) {
      const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: url });
      expect(r.status).toBe(400);
      expect(String(r.body.error)).not.toMatch(/[—–]/);
    }
    expect(m.rows("tl_people")).toHaveLength(2);
  });

  it("refuses someone already here with 409", async () => {
    const m = world();
    const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: `https://linkedin.com/in/${P_OMER}` });
    expect(r.status).toBe(409);
  });

  it("refuses an eleventh active person with 429", async () => {
    const people = Array.from({ length: 10 }, (_, i) => person(u(200 + i)));
    people.push(person(u(300), { archived_at: ago(DAY) }));
    const m = world({ people, pieces: [], versions: [] });
    const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/in/eleven" });
    expect(r.status).toBe(429);
    expect(m.rows("tl_people")).toHaveLength(11);
  });

  it("the screen holds Add a person at the same limit the server keeps", () => {
    expect(MAX_PEOPLE).toBe(LIMITS.people);
  });

  it("restores an archived person with the same profile instead of adding a second one", async () => {
    const m = world({ people: [person(P_OMER, { linkedin_slug: "omer", archived_at: ago(DAY), status: "ready" })], pieces: [], versions: [] });
    const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/in/omer", expertise: "Ops" });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ person_id: P_OMER, restored: true });
    expect(m.rows("tl_people")).toHaveLength(1);
    expect(personOf(m, P_OMER)).toMatchObject({ archived_at: null, expertise: "Ops", status: "ready" });
    // A person who read well before is not read again on restore.
    expect(jobs(m, "tl_read")).toHaveLength(0);
  });

  // 3 Dec 2026, Wendover Housing: Jonathan Wolf was added with spend off and read later from the Read button, so the
  // company site was never read and every draft had no facts or sources. Any read starts the company's first proof read.
  it("a read started from the Read button queues the company's first proof read, once", async () => {
    const m = world();
    expect(jobs(m, "tl_proof")).toHaveLength(0);
    expect(await act(m, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_read")).toHaveLength(1);
    expect(jobs(m, "tl_proof")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ site: true }) })]);

    // The site was read once (even if it found nothing): a later read queues no other.
    finishJobs(m);
    expect(await act(m, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_proof")).toHaveLength(1);
  });

  it("queues no proof read with a read when the tab is off or the company has proof", async () => {
    const off = world();
    off.rows("clients").find((c) => c.id === A)!.thought_leadership_enabled = false;
    await act(off, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER });
    expect(jobs(off, "tl_proof")).toHaveLength(0);
    const has = world({ proof: [{ id: u(900), client_id: A, person_id: null, kind: "site", status: "read", url: "https://acme.com/", removed_at: null, created_at: ago(DAY) }] });
    await act(has, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER });
    expect(jobs(has, "tl_proof")).toHaveLength(0);
  });

  it("with spend off queues nothing; turning the client's spend on queues the read and the proof", async () => {
    const m = world({ people: [], pieces: [], versions: [], clientSpend: false });
    const r = await act(m, "person.add", STAFF_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/in/new-one" });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ queued: false });
    expect(jobs(m)).toHaveLength(0);
    const id = String(r.body.person_id);
    expect(personOf(m, id)!.status).toBe("new");

    const on = await act(m, "spend.switch", ADMIN_C, { action: "spend.switch", client_id: A, on: true });
    expect(on.status).toBe(200);
    expect(m.rows("clients").find((c) => c.id === A)!.tl_spend_allowed).toBe(true);
    expect(on.body).toMatchObject({ on: true, queued: { reads: 1, proof: 1 } });
    expect(jobs(m, "tl_read")[0].payload).toMatchObject({ person_id: id, requested_by: ADMIN, requested_by_staff: true });
    expect(jobs(m, "tl_proof")[0].payload).toMatchObject({ site: true });
    expect(personOf(m, id)!.status).toBe("reading");
  });
});

describe("spend.switch", () => {
  it("turned on globally re-queues the clients already allowed: new people and reads skipped for spend, never a failed read", async () => {
    const m = world({
      spend: false,
      people: [
        person(P_DANA, { status: "new", last_good_read_at: null }),
        person(P_SKIP, { status: "read_failed", last_good_read_at: null }),
        person(P_FAIL, { status: "read_failed", last_good_read_at: null }),
        person(P_NEW_B, { client_id: B, status: "new", last_good_read_at: null }),
      ],
      pieces: [], versions: [],
      proof: [{ id: PR_OMER, client_id: A, person_id: null, kind: "manual_url", status: "pending", url: "https://acme.com/case", removed_at: null, created_at: ago(DAY) },
        { id: u(41), client_id: A, person_id: null, kind: "site_page", status: "read", url: "https://acme.com/a", removed_at: null, created_at: ago(DAY) }],
      jobs: [
        { id: u(80), kind: "tl_read", client_id: A, status: "skipped", reason: "spend_off", payload: { person_id: P_SKIP }, created_at: ago(2 * DAY), dedupe_key: "a" },
        { id: u(81), kind: "tl_read", client_id: A, status: "done", reason: "Read failed: posts_run_failed.", payload: { person_id: P_FAIL }, created_at: ago(DAY), dedupe_key: "b" },
        { id: u(82), kind: "tl_read", client_id: A, status: "skipped", reason: "spend_off", payload: { person_id: P_FAIL }, created_at: ago(3 * DAY), dedupe_key: "c" },
      ],
    });
    const r = await act(m, "spend.switch", ADMIN_C, { action: "spend.switch", on: true });
    expect(r.status).toBe(200);
    expect(m.rows("app_settings").find((s) => s.key === "tl_spend_approved")!.value).toBe("true");
    const read = jobs(m, "tl_read").filter((j) => j.status === "queued").map((j) => (j.payload as Row).person_id).sort();
    expect(read).toEqual([P_DANA, P_SKIP].sort());
    // A client with read proof and pending rows gets a proof job without the site map (from the sweep or the switch).
    expect(jobs(m, "tl_proof")).toHaveLength(1);
    expect(jobs(m, "tl_proof")[0].payload).not.toHaveProperty("site");
    expect(r.body).toMatchObject({ queued: { reads: 2 } });
  });

  it("turned on re-queues a person whose learning was skipped for spend after a good read", async () => {
    const m = world({
      spend: false,
      people: [person(P_SKIP, { status: "read_failed", last_good_read_at: ago(DAY), voice: null }), person(P_FAIL, { status: "read_failed", last_good_read_at: ago(DAY), voice: null })],
      pieces: [], versions: [],
      jobs: [
        { id: u(80), kind: "tl_read", client_id: A, status: "done", reason: "Read 4 posts.", payload: { person_id: P_SKIP }, created_at: ago(DAY + HOUR), dedupe_key: "a" },
        { id: u(81), kind: "tl_learn", client_id: A, status: "skipped", reason: "spend_off", payload: { person_id: P_SKIP }, created_at: ago(DAY), dedupe_key: "b" },
        { id: u(82), kind: "tl_learn", client_id: A, status: "failed", reason: "Learning stopped at voice", payload: { person_id: P_FAIL }, created_at: ago(DAY), dedupe_key: "c" },
      ],
    });
    const r = await act(m, "spend.switch", ADMIN_C, { action: "spend.switch", on: true });
    expect(r.body).toMatchObject({ queued: { reads: 1 } });
    expect(jobs(m, "tl_read").filter((j) => j.status === "queued").map((j) => (j.payload as Row).person_id)).toEqual([P_SKIP]);
  });

  it("turned off queues nothing", async () => {
    const m = world({ people: [person(P_DANA, { status: "new", last_good_read_at: null })], pieces: [], versions: [] });
    const r = await act(m, "spend.switch", ADMIN_C, { action: "spend.switch", client_id: A, on: false });
    expect(r.status).toBe(200);
    expect(m.rows("clients").find((c) => c.id === A)!.tl_spend_allowed).toBe(false);
    expect(jobs(m)).toHaveLength(0);
  });
});

describe("person.link", () => {
  it("refuses staff linking a person to a staff account, their own included; an admin may", async () => {
    const m = world();
    const own = await act(m, "person.link", STAFF_C, { action: "person.link", person_id: P_OMER, user_id: STAFF });
    expect(own.status).toBe(403);
    expect(personOf(m, P_OMER)!.user_id).toBeNull();
    const admin = await act(m, "person.link", ADMIN_C, { action: "person.link", person_id: P_OMER, user_id: STAFF });
    expect(admin.status).toBe(200);
    expect(personOf(m, P_OMER)!.user_id).toBe(STAFF);
  });

  it("lets staff link a client user of the company, never one of another company", async () => {
    const m = world();
    expect((await act(m, "person.link", STAFF_C, { action: "person.link", person_id: P_OMER, user_id: USER_A })).status).toBe(200);
    expect(personOf(m, P_OMER)!.user_id).toBe(USER_A);
    expect((await act(m, "person.link", STAFF_C, { action: "person.link", person_id: P_OMER, user_id: USER_B })).status).toBe(404);
  });

  it("keeps the history and sends approved and waiting pieces back to draft", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { status: "approved", approved_version_id: V_DANA, approved_by: DANA, approved_at: ago(HOUR) });
    m.rows("tl_pieces").push({ id: PC_DANA2, client_id: A, person_id: P_DANA, kind: "post", status: "waiting_approval", current_version_id: null, approved_version_id: null });
    const r = await act(m, "person.link", STAFF_C, { action: "person.link", person_id: P_DANA, user_id: USER_A });
    expect(r.status).toBe(200);
    const links = m.rows("tl_person_links").filter((l) => l.person_id === P_DANA);
    expect(links).toHaveLength(2);
    expect(links.find((l) => l.user_id === DANA)!.cleared_at).toBe(NOW.toISOString());
    expect(links.find((l) => l.user_id === USER_A)).toMatchObject({ set_by: STAFF, set_at: NOW.toISOString(), cleared_at: null, client_id: A });
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "draft", approved_version_id: null, approved_by: null, approved_at: null });
    expect(pieceOf(m, PC_DANA2).status).toBe("draft");
  });

  it("clears a link with user_id null", async () => {
    const m = world();
    const r = await act(m, "person.link", STAFF_C, { action: "person.link", person_id: P_DANA, user_id: null });
    expect(r.status).toBe(200);
    expect(personOf(m, P_DANA)!.user_id).toBeNull();
    expect(m.rows("tl_person_links")[0].cleared_at).toBe(NOW.toISOString());
  });

  it("lists the company's client users, plus staff accounts for an admin", async () => {
    const m = world();
    const staff = await act(m, "person.linkable_users", STAFF_C, { action: "person.linkable_users", person_id: P_OMER });
    expect((staff.body.users as Row[]).map((x) => x.user_id).sort()).toEqual([USER_A, DANA].sort());
    const admin = await act(m, "person.linkable_users", ADMIN_C, { action: "person.linkable_users", person_id: P_OMER });
    expect((admin.body.users as Row[]).map((x) => x.user_id).sort()).toEqual([USER_A, DANA, ADMIN, STAFF].sort());
  });
});

describe("versions and approval", () => {
  it("a staff edit after approval saves a version and sends the piece back to waiting", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { status: "approved", approved_version_id: V_DANA, approved_by: DANA });
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_DANA, body: "Body D, sharper" });
    expect(r.status).toBe(200);
    const p = pieceOf(m, PC_DANA);
    expect(p.status).toBe("waiting_approval");
    expect(p.body).toBe("Body D, sharper");
    expect(p.current_version_id).not.toBe(V_DANA);
    expect(p.approved_version_id).toBe(V_DANA);
    const v = m.rows("tl_piece_versions").find((x) => x.id === p.current_version_id)!;
    expect(v).toMatchObject({ piece_id: PC_DANA, client_id: A, hook: "Hook D", body: "Body D, sharper", by: STAFF, reason: "edit", at: NOW.toISOString() });
    // The edit teaches the person's preferences, in a job.
    expect(m.rows("tl_signals")).toEqual([expect.objectContaining({ person_id: P_DANA, kind: "edit", payload: { before: "Hook D\n\nBody D", after: "Hook D\n\nBody D, sharper" } })]);
    expect(jobs(m, "tl_pref")).toHaveLength(1);
  });

  it("the linked person's own edit to an approved piece approves the new version at once", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { status: "waiting_approval" });
    const r = await act(m, "piece.edit", DANA_C, { action: "piece.edit", piece_id: PC_DANA, hook: "My hook" });
    expect(r.status).toBe(200);
    const p = pieceOf(m, PC_DANA);
    expect(p).toMatchObject({ status: "approved", approved_by: DANA, approved_at: NOW.toISOString() });
    expect(p.approved_version_id).toBe(p.current_version_id);
    expect(p.current_version_id).not.toBe(V_DANA);
  });

  it("an edit never makes a design, whatever it changes: a design is made only by its button (owner, 3 Dec 2026: no credits without the click)", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { image_source: "generated", image_path: "a/tl/pc-1.png" });
    for (const fields of [{ body: "Body D, sharper" }, { hook: "A sharper hook" }]) {
      const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_DANA, ...fields });
      expect(r.body).toMatchObject({ changed: true, image_queued: false });
    }
    expect(jobs(m, "tl_image")).toHaveLength(0);
    expect(pieceOf(m, PC_DANA)).toMatchObject({ hook: "A sharper hook", image_source: "generated", image_path: "a/tl/pc-1.png" });

    Object.assign(pieceOf(m, PC_OMER), { kind: "article", title: "Old title", hook: "Opening.", sections: [], image_source: "generated", image_path: "a/tl/po-1.png" });
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_OMER, title: "New title" });
    expect(r.body).toMatchObject({ image_queued: false });
    expect(jobs(m, "tl_image")).toHaveLength(0);
    expect(pieceOf(m, PC_OMER).image_source).toBe("generated");

    const up = world();
    Object.assign(pieceOf(up, PC_DANA), { image_source: "uploaded", image_path: "a/tl/pc-up.png" });
    await act(up, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_DANA, hook: "New hook" });
    expect(jobs(up, "tl_image")).toHaveLength(0);
    expect(pieceOf(up, PC_DANA).image_source).toBe("uploaded");
  });

  it("refuses an edit while the piece is being rewritten", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_OMER), { status: "drafting", claim_job_id: u(90) });
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_OMER, body: "x" });
    expect(r).toEqual({ status: 409, body: { error: "This piece is being rewritten" } });
    const up = await act(m, "piece.upload_image", STAFF_C, { action: "piece.upload_image", piece_id: PC_OMER, image: pngDataUrl() });
    expect(up.status).toBe(409);
    expect(m.rows("tl_piece_versions")).toHaveLength(2);
  });

  it("rebuilds an article's body from its opening and sections when either is edited, so later checks read the current text", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_OMER), {
      kind: "article", title: "T", hook: "Old opening.", body: "Old opening.\n\n## Old?\n\nOld body.", sections: [{ heading: "Old?", body: "Old body." }],
    });
    expect((await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_OMER, sections: [{ heading: "Why now?", body: "Because." }] })).status).toBe(200);
    expect(pieceOf(m, PC_OMER).body).toBe("Old opening.\n\n## Why now?\n\nBecause.");
    expect((await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_OMER, hook: "New opening." })).status).toBe(200);
    expect(pieceOf(m, PC_OMER).body).toBe("New opening.\n\n## Why now?\n\nBecause.");
    const last = m.rows("tl_piece_versions").at(-1)!;
    expect(last.body).toBe("New opening.\n\n## Why now?\n\nBecause.");
    expect(String((m.rows("tl_signals").at(-1)!.payload as Row).after)).toContain("New opening.");
  });

  // QA 2 Dec 2026, T1-01: a drafted article's opening runs up to 3000 characters,
  // and the editor sends the whole opening back on every Save.
  const longArticle = (m: World, status = "draft") => {
    const intro = `${"Our churn numbers lied to us for two years and nobody asked why".repeat(24).slice(0, 1499)}.`;
    const sections = [{ heading: "What did we measure?", body: "Logins." }, { heading: "What should we measure?", body: "Outcomes." }];
    Object.assign(pieceOf(m, PC_OMER), {
      kind: "article", status, title: "Vanity metrics", hook: intro, sections, body: [intro, ...sections.map((s) => `## ${s.heading}\n\n${s.body}`)].join("\n\n"),
      approved_version_id: status === "approved" ? V_OMER : null,
    });
    return { intro, sections };
  };

  it("an edit to one section of an article keeps its whole opening", async () => {
    const m = world();
    const { intro, sections } = longArticle(m);
    expect(intro.length).toBe(1500);
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_OMER, title: "Vanity metrics", hook: intro, sections: [sections[0], { ...sections[1], body: "Outcomes, not logins." }] });
    expect(r.status).toBe(200);
    expect(String(pieceOf(m, PC_OMER).hook)).toBe(intro);
    expect(String(m.rows("tl_piece_versions").at(-1)!.hook)).toBe(intro);
  });

  it("a Save of an approved article with nothing changed makes no version and keeps it approved", async () => {
    const m = world();
    const { intro, sections } = longArticle(m, "approved");
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC_OMER, title: "Vanity metrics", hook: intro, sections });
    expect(r).toMatchObject({ status: 200, body: { changed: false, status: "approved" } });
    expect(m.rows("tl_piece_versions")).toHaveLength(2);
    expect(pieceOf(m, PC_OMER).status).toBe("approved");
  });

  it("send: the linked person's send approves; anyone else's waits", async () => {
    const m = world();
    const staff = await act(m, "piece.send", STAFF_C, { action: "piece.send", piece_id: PC_DANA });
    expect(staff.status).toBe(200);
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "waiting_approval", approved_version_id: null });
    Object.assign(pieceOf(m, PC_DANA), { status: "draft" });
    const own = await act(m, "piece.send", DANA_C, { action: "piece.send", piece_id: PC_DANA });
    expect(own.status).toBe(200);
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "approved", approved_version_id: V_DANA, approved_by: DANA });
  });

  // QA 6 Dec 2026, TLS-01: nobody can approve for a person with no account, so nothing is sent to them.
  it("send: refuses a person with no account, and leaves the piece a draft", async () => {
    const m = world();
    const r = await act(m, "piece.send", STAFF_C, { action: "piece.send", piece_id: PC_OMER });
    expect(r.status).toBe(409);
    expect(String((r.body as { error?: string }).error)).toMatch(/no account/i);
    expect(pieceOf(m, PC_OMER).status).toBe("draft");
  });

  it("approve ties the approval to the current version", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { status: "waiting_approval" });
    const r = await act(m, "piece.approve", DANA_C, { action: "piece.approve", piece_id: PC_DANA, version_id: V_DANA });
    expect(r.status).toBe(200);
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "approved", approved_version_id: V_DANA, approved_by: DANA, approved_at: NOW.toISOString() });
  });

  // 6 Dec 2026, owner: "ask if they want an ai photo in xyz style". The choice rides on the job; a card is the default.
  it("New image takes the style asked for: an AI photo or a designed card, and refuses any other", async () => {
    const m = world();
    expect(await act(m, "piece.new_image", STAFF_C, { action: "piece.new_image", piece_id: PC_DANA, style: "photo" })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_image")[0].payload).toEqual({ piece_id: PC_DANA, person_id: P_DANA, requested_by: STAFF, requested_by_staff: true, style: "photo" });
    const bad = world();
    expect((await act(bad, "piece.new_image", STAFF_C, { action: "piece.new_image", piece_id: PC_DANA, style: "video" })).status).toBe(400);
    expect(jobs(bad, "tl_image")).toHaveLength(0);
  });

  it("New image after approval: the job is queued before the piece waits for it, and the new image sends it back to waiting", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { status: "approved", approved_version_id: V_DANA, approved_by: DANA });
    const r = await act(m, "piece.new_image", STAFF_C, { action: "piece.new_image", piece_id: PC_DANA });
    expect(r).toMatchObject({ status: 202, body: { queued: true } });
    const job = jobs(m, "tl_image")[0];
    expect(job.payload).toEqual({ piece_id: PC_DANA, person_id: P_DANA, requested_by: STAFF, requested_by_staff: true });
    expect(pieceOf(m, PC_DANA).image_source).toBe("pending");
    const order = m.writes.map((w) => `${w.table}:${w.op}`);
    expect(order.indexOf("scheduled_jobs:insert")).toBeLessThan(order.indexOf("tl_pieces:update"));

    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const call = (async () => ({ ok: true, status: 200, data: { image_url: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}` }, text: "" }) as CallResult) as unknown as typeof callFunction;
    const env: CallEnv = { url: "https://project.test", serviceKey: "k", secret: "s", actAs: null };
    const out = await runTlImage(m.db, { ...job, status: "running", attempts: 1, max_attempts: 3 } as unknown as ScheduledJob, { call, env, now: () => NOW });
    expect(out.status).toBe("done");
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "waiting_approval", image_source: "generated", approved_version_id: V_DANA });
  });

  it("upload image stores the file under the piece, saves a version and follows the approval rule", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_DANA), { status: "approved", approved_version_id: V_DANA });
    const r = await act(m, "piece.upload_image", STAFF_C, { action: "piece.upload_image", piece_id: PC_DANA, image: pngDataUrl() });
    expect(r.status).toBe(200);
    const path = `${A}/tl/${PC_DANA}-upload-1.png`;
    expect(m.files(IMAGE_BUCKET)).toEqual([path]);
    const p = pieceOf(m, PC_DANA);
    expect(p).toMatchObject({ image_path: path, image_source: "uploaded", status: "waiting_approval" });
    expect(m.rows("tl_piece_versions").find((v) => v.id === p.current_version_id)).toMatchObject({ image_path: path, hook: "Hook D", body: "Body D", reason: "upload_image", by: STAFF });
    const again = await act(m, "piece.upload_image", STAFF_C, { action: "piece.upload_image", piece_id: PC_DANA, image: pngDataUrl() });
    expect(again.status).toBe(200);
    expect(m.files(IMAGE_BUCKET)).toContain(`${A}/tl/${PC_DANA}-upload-2.png`);
  });

  it("refuses an upload that is not a PNG or JPEG, or is over 8 MB", async () => {
    const m = world();
    const gif = `data:image/gif;base64,${Buffer.from("GIF89a").toString("base64")}`;
    expect((await act(m, "piece.upload_image", STAFF_C, { action: "piece.upload_image", piece_id: PC_OMER, image: gif })).status).toBe(400);
    const fake = `data:image/png;base64,${Buffer.from("not a png at all").toString("base64")}`;
    expect((await act(m, "piece.upload_image", STAFF_C, { action: "piece.upload_image", piece_id: PC_OMER, image: fake })).status).toBe(400);
    const big = new Uint8Array(8 * 1024 * 1024 + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const huge = `data:image/png;base64,${Buffer.from(big).toString("base64")}`;
    expect((await act(m, "piece.upload_image", STAFF_C, { action: "piece.upload_image", piece_id: PC_OMER, image: huge })).status).toBe(400);
    expect(m.files(IMAGE_BUCKET)).toEqual([]);
  });

  // 3 Dec 2026: Jonathan Wolf's LinkedIn photo is shown only to signed-in members, so no reader can fetch it and his
  // picture stayed "JW". Change photo sets a person's photo by hand, with no spend; a later read never replaces it.
  it("Change photo stores the person's photo and sets it, with no spend, and refuses a file that is not a PNG or JPEG", async () => {
    const m = world();
    const before = paidCalls.length;
    const r = await act(m, "person.update", STAFF_C, { action: "person.update", person_id: P_OMER, photo: pngDataUrl() });
    expect(r.status).toBe(200);
    const path = personOf(m, P_OMER)!.photo_path as string;
    expect(path).toMatch(new RegExp(`^${A}/people/${P_OMER}/photo-uploaded-\\d+\\.png$`));
    expect(isUploadedPhoto(path)).toBe(true);
    expect(m.files(IMAGE_BUCKET)).toEqual([path]);
    expect(paidCalls.length).toBe(before);
    const gif = `data:image/gif;base64,${Buffer.from("GIF89a").toString("base64")}`;
    expect((await act(m, "person.update", STAFF_C, { action: "person.update", person_id: P_OMER, photo: gif })).status).toBe(400);
    expect(personOf(m, P_OMER)!.photo_path).toBe(path);
    expect(isUploadedPhoto(`${A}/people/${P_OMER}/photo.jpg`)).toBe(false);
  });
});

function pngDataUrl(): string {
  return `data:image/png;base64,${Buffer.from(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])).toString("base64")}`;
}

describe("signals", () => {
  it("New copy with a note writes a signal and queues the jobs, with no model call in the request", async () => {
    const m = world();
    const before = paidCalls.length;
    const r = await act(m, "piece.new_copy", STAFF_C, { action: "piece.new_copy", piece_id: PC_OMER, note: "Shorter, and no question at the end" });
    expect(r).toMatchObject({ status: 202, body: { queued: true } });
    expect(m.rows("tl_signals")).toEqual([expect.objectContaining({ person_id: P_OMER, client_id: A, kind: "note", payload: { note: "Shorter, and no question at the end", before: "Hook O\n\nBody O" }, at: NOW.toISOString() })]);
    expect(jobs(m, "tl_pref")[0].payload).toEqual({ person_id: P_OMER, requested_by: STAFF, requested_by_staff: true });
    // The merge waits about 10 minutes, so the signals of one sitting go together.
    expect(jobs(m, "tl_pref")[0].available_at).toBe(new Date(NOW.getTime() + 10 * 60_000).toISOString());
    expect(jobs(m, "tl_draft")[0].payload).toEqual({ piece_id: PC_OMER, person_id: P_OMER, requested_by: STAFF, requested_by_staff: true });
    expect(paidCalls.length).toBe(before);
  });

  it("pinning and dropping a topic changes the topics and writes signals", async () => {
    const m = world();
    personOf(m, P_OMER)!.topics = [{ name: "Incident response", state: "learned" }, { name: "Hiring", state: "learned" }];
    expect((await act(m, "person.update", STAFF_C, { action: "person.update", person_id: P_OMER, topic: { name: "Incident response", state: "pinned" } })).status).toBe(200);
    expect((await act(m, "person.update", STAFF_C, { action: "person.update", person_id: P_OMER, topic: { name: "hiring", state: "dropped" } })).status).toBe(200);
    expect(personOf(m, P_OMER)!.topics).toEqual([{ name: "Incident response", state: "pinned" }, { name: "Hiring", state: "dropped" }]);
    expect(m.rows("tl_signals").map((s) => [s.kind, s.payload])).toEqual([["pin", { topic: "Incident response" }], ["drop", { topic: "Hiring" }]]);
    // One open preferences job: the second signal waits for it.
    expect(jobs(m, "tl_pref")).toHaveLength(1);
  });

  // QA 2 Dec 2026, T1-02: Unpin and Bring back send "learned"; a topic the person typed in stays theirs.
  it("a topic added by hand stays added after Pin then Unpin, and after Drop then Bring back, so the next read keeps it", async () => {
    const m = world();
    personOf(m, P_OMER)!.topics = [{ name: "Learned one", state: "learned" }];
    const press = (name: string, state: string) => act(m, "person.update", STAFF_C, { action: "person.update", person_id: P_OMER, topic: { name, state } });
    for (const [name, state] of [["Pricing", "added"], ["Pricing", "pinned"], ["Pricing", "learned"], ["Hiring", "added"], ["Hiring", "dropped"], ["Hiring", "learned"]]) {
      expect((await press(name, state)).status).toBe(200);
    }
    const topics = personOf(m, P_OMER)!.topics as Row[];
    expect(topics.filter((t) => t.name !== "Learned one").map((t) => [t.name, t.state])).toEqual([["Pricing", "added"], ["Hiring", "added"]]);
    // The next read of their posts learns nothing about either.
    expect(mergeTopics(topics, [{ name: "Something new" }]).map((t) => t.name)).toEqual(expect.arrayContaining(["Pricing", "Hiring"]));
    // A learned topic unpinned goes back to learned, as before.
    await press("Learned one", "pinned");
    await press("Learned one", "learned");
    expect((personOf(m, P_OMER)!.topics as Row[]).find((t) => t.name === "Learned one")!.state).toBe("learned");
  });
});

describe("piece.mark_posted", () => {
  it("refuses a linked person's piece that is not approved at its current version", async () => {
    const m = world();
    const r = await act(m, "piece.mark_posted", DANA_C, { action: "piece.mark_posted", piece_id: PC_DANA, url: "https://www.linkedin.com/posts/dana_1" });
    expect(r.status).toBe(409);
    Object.assign(pieceOf(m, PC_DANA), { status: "approved", approved_version_id: V_DANA });
    const ok = await act(m, "piece.mark_posted", DANA_C, { action: "piece.mark_posted", piece_id: PC_DANA, url: "https://www.linkedin.com/posts/dana_1" });
    expect(ok.status).toBe(200);
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "published", published_url: "https://www.linkedin.com/posts/dana_1", published_at: NOW.toISOString(), posted_without_approval: false });
  });

  // QA 6 Dec 2026, TLS-05: staff post by hand for a linked person too, once the person has approved the current version.
  it("lets staff mark a linked person's approved piece as posted, with approval recorded; an unapproved one still waits", async () => {
    const m = world();
    const url = "https://www.linkedin.com/posts/dana_2";
    expect((await act(m, "piece.mark_posted", STAFF_C, { action: "piece.mark_posted", piece_id: PC_DANA, url })).status).toBe(409);
    Object.assign(pieceOf(m, PC_DANA), { status: "approved", approved_version_id: V_DANA });
    const ok = await act(m, "piece.mark_posted", STAFF_C, { action: "piece.mark_posted", piece_id: PC_DANA, url });
    expect(ok.status).toBe(200);
    expect(pieceOf(m, PC_DANA)).toMatchObject({ status: "published", published_url: url, posted_without_approval: false });
  });

  it("takes the link's host, never its text", async () => {
    const m = world();
    for (const url of ["https://evil.com/linkedin.com/x", "https://linkedin.com.evil.com/x", "https://evillinkedin.com/x", "javascript:alert(1)//linkedin.com", "not a url"]) {
      expect((await act(m, "piece.mark_posted", STAFF_C, { action: "piece.mark_posted", piece_id: PC_OMER, url })).status).toBe(400);
    }
    expect(pieceOf(m, PC_OMER).status).toBe("draft");
  });

  it("records an unlinked person's piece as posted without approval", async () => {
    const m = world();
    const r = await act(m, "piece.mark_posted", STAFF_C, { action: "piece.mark_posted", piece_id: PC_OMER, url: "https://linkedin.com/feed/update/urn:li:activity:1" });
    expect(r.status).toBe(200);
    expect(pieceOf(m, PC_OMER)).toMatchObject({ status: "published", posted_without_approval: true });
  });
});

// QA 6 Dec 2026, TLS-02: a piece whose date passed is given a new one by staff: a date after today, safe to repeat.
describe("piece.redate", () => {
  const redate = (m: ReturnType<typeof world>, caller: TlCaller, planned_for: unknown, piece_id = PC_OMER) => act(m, "piece.redate", caller, { action: "piece.redate", piece_id, planned_for });
  const FUTURE = new Date(NOW.getTime() + 5 * DAY).toISOString().slice(0, 10);

  it("gives the piece the new date and takes it out of the set-aside pieces", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_OMER), { planned_for: "2020-01-01", date_passed: true });
    const r = await redate(m, STAFF_C, FUTURE);
    expect(r).toMatchObject({ status: 200, body: { changed: true, planned_for: FUTURE } });
    expect(pieceOf(m, PC_OMER)).toMatchObject({ planned_for: FUTURE, date_passed: false });
  });

  it("changes nothing when the same date is sent again", async () => {
    const m = world();
    await redate(m, STAFF_C, FUTURE);
    const again = await redate(m, STAFF_C, FUTURE);
    expect(again).toMatchObject({ status: 200, body: { changed: false } });
  });

  it("refuses today, the past and anything that is not a date", async () => {
    const m = world();
    for (const bad of [NOW.toISOString().slice(0, 10), "2020-01-01", "2026-13-45", "tomorrow", "", null, 5]) expect((await redate(m, STAFF_C, bad)).status).toBe(400);
  });

  it("leaves a posted piece alone", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_OMER), { status: "published" });
    expect((await redate(m, STAFF_C, FUTURE)).status).toBe(409);
  });
});

describe("limits", () => {
  const tagged = (kind: string, ref: string, tag: string, at: string, i: number): Row => ({
    id: u(500 + i), kind, client_id: A, status: "done", dedupe_key: `${kind}:${ref}:${tag}:x${i}`, payload: { piece_id: ref }, created_at: at,
  });

  it("refuses the sixth New copy of a piece in a day; one from yesterday does not count", async () => {
    const recent = [0, 1, 2, 3].map((i) => tagged("tl_draft", PC_OMER, "new_copy", ago(HOUR), i));
    const m = world({ jobs: [...recent, tagged("tl_draft", PC_OMER, "new_copy", ago(25 * HOUR), 9)] });
    expect((await act(m, "piece.new_copy", STAFF_C, { action: "piece.new_copy", piece_id: PC_OMER })).status).toBe(202);
    finishJobs(m);
    const sixth = await act(m, "piece.new_copy", STAFF_C, { action: "piece.new_copy", piece_id: PC_OMER });
    expect(sixth.status).toBe(429);
    expect(String(sixth.body.error)).not.toMatch(/[—–]/);
  });

  it("refuses the sixth New image of a piece in a day", async () => {
    const m = world({ jobs: [0, 1, 2, 3, 4].map((i) => tagged("tl_image", PC_OMER, "new_image", ago(HOUR), i)) });
    expect((await act(m, "piece.new_image", STAFF_C, { action: "piece.new_image", piece_id: PC_OMER })).status).toBe(429);
    expect(pieceOf(m, PC_OMER).image_source).toBe("none");
  });

  it("a client user refreshes a person's read at most once in 7 days from the last good read; staff any time", async () => {
    const m = world();
    personOf(m, P_OMER)!.last_good_read_at = ago(3 * DAY);
    expect((await act(m, "person.read", USER_A_C, { action: "person.read", person_id: P_OMER })).status).toBe(429);
    expect((await act(m, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER })).status).toBe(202);
    expect(personOf(m, P_OMER)!.status).toBe("reading");
    const m2 = world();
    personOf(m2, P_OMER)!.last_good_read_at = ago(8 * DAY);
    expect(await act(m2, "person.read", USER_A_C, { action: "person.read", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: true } });
  });

  it("lets a client user read again a person whose learning failed after a good read, with no week to wait", async () => {
    const m = world();
    Object.assign(personOf(m, P_OMER)!, { status: "read_failed", last_good_read_at: ago(HOUR), voice: null });
    expect(await act(m, "person.read", USER_A_C, { action: "person.read", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: true } });
    expect(personOf(m, P_OMER)!.status).toBe("reading");
  });

  const readAgain = async (m: World, caller: TlCaller, id: string) => {
    const r = await act(m, "person.read", caller, { action: "person.read", person_id: id });
    finishJobs(m);
    personOf(m, id)!.status = "read_failed";
    return r;
  };

  it("a client user reads one person at most 3 times a day; staff any time", async () => {
    const m = world();
    Object.assign(personOf(m, P_OMER)!, { status: "read_failed", last_good_read_at: null });
    for (let i = 0; i < 3; i++) expect((await readAgain(m, USER_A_C, P_OMER)).status).toBe(202);
    const fourth = await readAgain(m, USER_A_C, P_OMER);
    expect(fourth.status).toBe(429);
    expect(String(fourth.body.error)).toMatch(/^[A-Z][^—–]*\.$/);
    expect((await readAgain(m, STAFF_C, P_OMER)).status).toBe(202);
  });

  it("a client user starts at most 10 reads a day for a company, adding people included; staff any time", async () => {
    const people = [0, 1, 2, 3, 4].map((i) => person(u(200 + i), { status: "read_failed", last_good_read_at: null }));
    const m = world({ people, pieces: [], versions: [] });
    for (let i = 0; i < 10; i++) expect((await readAgain(m, USER_A_C, u(200 + (i % 5)))).status).toBe(202);
    const eleventh = await readAgain(m, USER_A_C, u(200));
    expect(eleventh.status).toBe(429);
    expect(String(eleventh.body.error)).toMatch(/^[A-Z][^—–]*\.$/);
    const add = await act(m, "person.add", USER_A_C, { action: "person.add", client_id: A, linkedin_url: "https://www.linkedin.com/in/one-more" });
    expect(add.status).toBe(429);
    expect(m.rows("tl_people")).toHaveLength(5);
    expect((await readAgain(m, STAFF_C, u(200))).status).toBe(202);
  });

  it("a client user extends a person's plan once a day; only a ready person's plan", async () => {
    const m = world();
    expect(await act(m, "plan.extend", USER_A_C, { action: "plan.extend", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_plan")[0].payload).toEqual({ person_id: P_OMER, requested_by: USER_A, requested_by_staff: false });
    finishJobs(m);
    expect((await act(m, "plan.extend", USER_A_C, { action: "plan.extend", person_id: P_OMER })).status).toBe(429);
    expect((await act(m, "plan.extend", STAFF_C, { action: "plan.extend", person_id: P_OMER })).status).toBe(202);
    personOf(m, P_DANA)!.status = "reading";
    expect((await act(m, "plan.extend", STAFF_C, { action: "plan.extend", person_id: P_DANA })).status).toBe(409);
  });

  it("piece.draft needs a ready person and queues the draft", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_OMER), { status: "idea", body: null, hook: null, current_version_id: null });
    expect(await act(m, "piece.draft", USER_A_C, { action: "piece.draft", piece_id: PC_OMER })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_draft")[0].payload).toEqual({ piece_id: PC_OMER, person_id: P_OMER, requested_by: USER_A, requested_by_staff: false });
    personOf(m, P_OMER)!.status = "read_failed";
    finishJobs(m);
    expect((await act(m, "piece.draft", USER_A_C, { action: "piece.draft", piece_id: PC_OMER })).status).toBe(409);
  });

  it("spend off: buttons save nothing paid and answer queued false", async () => {
    const m = world({ spend: false });
    expect(await act(m, "piece.new_copy", STAFF_C, { action: "piece.new_copy", piece_id: PC_OMER })).toMatchObject({ status: 202, body: { queued: false } });
    expect(await act(m, "piece.new_image", STAFF_C, { action: "piece.new_image", piece_id: PC_OMER })).toMatchObject({ status: 202, body: { queued: false } });
    expect(await act(m, "plan.extend", STAFF_C, { action: "plan.extend", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: false } });
    expect(await act(m, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: false } });
    expect(await act(m, "proof.refresh", STAFF_C, { action: "proof.refresh", client_id: A })).toMatchObject({ status: 202, body: { queued: false } });
    const add = await act(m, "proof.add", STAFF_C, { action: "proof.add", client_id: A, url: "https://acme.com/case-1" });
    expect(add).toMatchObject({ status: 202, body: { queued: false } });
    expect(jobs(m)).toHaveLength(0);
    expect(pieceOf(m, PC_OMER).image_source).toBe("none");
    expect(personOf(m, P_OMER)!.status).toBe("ready");
    expect(m.rows("tl_proof")).toHaveLength(1);
  });
});

describe("proof", () => {
  it("adds a proof URL as pending and queues the proof job", async () => {
    const m = world();
    const r = await act(m, "proof.add", USER_A_C, { action: "proof.add", client_id: A, url: "https://news.example.com/acme-wins", person_id: P_OMER });
    expect(r).toMatchObject({ status: 202, body: { queued: true } });
    expect(m.rows("tl_proof")[0]).toMatchObject({ client_id: A, person_id: P_OMER, kind: "manual_url", status: "pending", url: "https://news.example.com/acme-wins", outside_domain: true, created_at: NOW.toISOString() });
    expect(jobs(m, "tl_proof")[0].payload).toEqual({ requested_by: USER_A, requested_by_staff: false });
    expect((await act(m, "proof.add", USER_A_C, { action: "proof.add", client_id: A, url: "https://www.news.example.com/acme-wins/" })).status).toBe(409);
    expect((await act(m, "proof.add", USER_A_C, { action: "proof.add", client_id: A, url: "ftp://acme.com/x" })).status).toBe(400);
  });

  it("refuses the twenty-first proof URL of the day", async () => {
    const proof = Array.from({ length: 20 }, (_, i) => ({ id: u(600 + i), client_id: A, person_id: null, kind: "manual_url", status: "read", url: `https://acme.com/p${i}`, removed_at: null, created_at: ago(2 * HOUR) }));
    proof.push({ id: u(650), client_id: A, person_id: null, kind: "site_page", status: "read", url: "https://acme.com/site", removed_at: null, created_at: ago(HOUR) });
    const m = world({ proof });
    expect((await act(m, "proof.add", STAFF_C, { action: "proof.add", client_id: A, url: "https://acme.com/p21" })).status).toBe(429);
  });

  it("counts a re-add toward the day's limit, and a page that failed today stays failed when added again", async () => {
    const proof: Row[] = Array.from({ length: 18 }, (_, i) => ({ id: u(600 + i), client_id: A, person_id: null, kind: "manual_url", status: "read", url: `https://acme.com/p${i}`, removed_at: null, created_at: ago(2 * HOUR) }));
    const OLD = u(660);
    proof.push({ id: OLD, client_id: A, person_id: null, kind: "site_page", status: "failed", url: "https://acme.com/old", removed_at: ago(3 * DAY), created_at: ago(5 * DAY) });
    const m = world({ proof });
    const row = () => m.rows("tl_proof").find((r) => r.id === OLD)!;
    const add = (url: string) => act(m, "proof.add", USER_A_C, { action: "proof.add", client_id: A, url });
    const remove = () => act(m, "proof.remove", USER_A_C, { action: "proof.remove", proof_id: OLD });

    // A page that failed long ago is read again, and its re-add counts (19 today).
    expect(await add("https://acme.com/old")).toMatchObject({ status: 202, body: { proof_id: OLD, queued: true } });
    expect(row()).toMatchObject({ status: "pending", kind: "manual_url", removed_at: null, created_at: NOW.toISOString() });
    finishJobs(m);
    // It fails again; removed and added again the same day, it stays failed and nothing paid is queued.
    row().status = "failed";
    await remove();
    expect(await add("https://acme.com/old")).toMatchObject({ status: 202, body: { queued: false } });
    expect(row().status).toBe("failed");
    expect(jobs(m, "tl_proof")).toHaveLength(1);
    // The cycle never adds paid reads past the limit: one more new page reaches 20, then every add is refused.
    expect((await add("https://acme.com/new")).status).toBe(202);
    await remove();
    expect((await add("https://acme.com/old")).status).toBe(429);
    expect((await add("https://acme.com/another")).status).toBe(429);
  });

  it("a client user refreshes the library once in 7 days", async () => {
    const m = world();
    expect(await act(m, "proof.refresh", USER_A_C, { action: "proof.refresh", client_id: A })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_proof")[0].payload).toMatchObject({ site: true });
    finishJobs(m);
    expect((await act(m, "proof.refresh", USER_A_C, { action: "proof.refresh", client_id: A })).status).toBe(429);
    expect((await act(m, "proof.refresh", STAFF_C, { action: "proof.refresh", client_id: A })).status).toBe(202);
  });

  // QA 2 Dec 2026, T1-04: an added link's read holds the client's one open proof job.
  it("Read the site again right after a link was added asks the waiting job to read the site too", async () => {
    const m = world();
    await act(m, "proof.add", STAFF_C, { action: "proof.add", client_id: A, url: "https://news.example.com/acme-study" });
    expect(await act(m, "proof.refresh", STAFF_C, { action: "proof.refresh", client_id: A })).toMatchObject({ status: 202, body: { queued: true } });
    expect(jobs(m, "tl_proof")).toHaveLength(1);
    expect(jobs(m, "tl_proof")[0].payload).toMatchObject({ site: true });
    expect(String(jobs(m, "tl_proof")[0].dedupe_key)).toMatch(/^tl_proof:[^:]+:refresh:/);
  });

  it("a client user's refresh folded into a waiting job still counts toward the week's one", async () => {
    const m = world();
    await act(m, "proof.add", USER_A_C, { action: "proof.add", client_id: A, url: "https://news.example.com/acme-study" });
    expect(await act(m, "proof.refresh", USER_A_C, { action: "proof.refresh", client_id: A })).toMatchObject({ status: 202, body: { queued: true } });
    finishJobs(m);
    expect((await act(m, "proof.refresh", USER_A_C, { action: "proof.refresh", client_id: A })).status).toBe(429);
  });

  it("refuses Read the site again with its reason while a link is being read this moment", async () => {
    const m = world();
    await act(m, "proof.add", STAFF_C, { action: "proof.add", client_id: A, url: "https://news.example.com/acme-study" });
    jobs(m, "tl_proof")[0].status = "running";
    const r = await act(m, "proof.refresh", STAFF_C, { action: "proof.refresh", client_id: A });
    expect(r.status).toBe(409);
    expect(String(r.body.error)).toMatch(/Try again in a few minutes/);
    expect(jobs(m, "tl_proof")[0].payload).not.toMatchObject({ site: true });
  });

  it("removes a proof row softly", async () => {
    const m = world({ proof: [{ id: PR_OMER, client_id: A, person_id: null, kind: "manual_url", status: "read", url: "https://acme.com/x", removed_at: null, created_at: ago(DAY) }] });
    expect((await act(m, "proof.remove", STAFF_C, { action: "proof.remove", proof_id: PR_OMER })).status).toBe(200);
    expect(m.rows("tl_proof")[0].removed_at).toBe(NOW.toISOString());
  });
});

describe("person.delete", () => {
  it("frees other people's pieces, removes the person's files and piece images, then the person", async () => {
    const m = world({
      proof: [{ id: PR_OMER, client_id: A, person_id: P_OMER, kind: "manual_url", status: "read", url: "https://acme.com/x", removed_at: null, created_at: ago(DAY) }],
      files: {
        "design-references": [`${A}/people/${P_OMER}/look/1.jpg`, `${A}/people/${P_OMER}/candidates/2.jpg`, `${A}/people/${P_DANA}/look/1.jpg`],
        [IMAGE_BUCKET]: [`${A}/tl/${PC_OMER}-1.png`, `${A}/tl/${PC_OMER}-upload-1.jpg`, `${A}/tl/${PC_DANA}-1.png`],
      },
    });
    m.rows("tl_person_posts").push({ id: OP_OMER, person_id: P_OMER, client_id: A, key: "urn:1" });
    Object.assign(pieceOf(m, PC_DANA), { proof_id: PR_OMER });
    m.rows("tl_pieces").push({ id: PC_DANA2, client_id: A, person_id: P_DANA, kind: "post", status: "idea", own_post_id: OP_OMER, proof_id: null });
    const r = await act(m, "person.delete", ADMIN_C, { action: "person.delete", person_id: P_OMER });
    expect(r.status).toBe(200);
    expect(personOf(m, P_OMER)).toBeUndefined();
    expect(pieceOf(m, PC_DANA).proof_id).toBeNull();
    expect(pieceOf(m, PC_DANA2).own_post_id).toBeNull();
    expect(m.files("design-references")).toEqual([`${A}/people/${P_DANA}/look/1.jpg`]);
    expect(m.files(IMAGE_BUCKET)).toEqual([`${A}/tl/${PC_DANA}-1.png`]);
  });
});

describe("switches and sweep", () => {
  it("turning the tab on queues the client's first proof read while spend is on", async () => {
    const m = world({ enabled: false });
    const r = await act(m, "client.switch", ADMIN_C, { action: "client.switch", client_id: A, on: true });
    expect(r.status).toBe(200);
    expect(m.rows("clients").find((c) => c.id === A)!.thought_leadership_enabled).toBe(true);
    expect(jobs(m, "tl_proof")[0].payload).toMatchObject({ site: true, requested_by: ADMIN, requested_by_staff: true });
  });

  it("turning the tab on with spend off queues nothing", async () => {
    const m = world({ enabled: false, clientSpend: false });
    expect((await act(m, "client.switch", ADMIN_C, { action: "client.switch", client_id: A, on: true })).status).toBe(200);
    expect(jobs(m)).toHaveLength(0);
  });

  it("the sweep answers its counts and spends nothing", async () => {
    const m = world();
    Object.assign(pieceOf(m, PC_OMER), { status: "drafting", claim_job_id: u(91), status_before_claim: "draft" });
    const r = await act(m, "client.sweep", USER_A_C, { action: "client.sweep", client_id: A });
    expect(r).toEqual({ status: 200, body: { pieces: 1, people: 0, images: 0, spend: true } });
    expect(pieceOf(m, PC_OMER).status).toBe("draft");
  });

  it("the sweep says whether paid work can run for the client, read with the service role", async () => {
    expect((await act(world({ spend: false }), "client.sweep", USER_A_C, { action: "client.sweep", client_id: A })).body).toMatchObject({ spend: false });
    expect((await act(world({ clientSpend: false }), "client.sweep", USER_A_C, { action: "client.sweep", client_id: A })).body).toMatchObject({ spend: false });
    expect((await act(world(), "client.sweep", USER_A_C, { action: "client.sweep", client_id: A })).body).toMatchObject({ spend: true });
  });
});

describe("estimate", () => {
  it("prices the first read, learning, proof, plan and a month per person, as an estimate, with no paid call", async () => {
    const m = world();
    const before = paidCalls.length;
    const r = await act(m, "estimate", STAFF_C, { action: "estimate", client_id: A });
    expect(r.status).toBe(200);
    expect(paidCalls.length).toBe(before);
    expect(jobs(m)).toHaveLength(0);
    const b = r.body as Row & { people: Row[]; total: Row; per_person: Row; proof_library: Row };
    expect(b.estimate).toBe(true);
    expect(b.people.map((p) => p.person_id).sort()).toEqual([P_DANA, P_OMER].sort());
    // 100 posts at 0.00175 plus one actor start at 0.00005.
    // the posts run (100 posts) and the profile run (USD 0.004 a profile, store page 3 Dec 2026)
    expect(b.per_person.first_read).toBeCloseTo(0.17905, 4);
    for (const k of ["learning", "first_plan", "first_month_drafts", "first_month_images", "setup", "monthly"]) expect(b.per_person[k]).toBeGreaterThan(0);
    expect(b.proof_library.usd).toBeGreaterThan(0);
    expect(b.total.setup).toBeCloseTo(2 * Number(b.per_person.setup) + Number(b.proof_library.usd), 6);
    expect(b.total.monthly).toBeCloseTo(2 * Number(b.per_person.monthly), 6);
    expect(JSON.stringify(b)).not.toMatch(/[—–]/);
  });
});

// Review 8 Dec 2026: "Read posts again" pressed while the look upgrade's read runs is taken up by that read.
describe("person.read while the system reads the person", () => {
  it.each(["look", "results"])("marks the person reading and answers queued, so the system's read (%s) becomes the full read", async (only) => {
    const m = world({ jobs: [{ id: u(90), kind: "tl_read", client_id: A, status: "running", dedupe_key: "x", payload: { person_id: P_OMER, only, scheduled: true } }] });
    expect(await act(m, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER })).toMatchObject({ status: 202, body: { queued: true } });
    expect(personOf(m, P_OMER)!.status).toBe("reading");
  });

  it("still answers not queued beside a read the team started", async () => {
    const m = world({ jobs: [{ id: u(90), kind: "tl_read", client_id: A, status: "running", dedupe_key: "x", payload: { person_id: P_OMER } }] });
    expect((await act(m, "person.read", STAFF_C, { action: "person.read", person_id: P_OMER })).body).toMatchObject({ queued: false });
  });
});
