// @vitest-environment node
// The satellite function's door: the worker's job call (the exact request run-scheduled-jobs runElsewhere sends,
// through callFunction) and the admin spend card.
import { describe, expect, it, vi } from "vitest";

// The function loads the card maker, which loads the renderer; these tests never draw a card.
vi.mock("https://esm.sh/opentype.js@1.3.4", () => ({ default: {}, parse: () => ({}) }));
vi.mock("https://esm.sh/@resvg/resvg-wasm@2.6.2", () => ({ initWasm: async () => {}, Resvg: class {} }));
import { callFunction } from "../../functions/_shared/invoke.ts";
import { AuthzError } from "../../functions/_shared/auth/authz.ts";
import { fakeDb, op, type FakeCall } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import type { DoorDeps } from "../../functions/satellite/index.ts";

// The live sign-in and database clients are never reached here: admin checks and the database come in through the deps.
vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("not in tests"); } }));
vi.mock("../../functions/_shared/auth/requireStaff.ts", async () => ({ AuthzError: (await import("../../functions/_shared/auth/authz.ts")).AuthzError, requireStaff: () => { throw new Error("not in tests"); } }));
vi.stubGlobal("Deno", { env: { get: () => undefined }, serve: () => undefined });
const { handle, JOBS } = await import("../../functions/satellite/index.ts");

const SECRET = "op-secret";
const job = (kind: string) => ({ id: "job-1", kind, client_id: "00000000-0000-4000-8000-0000000000aa" }) as unknown as ScheduledJob;
const settings = (call: FakeCall) => (call.table === "satellite_sites" ? { count: 2 } : call.table === "app_settings" && op(call, "select") ? { data: null } : { data: null });

function deps(over: Partial<DoorDeps> = {}) {
  const fake = fakeDb(settings);
  const ran: string[] = [];
  const d: DoorDeps = {
    db: () => fake.db,
    secret: SECRET,
    now: () => new Date("2026-12-09T10:00:00Z"),
    jobs: { satellite_setup: async (_db, j) => { ran.push(j.kind); return { status: "done", result: { ok: true } }; }, satellite_pack: JOBS.satellite_pack },
    requireAdmin: async () => undefined,
    ...over,
  };
  return { d, ran, calls: fake.calls };
}

/** The worker's call, as runElsewhere makes it, answered by this door. */
const fromWorker = (d: DoorDeps, body: unknown, secret: string | null = SECRET) =>
  callFunction("satellite", body, { url: "https://p.test", serviceKey: "svc", secret, actAs: null, fetchImpl: (u, init) => handle(new Request(u, init), d) });

const post = (d: DoorDeps, body: unknown) => handle(new Request("https://p.test/functions/v1/satellite", { method: "POST", body: JSON.stringify(body) }), d);

describe("the satellite function", () => {
  it("runs a job the worker hands over with the operational secret and answers its outcome", async () => {
    const { d, ran } = deps();
    const res = await fromWorker(d, { mode: "job", job: job("satellite_setup") });
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ status: "done", result: { ok: true } });
    expect(ran).toEqual(["satellite_setup"]);
    // The same call named as an action.
    expect((await fromWorker(d, { action: "run_job", job: job("satellite_setup") })).data).toEqual({ status: "done", result: { ok: true } });
  });

  it("hands a pack job to the pack runner, which reads the spend switch first", async () => {
    const { d, calls } = deps();
    // No site row here: the runner reads the switch, then the site, and ends skipped.
    expect((await fromWorker(d, { mode: "job", job: job("satellite_pack") })).data).toEqual({ status: "skipped", reason: "This client is not a linked Satellite site." });
    expect(calls.map((c) => c.table)).toEqual(["app_settings", "satellite_sites"]);
  });

  it("refuses a job without the secret, and a kind that is not a Satellite job", async () => {
    const { d, ran } = deps();
    expect((await fromWorker(d, { mode: "job", job: job("satellite_setup") }, "wrong")).status).toBe(401);
    expect((await fromWorker(d, { mode: "job", job: job("satellite_setup") }, null)).status).toBe(401);
    expect((await fromWorker(d, { mode: "job", job: job("tl_read") })).status).toBe(400);
    expect((await fromWorker(d, { mode: "job", job: job("constructor") })).status).toBe(400);
    expect(ran).toEqual([]);
  });

  it("answers the spend card to an admin and refuses anyone else", async () => {
    const { d } = deps();
    expect(await (await post(d, { action: "spend.get" })).json()).toEqual({ on: false, caps: { sites: 10, posts_per_week: 5, platforms: 4 }, linked_sites: 2 });
    const refused = deps({ requireAdmin: async () => { throw new AuthzError(403, "Satellite spend is an admin setting."); } });
    const res = await post(refused.d, { action: "spend.set", on: true });
    expect(res.status).toBe(403);
    expect(refused.calls.filter((c) => op(c, "upsert"))).toEqual([]);
  });

  it("checks what spend.set is given before writing", async () => {
    const { d, calls } = deps();
    const bad = await post(d, { action: "spend.set", caps: { posts_per_week: 15 } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Posts per week must be a whole number from 1 to 14." });
    expect((await post(d, { action: "spend.set", on: "yes" })).status).toBe(400);
    expect(calls.filter((c) => op(c, "upsert"))).toEqual([]);
    const ok = await post(d, { action: "spend.set", on: true, caps: { sites: 20 } });
    expect(ok.status).toBe(200);
    expect(calls.filter((c) => op(c, "upsert")).map((c) => (op(c, "upsert")![0] as { key: string }).key)).toEqual(["satellite_spend_approved", "satellite_caps"]);
  });
});
