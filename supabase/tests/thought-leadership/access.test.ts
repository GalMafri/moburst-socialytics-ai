// @vitest-environment node
// The thought leadership doors (thought-leadership/index.ts for actions,
// thought-leadership-jobs/index.ts for jobs) and who
// may do what (access.ts): the client of an action comes from the row acted
// on, every other id in the body must belong to that client, the operational
// secret never stands in for a person, and the rule table of spec section 7
// (docs/superpowers/specs/2026-11-29-thought-leadership-design.md).
import { afterEach, describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { allowed, callerFor, standing, type Target, targetOf, TL_ACTIONS, type TlAction, type TlCaller } from "../../functions/thought-leadership/access.ts";
import { Reply } from "../../functions/thought-leadership/http.ts";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

// Sessions as Supabase would answer them: a token names a user; the rpc
// helpers answer for the token's user (can_write_client: staff; is_client_member:
// the user's companies).
const auth = vi.hoisted(() => ({
  users: {} as Record<string, string>,
  staff: new Set<string>(),
  companies: {} as Record<string, string[]>,
  getUserCalls: 0,
}));
vi.mock("../../functions/_shared/supabase.ts", () => ({
  createClient: (_url: string, _key: string, opts?: { global?: { headers?: Record<string, string> } }) => {
    const jwt = String(opts?.global?.headers?.Authorization ?? "").replace(/^Bearer /, "");
    return {
      auth: {
        getUser: async (token: string) => {
          auth.getUserCalls++;
          const id = auth.users[token];
          return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { message: "invalid token" } };
        },
      },
      rpc: async (fn: string, args: { _client_id: string }) => {
        const id = auth.users[jwt];
        if (fn === "can_write_client") return { data: auth.staff.has(id), error: null };
        if (fn === "is_client_member") return { data: (auth.companies[id] ?? []).includes(args._client_id), error: null };
        return { data: null, error: { message: `no rpc ${fn}` } };
      },
    };
  },
}));

const ENV: Record<string, string> = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", SOCIALYTICS_N8N_SECRET: "op-secret" };
vi.stubGlobal("Deno", { env: { get: (k: string) => ENV[k] }, serve: () => undefined });
const door = await import("../../functions/thought-leadership/index.ts");
const jobsDoor = await import("../../functions/thought-leadership-jobs/index.ts");

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1), B = u(2), C = u(3);
const ADMIN_ID = u(10), STAFF_ID = u(11), USER_A = u(12), DANA = u(13), USER_B = u(14);
const P_DANA = u(20), P_A = u(21), P_B = u(22), P_READING = u(23);
const PC_DANA = u(30), PC_A = u(31), PC_B = u(32);
const PR_A = u(40), PR_B = u(41);
const OP_A = u(50), OP_B = u(51);
const MISSING = u(99);

auth.users = { "tok-admin": ADMIN_ID, "tok-staff": STAFF_ID, "tok-a": USER_A, "tok-dana": DANA, "tok-b": USER_B };
auth.staff = new Set([ADMIN_ID, STAFF_ID]);
auth.companies = { [USER_A]: [A], [DANA]: [A], [USER_B]: [B] };

function oauthToken(): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({ alg: "HS256" })}.${b64({ sub: USER_A, client_id: "claude-connector" })}.sig`;
}

function world() {
  return memDb({
    clients: [
      { id: A, name: "Acme", thought_leadership_enabled: true, tl_spend_allowed: false, archived_at: null },
      { id: B, name: "Beta", thought_leadership_enabled: true, tl_spend_allowed: false, archived_at: null },
      { id: C, name: "Cold", thought_leadership_enabled: false, tl_spend_allowed: false, archived_at: null },
    ],
    tl_people: [
      { id: P_DANA, client_id: A, user_id: DANA, status: "ready", archived_at: null },
      { id: P_A, client_id: A, user_id: null, status: "ready", archived_at: null },
      { id: P_B, client_id: B, user_id: null, status: "ready", archived_at: null },
    ],
    tl_pieces: [
      { id: PC_DANA, client_id: A, person_id: P_DANA, status: "draft", image_source: null },
      { id: PC_A, client_id: A, person_id: P_A, status: "draft", image_source: null },
      { id: PC_B, client_id: B, person_id: P_B, status: "draft", image_source: null },
    ],
    tl_proof: [
      { id: PR_A, client_id: A, person_id: null, status: "read", removed_at: null },
      { id: PR_B, client_id: B, person_id: null, status: "read", removed_at: null },
    ],
    tl_person_posts: [{ id: OP_A, client_id: A, person_id: P_DANA }, { id: OP_B, client_id: B, person_id: P_B }],
    user_roles: [
      { user_id: ADMIN_ID, role: "admin" },
      { user_id: STAFF_ID, role: "moburst_user" },
      { user_id: USER_A, role: "client" },
      { user_id: DANA, role: "client" },
      { user_id: USER_B, role: "client" },
    ],
  }, {
    rpc: {
      user_can_access_client: (args) => auth.staff.has(String(args._user)) || (auth.companies[String(args._user)] ?? []).includes(String(args._client)),
    },
  });
}

const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://f/thought-leadership", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

afterEach(() => vi.restoreAllMocks());

// ── The actions ────────────────────────────────────────────────────────────

describe("the actions", () => {
  it("are exactly the ones the plan names", () => {
    expect([...TL_ACTIONS].sort()).toEqual([
      "person.add", "person.archive", "person.restore", "person.update", "person.link", "person.linkable_users", "person.read", "person.delete",
      "proof.add", "proof.remove", "proof.refresh", "plan.extend",
      "piece.draft", "piece.edit", "piece.new_copy", "piece.new_image", "piece.upload_image", "piece.send", "piece.approve", "piece.mark_posted", "piece.discard", "piece.redate",
      "client.switch", "spend.switch", "client.sweep", "estimate",
      "linkedin.status", "linkedin.connect", "linkedin.disconnect", "piece.post_linkedin",
      "company.find", "company.add",
    ].sort());
  });
});

// ── allowed: the rule table ────────────────────────────────────────────────

describe("allowed", () => {
  const ADMIN: TlCaller = { userId: ADMIN_ID, staff: true, admin: true };
  const STAFF: TlCaller = { userId: STAFF_ID, staff: true, admin: false };
  const MEMBER: TlCaller = { userId: USER_A, staff: false, admin: false };
  const LINKED: TlCaller = { userId: DANA, staff: false, admin: false };
  const target = (over: Partial<Target> = {}): Target => ({ clientId: A, personId: P_DANA, linkedUserId: DANA, switchOn: true, ...over });
  const may = (action: TlAction, caller: TlCaller, t: Target) => allowed(action, caller, { ...t, ...standing(caller) });

  const WORK: TlAction[] = [
    "person.add", "person.archive", "person.restore", "person.update", "person.read", "proof.add", "proof.remove", "proof.refresh", "plan.extend",
    "piece.draft", "piece.edit", "piece.new_copy", "piece.new_image", "piece.upload_image", "piece.send", "piece.discard",
  ];
  // [admin, staff, member (switch on), member (switch off), linked person (on), linked person (off)], on a person linked to Dana.
  const TABLE: Array<[TlAction[], boolean[]]> = [
    [WORK, [true, true, true, false, true, false]],
    // A piece is given a new date by the team (QA 6 Dec 2026, TLS-02).
    [["person.link", "person.linkable_users", "estimate", "piece.redate"], [true, true, false, false, false, false]],
    // Finding or adding a company for thought leadership (actions/companies.ts): staff only.
    [["company.find", "company.add"], [true, true, false, false, false, false]],
    [["person.delete", "client.switch", "spend.switch"], [true, false, false, false, false, false]],
    [["client.sweep"], [true, true, true, true, true, true]],
    // A linked client user acts only while the switch is on, like any client user.
    [["piece.approve"], [false, false, false, false, true, false]],
    // Staff record a linked person's post too (QA 6 Dec 2026, TLS-05); the person does their own while the switch is on.
    [["piece.mark_posted"], [true, true, false, false, true, false]],
    // Whether a person's LinkedIn is connected reads like the rest of their page.
    [["linkedin.status"], [true, true, true, false, true, false]],
    // Their LinkedIn is connected, disconnected and posted to by staff or by the person themselves, never another client user.
    [["linkedin.connect", "linkedin.disconnect", "piece.post_linkedin"], [true, true, false, false, true, false]],
  ];

  it("covers every action", () => {
    expect(TABLE.flatMap(([actions]) => actions).sort()).toEqual([...TL_ACTIONS].sort());
  });

  for (const [actions, expected] of TABLE) {
    it.each(actions)("%s follows the table", (action) => {
      const on = target();
      const off = target({ switchOn: false });
      expect([may(action, ADMIN, on), may(action, STAFF, on), may(action, MEMBER, on), may(action, MEMBER, off), may(action, LINKED, on), may(action, LINKED, off)]).toEqual(expected);
    });
  }

  it("lets staff mark posted for a person with or without an account, and never a client member who is not that person", () => {
    const linkedTo = target();
    expect(may("piece.mark_posted", STAFF, linkedTo)).toBe(true);
    expect(may("piece.mark_posted", MEMBER, linkedTo)).toBe(false);
    const unlinked = target({ personId: P_A, linkedUserId: null });
    expect(may("piece.mark_posted", STAFF, unlinked)).toBe(true);
    expect(may("piece.mark_posted", ADMIN, unlinked)).toBe(true);
    expect(may("piece.mark_posted", MEMBER, unlinked)).toBe(false);
  });

  it("lets a person linked to a staff account approve and mark posted while the switch is off", () => {
    const toStaff = target({ linkedUserId: STAFF_ID, switchOn: false });
    expect(may("piece.approve", STAFF, toStaff)).toBe(true);
    expect(may("piece.mark_posted", STAFF, toStaff)).toBe(true);
    expect(may("piece.approve", ADMIN, toStaff)).toBe(false);
  });

  it("lets nobody approve for an unlinked person", () => {
    const unlinked = target({ personId: P_A, linkedUserId: null });
    for (const c of [ADMIN, STAFF, MEMBER, LINKED]) expect(may("piece.approve", c, unlinked)).toBe(false);
  });

  it("refuses a client member linking a person, even to themselves", () => {
    expect(may("person.link", MEMBER, target())).toBe(false);
    expect(may("person.link", LINKED, target())).toBe(false);
  });

  it("reads a staff member as able to write and not as a client member", () => {
    expect(standing(STAFF)).toEqual({ member: false, canWrite: true });
    expect(standing(MEMBER)).toEqual({ member: true, canWrite: false });
  });
});

// ── targetOf: the client comes from the row ───────────────────────────────

describe("targetOf", () => {
  it("takes the client from the piece row, with its person and the person's link", async () => {
    const { db } = world();
    expect(await targetOf(db, "piece.edit", { piece_id: PC_DANA })).toEqual({ clientId: A, personId: P_DANA, pieceId: PC_DANA, linkedUserId: DANA, switchOn: true });
  });

  it("takes the client from the person row", async () => {
    const { db } = world();
    expect(await targetOf(db, "person.archive", { person_id: P_A })).toEqual({ clientId: A, personId: P_A, linkedUserId: null, switchOn: true });
  });

  it("takes the client from the proof row", async () => {
    const { db } = world();
    expect(await targetOf(db, "proof.remove", { proof_id: PR_A })).toMatchObject({ clientId: A, linkedUserId: null });
  });

  it("answers 404 for a body naming company A's client_id with company B's piece_id", async () => {
    const { db } = world();
    await expect(targetOf(db, "piece.edit", { client_id: A, piece_id: PC_B })).rejects.toMatchObject({ status: 404 });
  });

  it("answers 404 when another id in the body belongs to another company", async () => {
    const { db } = world();
    await expect(targetOf(db, "proof.add", { client_id: A, person_id: P_B })).rejects.toMatchObject({ status: 404 });
    await expect(targetOf(db, "proof.remove", { proof_id: PR_A, person_id: P_B })).rejects.toMatchObject({ status: 404 });
    await expect(targetOf(db, "piece.edit", { piece_id: PC_A, own_post_id: OP_B })).rejects.toMatchObject({ status: 404 });
    await expect(targetOf(db, "piece.edit", { piece_id: PC_A, proof_id: PR_B })).rejects.toMatchObject({ status: 404 });
    await expect(targetOf(db, "person.link", { person_id: P_A, user_id: USER_B })).rejects.toMatchObject({ status: 404 });
  });

  it("accepts other ids of the same company, and a link being removed", async () => {
    const { db } = world();
    await expect(targetOf(db, "piece.edit", { piece_id: PC_A, own_post_id: OP_A, proof_id: PR_A })).resolves.toMatchObject({ clientId: A });
    await expect(targetOf(db, "person.link", { person_id: P_A, user_id: USER_A })).resolves.toMatchObject({ clientId: A });
    await expect(targetOf(db, "person.link", { person_id: P_A, user_id: STAFF_ID })).resolves.toMatchObject({ clientId: A });
    await expect(targetOf(db, "person.link", { person_id: P_A, user_id: null })).resolves.toMatchObject({ clientId: A });
  });

  it("answers 404 for a missing row or an id that is not one", async () => {
    const { db } = world();
    await expect(targetOf(db, "piece.edit", { piece_id: MISSING })).rejects.toMatchObject({ status: 404 });
    await expect(targetOf(db, "person.read", { person_id: "p1; drop table" })).rejects.toMatchObject({ status: 404 });
    await expect(targetOf(db, "person.add", { client_id: MISSING })).rejects.toMatchObject({ status: 404 });
  });

  const BODY_CLIENT = ["person.add", "proof.add", "client.switch", "estimate", "spend.switch", "proof.refresh", "client.sweep"];

  it("takes the client from the body only for adding a person, adding proof, the client switch, the estimate, the client's spend switch, the proof refresh and the sweep", async () => {
    const { db } = world();
    for (const action of BODY_CLIENT as TlAction[]) {
      expect(await targetOf(db, action, { client_id: A }), action).toEqual({ clientId: A, linkedUserId: null, switchOn: true });
    }
    expect(await targetOf(db, "person.add", { client_id: C })).toMatchObject({ clientId: C, switchOn: false });
  });

  it("never takes the client from the body for anything else", async () => {
    const { db } = world();
    for (const action of TL_ACTIONS.filter((a) => !BODY_CLIENT.includes(a) && !a.startsWith("company."))) {
      await expect(targetOf(db, action, { client_id: A }), action).rejects.toMatchObject({ status: 400 });
    }
  });

  it("starts from no client for finding or adding a company, whatever the body names", async () => {
    const { db } = world();
    for (const action of ["company.find", "company.add"] as TlAction[]) {
      expect(await targetOf(db, action, { client_id: A, name: "Acme" }), action).toEqual({ clientId: null, linkedUserId: null, switchOn: false });
    }
  });

  it("asks which client when a body-client action names none", async () => {
    const { db } = world();
    await expect(targetOf(db, "person.add", {})).rejects.toMatchObject({ status: 400 });
  });

  it("reads the global spend switch as having no client", async () => {
    const { db } = world();
    expect(await targetOf(db, "spend.switch", { on: true })).toEqual({ clientId: null, linkedUserId: null, switchOn: false });
  });

  it("asks which client for the sweep and the proof refresh, and checks any row they name against it", async () => {
    const { db } = world();
    await expect(targetOf(db, "client.sweep", { person_id: P_DANA })).rejects.toMatchObject({ status: 400 });
    await expect(targetOf(db, "proof.refresh", { proof_id: PR_A })).rejects.toMatchObject({ status: 400 });
    await expect(targetOf(db, "client.sweep", { client_id: A, person_id: P_B })).rejects.toMatchObject({ status: 404 });
    expect(await targetOf(db, "proof.refresh", { client_id: B })).toEqual({ clientId: B, linkedUserId: null, switchOn: true });
  });
});

// ── callerFor: a person, never the secret ─────────────────────────────────

describe("callerFor", () => {
  it("refuses the operational secret on a user action with 403, without reading a session", async () => {
    const { db } = world();
    const before = auth.getUserCalls;
    await expect(callerFor(req({}, { "x-socialytics-secret": "op-secret", ...bearer("tok-admin") }), A, db)).rejects.toMatchObject({ status: 403 });
    await expect(callerFor(req({}, { "x-cron-secret": "op-secret" }), A, db)).rejects.toMatchObject({ status: 403 });
    await expect(callerFor(req({}, { "x-socialytics-secret": "op-secret" }), null, db)).rejects.toMatchObject({ status: 403 });
    expect(auth.getUserCalls).toBe(before);
  });

  it("asks for a sign-in without a session", async () => {
    const { db } = world();
    await expect(callerFor(req({}), A, db)).rejects.toMatchObject({ status: 401 });
    await expect(callerFor(req({}, bearer("tok-nobody")), A, db)).rejects.toMatchObject({ status: 401 });
  });

  it("refuses an OAuth token (the Claude connector only reads), as requireMember does", async () => {
    const { db } = world();
    await expect(callerFor(req({}, bearer(oauthToken())), A, db)).rejects.toMatchObject({ status: 403, message: "Connected apps can read Socialytics but cannot change it." });
    await expect(callerFor(req({}, bearer(oauthToken())), null, db)).rejects.toMatchObject({ status: 403 });
  });

  it("refuses another company's member", async () => {
    const { db } = world();
    await expect(callerFor(req({}, bearer("tok-b")), A, db)).rejects.toMatchObject({ status: 403 });
  });

  it("reads the caller's roles", async () => {
    const { db } = world();
    expect(await callerFor(req({}, bearer("tok-a")), A, db)).toEqual({ userId: USER_A, staff: false, admin: false });
    expect(await callerFor(req({}, bearer("tok-dana")), A, db)).toEqual({ userId: DANA, staff: false, admin: false });
    expect(await callerFor(req({}, bearer("tok-staff")), B, db)).toEqual({ userId: STAFF_ID, staff: true, admin: false });
    expect(await callerFor(req({}, bearer("tok-admin")), C, db)).toEqual({ userId: ADMIN_ID, staff: true, admin: true });
  });

  it("verifies the session for the global spend switch, which has no client", async () => {
    const { db } = world();
    expect(await callerFor(req({}, bearer("tok-admin")), null, db)).toEqual({ userId: ADMIN_ID, staff: true, admin: true });
    expect(await callerFor(req({}, bearer("tok-a")), null, db)).toEqual({ userId: USER_A, staff: false, admin: false });
    await expect(callerFor(req({}, bearer("tok-nobody")), null, db)).rejects.toMatchObject({ status: 401 });
  });
});

// ── The door ───────────────────────────────────────────────────────────────

describe("the door", () => {
  const NOW = new Date("2026-11-30T09:00:00.000Z");
  function deps(over: Partial<Parameters<typeof door.handle>[1]> = {}) {
    const w = world();
    return { w, d: { db: () => w.db, now: () => NOW, actions: {}, ...over } };
  }
  function jobDeps(over: Partial<Parameters<typeof jobsDoor.handle>[1]> = {}) {
    const w = world();
    return { w, d: { db: () => w.db, secret: "op-secret", now: () => NOW, jobs: {}, ...over } };
  }
  const read = async (res: Response) => ({ status: res.status, cors: res.headers.get("Access-Control-Allow-Origin"), body: await res.json().catch(() => null) });
  const job = (over: Partial<ScheduledJob> = {}): ScheduledJob => ({
    id: u(70), kind: "tl_read", client_id: A, schedule_id: null, occurrence: null, priority: 40, stagger_seconds: 0, status: "running", phase: null, report_id: null,
    attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null, payload: { person_id: P_A },
    created_at: NOW.toISOString(), started_at: NOW.toISOString(), finished_at: null, ...over,
  });

  it("answers the browser's preflight with CORS", async () => {
    const { d } = deps();
    const res = await door.handle(new Request("https://f/thought-leadership", { method: "OPTIONS" }), d);
    expect(res.ok).toBe(true);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("authorization");
  });

  it("starts with empty tables that later tasks fill", () => {
    expect(door.ACTIONS).toBeTypeOf("object");
    expect(jobsDoor.JOBS).toBeTypeOf("object");
  });

  it("runs no job at the actions door", async () => {
    const tl_read = vi.fn();
    const { d } = deps();
    const res = await door.handle(req({ mode: "job", job: job() }, { "x-socialytics-secret": "op-secret" }), { ...d, jobs: { tl_read } } as typeof d);
    expect(res.status).toBe(400);
    expect(tl_read).not.toHaveBeenCalled();
  });

  describe("job mode", () => {
    it("requires the operational secret", async () => {
      const { d } = jobDeps();
      expect(await read(await jobsDoor.handle(req({ mode: "job", job: job() }), d))).toMatchObject({ status: 401, cors: "*" });
      expect((await jobsDoor.handle(req({ mode: "job", job: job() }, { "x-socialytics-secret": "wrong" }), d)).status).toBe(401);
      expect((await jobsDoor.handle(req({ mode: "job", job: job() }, bearer("tok-admin")), d)).status).toBe(401);
    });

    it("refuses every caller when the secret is not configured", async () => {
      const { d } = jobDeps({ secret: undefined });
      expect((await jobsDoor.handle(req({ mode: "job", job: job() }, { "x-socialytics-secret": "op-secret" }), d)).status).toBe(500);
    });

    it("answers a failed outcome for a kind with no handler, so the worker records it", async () => {
      const { d } = jobDeps();
      expect(await read(await jobsDoor.handle(req({ mode: "job", job: job() }, { "x-socialytics-secret": "op-secret" }), d))).toEqual({ status: 200, cors: "*", body: { status: "failed", reason: "no handler for tl_read" } });
    });

    it("refuses a job that is not a thought leadership one", async () => {
      const { d } = jobDeps();
      expect((await jobsDoor.handle(req({ mode: "job", job: job({ kind: "social_read" }) }, { "x-cron-secret": "op-secret" }), d)).status).toBe(400);
      expect((await jobsDoor.handle(req({ mode: "job", job: { kind: "tl_read" } }, { "x-cron-secret": "op-secret" }), d)).status).toBe(400);
    });

    it("sweeps the job's client, then runs the handler and answers its outcome", async () => {
      const tl_read = vi.fn(async (db: ReturnType<typeof memDb>["db"], j: ScheduledJob) => {
        const stuck = await db.from("tl_people").select("status").eq("id", P_READING).maybeSingle();
        return { status: "done" as const, result: { stuck: (stuck.data as { status: string }).status, job: j.id } };
      });
      const { w, d } = jobDeps({ jobs: { tl_read } });
      w.rows("tl_people").push({ id: P_READING, client_id: A, user_id: null, status: "reading", archived_at: null });
      const res = await read(await jobsDoor.handle(req({ mode: "job", job: job() }, { "x-socialytics-secret": "op-secret" }), d));
      expect(res).toEqual({ status: 200, cors: "*", body: { status: "done", result: { stuck: "read_failed", job: u(70) } } });
    });
  });

  describe("actions", () => {
    it("refuses the operational secret on every user action with 403", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const { d } = deps({ actions: Object.fromEntries(TL_ACTIONS.map((a) => [a, handler])) });
      for (const action of TL_ACTIONS) {
        const res = await read(await door.handle(req({ action, client_id: A, person_id: P_A, piece_id: PC_A }, { "x-socialytics-secret": "op-secret", ...bearer("tok-admin") }), d));
        expect(res.status, action).toBe(403);
        expect(res.cors).toBe("*");
      }
      expect(handler).not.toHaveBeenCalled();
    });

    it("asks for a sign-in without a session", async () => {
      const { d } = deps();
      expect((await door.handle(req({ action: "piece.edit", piece_id: PC_A }), d)).status).toBe(401);
    });

    it("answers a bad or missing session 401 before reading any row, so a stranger never learns which ids exist", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const w = world();
      const db = vi.fn(() => w.db);
      const d = { db, secret: "op-secret", now: () => NOW, actions: { "piece.edit": handler }, jobs: {} };
      for (const piece_id of [PC_A, MISSING]) {
        expect((await door.handle(req({ action: "piece.edit", piece_id }, bearer("tok-nobody")), d)).status).toBe(401);
        expect((await door.handle(req({ action: "piece.edit", piece_id }), d)).status).toBe(401);
      }
      expect(db).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    });

    it("refuses everyone but an admin on a demo client, as the demo rows' row access does", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const { w, d } = deps({ actions: { "piece.edit": handler, "client.sweep": handler } });
      (w.rows("clients").find((c) => c.id === A) as Record<string, unknown>).demo_job_id = u(77);
      expect((await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-staff")), d)).status).toBe(403);
      expect((await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-a")), d)).status).toBe(403);
      expect((await door.handle(req({ action: "client.sweep", client_id: A }, bearer("tok-a")), d)).status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
      expect((await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-admin")), d)).status).toBe(200);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("answers 400 for an unknown action", async () => {
      const { d } = deps();
      expect(await read(await door.handle(req({ action: "piece.explode", piece_id: PC_A }, bearer("tok-admin")), d))).toMatchObject({ status: 400, cors: "*" });
      expect((await door.handle(req({ nothing: true }, bearer("tok-admin")), d)).status).toBe(400);
    });

    it("answers 404 for company A's client_id with company B's piece_id, and runs nothing", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const { d } = deps({ actions: { "piece.edit": handler } });
      expect((await door.handle(req({ action: "piece.edit", client_id: A, piece_id: PC_B }, bearer("tok-a")), d)).status).toBe(404);
      expect(handler).not.toHaveBeenCalled();
    });

    it("refuses another company's member, and a client member on a switched-off client", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const { w, d } = deps({ actions: { "piece.edit": handler } });
      expect((await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-b")), d)).status).toBe(403);
      (w.rows("clients").find((c) => c.id === A) as Record<string, unknown>).thought_leadership_enabled = false;
      expect((await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-a")), d)).status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    });

    it.each(["client.sweep", "proof.refresh"] as TlAction[])("refuses %s for another company's client_id (requireMember 403), and runs it for the member's own", async (action) => {
      const handler = vi.fn(async () => ({ ok: true }));
      const sweep = vi.fn(async () => ({ pieces: 0, people: 0, images: 0 }));
      const { d } = deps({ actions: { [action]: handler }, sweep });
      expect(await read(await door.handle(req({ action, client_id: B }, bearer("tok-a")), d))).toMatchObject({ status: 403, body: { error: "You do not have access to this client." } });
      expect(handler).not.toHaveBeenCalled();
      expect(sweep).not.toHaveBeenCalled();
      expect(await read(await door.handle(req({ action, client_id: A }, bearer("tok-a")), d))).toEqual({ status: 200, cors: "*", body: { ok: true } });
      expect(handler.mock.calls[0][2]).toEqual({ clientId: A, linkedUserId: null, switchOn: true });
      expect(sweep).toHaveBeenCalledWith(expect.anything(), A, NOW);
    });

    it("refuses a client member linking a person", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const { d } = deps({ actions: { "person.link": handler } });
      expect((await door.handle(req({ action: "person.link", person_id: P_A, user_id: USER_A }, bearer("tok-a")), d)).status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    });

    it("sweeps the client first, then hands the handler the caller and the target, keeping its status", async () => {
      const seen: unknown[] = [];
      const handler = vi.fn(async (db: ReturnType<typeof memDb>["db"], caller: TlCaller, target: Target, body: Record<string, unknown>) => {
        const stuck = await db.from("tl_people").select("status").eq("id", P_READING).maybeSingle();
        seen.push((stuck.data as { status: string }).status);
        return new Reply({ queued: true, body }, 202);
      });
      const { w, d } = deps({ actions: { "piece.draft": handler } });
      w.rows("tl_people").push({ id: P_READING, client_id: A, user_id: null, status: "reading", archived_at: null });
      const res = await read(await door.handle(req({ action: "piece.draft", piece_id: PC_DANA }, bearer("tok-dana")), d));
      expect(res).toEqual({ status: 202, cors: "*", body: { queued: true, body: { action: "piece.draft", piece_id: PC_DANA } } });
      expect(seen).toEqual(["read_failed"]);
      expect(handler.mock.calls[0][1]).toEqual({ userId: DANA, staff: false, admin: false });
      expect(handler.mock.calls[0][2]).toEqual({ clientId: A, personId: P_DANA, pieceId: PC_DANA, linkedUserId: DANA, switchOn: true });
    });

    it("runs the action when the sweep fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const handler = vi.fn(async () => ({ ok: true }));
      const { d } = deps({ actions: { "piece.edit": handler }, sweep: async () => { throw new Error("sweep down"); } });
      expect(await read(await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-staff")), d))).toEqual({ status: 200, cors: "*", body: { ok: true } });
    });

    it("lets an admin flip the global spend switch, and nobody else", async () => {
      const handler = vi.fn(async () => ({ ok: true }));
      const sweep = vi.fn(async () => ({ pieces: 0, people: 0, images: 0 }));
      const { d } = deps({ actions: { "spend.switch": handler }, sweep });
      expect((await door.handle(req({ action: "spend.switch", on: true }, bearer("tok-staff")), d)).status).toBe(403);
      expect((await door.handle(req({ action: "spend.switch", on: true }, bearer("tok-a")), d)).status).toBe(403);
      expect((await door.handle(req({ action: "spend.switch", on: true }, bearer("tok-admin")), d)).status).toBe(200);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(sweep).not.toHaveBeenCalled();
    });

    it("answers 400 with a plain message for an action not built yet, and says 501 only in the log", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { d } = deps();
      const res = await read(await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-staff")), d));
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/^[A-Z][^—–]*\.$/);
      expect(log.mock.calls.flat().join(" ")).toContain("501");
    });

    it("never echoes a stack or an internal message", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const handler = vi.fn(async () => { throw new Error("relation tl_secret does not exist\n    at handler (index.ts:1:1)"); });
      const { d } = deps({ actions: { "piece.edit": handler } });
      const res = await read(await door.handle(req({ action: "piece.edit", piece_id: PC_A }, bearer("tok-staff")), d));
      expect(res.status).toBe(500);
      expect(res.cors).toBe("*");
      expect(JSON.stringify(res.body)).not.toMatch(/tl_secret|index\.ts|\bat\b/);
    });
  });
});
