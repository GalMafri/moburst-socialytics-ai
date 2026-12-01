// A strategy-only client (no active account in Sprout) in the client
// lifecycle (Lital, 1 Dec 2026): every step runs as for any client. Its
// trend hashtags are refreshed, its calendar is checked, and first_output
// plans its first two weeks through lifecycle_first_output, which starts no
// report for it (20261201100000_strategy_only_calendar_open.sql). The
// first_output key carries a mark while the client is strategy-only, so the
// step runs again the moment an account is connected and its first report
// starts then. The rule is the database's (client_strategy_only); the fake
// answers it as each test says.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { functionsDir } from "../../paths.ts";
import { deps, STEPS } from "../../../functions/_shared/lifecycle/steps";
import { fakeDb, writeClientRpc } from "../../support/lifecycleFakeDb";
import { decide, type StepRow } from "../../../functions/_shared/lifecycle/policy";

const original = { ...deps };
afterEach(() => { Object.assign(deps, original); vi.restoreAllMocks(); });

const T = "2026-11-17T10:00:00.000Z";
const BUILT = "2026-11-17T10:05:00.000Z";
const NOW = new Date("2026-11-18T12:00:00Z");
const row = (step: string, patch: Partial<StepRow> = {}): StepRow => ({
  client_id: "c1", step, inputs_key: "k", status: "done", attempts: 0, attempted_at: T, done_at: T, next_attempt_at: null, result: {}, error: null, ...patch,
});
const rowsOf = (...r: StepRow[]) => new Map(r.map((x) => [x.step, x]));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const client = (over: Record<string, any> = {}) => ({
  id: "c1", name: "Harbor Lane", website_url: "https://harborlane.example/", field_sources: {}, timezone: "UTC", geo: "US", language: "en",
  brief_text: "A brief", content_pillars: [], social_keywords: [], primary_platforms: ["Instagram"], voice_built_at: BUILT, exclude_from_reporting: false, ...over,
});
const rows = () => rowsOf(
  row("brief_pillars"), row("voice"), row("trend_profile"),
  row("accounts", { inputs_key: "name:harbor lane|site:harborlane.example|links:00000000|removed:00000000|own:1", result: { display_names: [], own_dropped_at: null } }),
);
/** A world where the client is, or is not, strategy-only; `only.value` can change, as when an account is connected. */
function world(only: { value: boolean }) {
  return fakeDb({
    clients: [], calendar_plans: [], reports: [], report_schedules: [{ id: "s1", client_id: "c1" }, { id: "s2", client_id: "c1" }], scheduled_jobs: [],
    trend_profiles: [{ client_id: "c1", written_at: "2026-11-10T08:00:00.000Z" }],
  }, { lifecycle_write_client: writeClientRpc, client_strategy_only: (args: { p_client: string }) => args.p_client === "c1" && only.value });
}
const FIRST_KEY = "week:2026-11-16|plans:00|voice:1|report:0|schedules:2";

describe("a strategy-only client in the lifecycle", () => {
  it("has its trend hashtags and its calendar check keyed exactly as for a client in Sprout", async () => {
    deps.now = () => NOW;
    for (const value of [true, false]) {
      const db = world({ value });
      expect(await STEPS.trend_hashtags.inputs(db, client(), rows())).toBe("2026-11:2026-11-10T08:00:00.000Z");
      expect(await STEPS.calendar_recheck.inputs(db, client(), rows())).toBe(`rules:1|voice:${BUILT}|own:`);
      expect(db.rpcCalls.map((r) => r.name)).not.toContain("client_strategy_only");
    }
  });

  it("is due for its first output by the same inputs as any client, with a mark while it has no account", async () => {
    deps.now = () => NOW;
    expect(await STEPS.first_output.inputs(world({ value: false }), client(), rows())).toBe(FIRST_KEY);
    const key = await STEPS.first_output.inputs(world({ value: true }), client(), rows());
    expect(key).toBe(`${FIRST_KEY}|strategy_only`);
    // Never run, or last run under the key it had before 1 Dec 2026 (no plan): due.
    expect(decide(null, key, STEPS.first_output.policy, NOW)).toMatchObject({ due: true, why: "new" });
    expect(decide(row("first_output", { inputs_key: "strategy_only|week:2026-11-16|voice:1" }), key, STEPS.first_output.policy, NOW)).toMatchObject({ due: true, why: "inputs_changed" });
    // It still waits for what it always waited for.
    expect(await STEPS.first_output.inputs(world({ value: true }), client({ exclude_from_reporting: true }), rows())).toBeNull();
    expect(await STEPS.first_output.inputs(world({ value: true }), client(), rowsOf(row("brief_pillars")))).toBeNull();
  });

  it("runs its first output again the moment it has an account, so its first report starts then", async () => {
    deps.now = () => NOW;
    const only = { value: true };
    const db = world(only);
    const before = await STEPS.first_output.inputs(db, client(), rows());
    only.value = false;
    const after = await STEPS.first_output.inputs(db, client(), rows());
    expect(after).toBe(FIRST_KEY);
    expect(decide(row("first_output", { inputs_key: before }), after, STEPS.first_output.policy, NOW)).toMatchObject({ due: true, why: "inputs_changed" });
  });

  it("asks lifecycle_first_output for its first two weeks, as any client, and never only for a voice profile", async () => {
    const calls: string[] = [];
    const db = fakeDb({ clients: [], calendar_plans: [], reports: [], report_schedules: [], scheduled_jobs: [] }, {
      client_strategy_only: () => true,
      voice_profile_request: (args: { p_client: string }) => { calls.push(`voice ${args.p_client}`); return true; },
      lifecycle_first_output: (args: { p_client: string }) => { calls.push(`first output ${args.p_client}`); return { week: "2026-11-16", weeks_requested: ["2026-11-16", "2026-11-23"], first_report: "strategy_only" }; },
    });
    const out = await STEPS.first_output.run(db, client(), { force: false, previous: null, rows: new Map<string, StepRow>() });
    expect(out).toEqual({ status: "done", result: { week: "2026-11-16", weeks_requested: ["2026-11-16", "2026-11-23"], first_report: "strategy_only" } });
    expect(calls).toEqual(["first output c1"]);
  });

  it("only first_output asks whether the client is strategy-only, and only for its key", () => {
    const source = readFileSync(join(functionsDir, "_shared", "lifecycle", "steps.ts"), "utf8");
    const asks = [...source.matchAll(/^ {2}([a-z_]+): \{$|isStrategyOnly\(db, client\.id\)/gm)];
    const asking: string[] = [];
    let step = "";
    for (const m of asks) {
      if (m[1]) step = m[1];
      else asking.push(step);
    }
    expect(asking).toEqual(["first_output"]);
    expect(source).not.toContain("voice_profile_request");
  });
});
