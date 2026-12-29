// @vitest-environment node
// The deck-jobs function's door: only the worker, with the operational secret, and only for a deck job. And the
// scheduler's side: both kinds are handed to it, under a name, with a config entry that lets the function check itself.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handle, SOURCES, type DoorDeps } from "../../functions/deck-jobs/index";
import { fakeDb } from "../support/lifecycleFakeDb";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => ({}) }));

const root = join(__dirname, "..", "..", "..");
const deps = (over: Partial<DoorDeps> = {}): DoorDeps => ({
  db: () => fakeDb({ content_strategy_exports: [], report_slides: [] }), secret: "op-secret",
  deck: async () => ({ now: () => new Date("2026-12-29T10:00:00Z") }) as never, ...over,
});
const ask = (body: unknown, headers: Record<string, string> = { "x-socialytics-secret": "op-secret" }, method = "POST") =>
  new Request("https://x.example/deck-jobs", { method, headers, ...(method === "POST" ? { body: JSON.stringify(body) } : {}) });
const deckJob = (kind = "report_slides") => ({ mode: "job", job: { id: "j1", kind, client_id: "c1", payload: { export_id: "s1" }, attempts: 1, max_attempts: 3 } });

describe("the door", () => {
  it("answers no one without the operational secret", async () => {
    for (const headers of [{}, { "x-socialytics-secret": "wrong" }, { Authorization: "Bearer op-secret" }] as Record<string, string>[]) {
      expect((await handle(ask(deckJob(), headers), deps())).status).toBe(401);
    }
    expect((await handle(ask(deckJob()), deps({ secret: undefined }))).status).toBe(500);
    expect((await handle(ask(null, {}, "GET"), deps())).status).toBe(405);
  });

  it("takes only a deck job that names its deck", async () => {
    expect((await handle(ask({ mode: "job", job: { kind: "tl_read", payload: { export_id: "x" } } }), deps())).status).toBe(400);
    expect((await handle(ask({ mode: "job", job: { kind: "report_slides", payload: {} } }), deps())).status).toBe(400);
    expect((await handle(ask({ mode: "other" }), deps())).status).toBe(400);
  });

  it("answers the job's outcome, and an error the worker tries again after", async () => {
    const res = await handle(ask(deckJob()), deps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "skipped", reason: "No deck to make." });
    expect((await handle(ask(deckJob()), deps({ deck: async () => { throw new Error("The renderer did not load."); } }))).status).toBe(500);
  });
});

describe("the scheduler's side", () => {
  const worker = readFileSync(join(root, "supabase/functions/run-scheduled-jobs/index.ts"), "utf8");
  const types = readFileSync(join(root, "supabase/functions/_shared/scheduled-jobs/types.ts"), "utf8");
  const config = readFileSync(join(root, "supabase/config.toml"), "utf8");
  it.each(Object.keys(SOURCES))("%s is a job kind with a label, handed to deck-jobs", (kind) => {
    expect(types).toContain(`"${kind}"`);
    expect(worker).toMatch(new RegExp(`\\n  ${kind}: "`));
    expect(worker).toContain(`case "${kind}": return runElsewhere("deck-jobs", job);`);
  });
  it("deck-jobs checks its caller itself", () => {
    expect(config).toMatch(/\[functions\.deck-jobs\]\s+verify_jwt = false/);
  });
  it("Gamma makes no deck any more: no function but the shared cost core names its address or asks it for one", () => {
    expect(worker).not.toMatch(/gamma/i);
  });
});
