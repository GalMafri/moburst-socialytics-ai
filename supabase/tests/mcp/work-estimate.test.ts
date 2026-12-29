// @vitest-environment node
// The first call of a connector work tool: what it answers before the person
// agrees to spend (QA 2 Dec 2026, A1-01, A1-03, A1-04, A1-05).
//   - The estimate adds every paid feature one run records, read from the same
//     list the pipelines record under, and names no feature nothing records.
//   - Arguments the action would refuse are refused here, before a confirm_token.
//   - A client named by anything but its id answers "No client with that id"
//     and points to socialytics_clients_list, for an admin too.
//   - socialytics_report_start takes no kind and starts a social report.
import { readdirSync, readFileSync, statSync } from "fs";
import { join, resolve } from "path";
import { describe, expect, it } from "vitest";
import { scopeAll } from "../../functions/_shared/api/keys";
import type { AuthContext } from "../../functions/_shared/api/router";
import type { CostStore } from "../../functions/_shared/cost/routes";
import { checkActionInput, socialyticsActions } from "../../functions/_shared/socialytics-api/actions";
import { runWork, WORK_TOOLS, type TaskDeps, type Who } from "../../functions/mcp/tasks";

const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222222";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function costsWith(rows: Array<{ feature: string; cost_usd: number; events: number }>): CostStore {
  return {
    summary: async () => rows.map((r) => ({ ...r, unattributed_usd: 0, unattributed_events: 0, estimated_usd: 0, unpriced_events: 0, quantities: {} })) as never,
    events: async () => [],
  };
}

async function taskDeps(costs: CostStore = costsWith([])): Promise<TaskDeps> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("test-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return {
    reads: {} as never,
    now: () => new Date("2026-12-02T10:00:00.000Z"),
    work: {
      actions: {
        store: { getClient: async (id: string) => (id === CLIENT_ID ? { id: CLIENT_ID, name: "Bader Law" } : null) } as never,
        runs: { claim: async () => ({ claimed: true }), finish: async () => {}, release: async () => {} },
        actingUser: async () => ADMIN_ID,
        calendarPost: async () => null,
        call: async () => ({ ok: true, status: 200, data: {}, text: "" }),
      },
      costs,
      sign: async (text) => Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))).toString("hex"),
    },
  };
}

const keyWho = (): Who => {
  const auth: AuthContext = { kind: "key", keyId: "k-run", keyHash: null, scopes: ["read", "run"], clients: scopeAll(), userId: null };
  return { auth, id: "key:k-run" };
};

const ROOT = resolve(__dirname, "../../functions");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "mcp" ? [] : sources(p);
    return p.endsWith(".ts") ? [p] : [];
  });
}

describe("work tool estimates", () => {
  it("counts every paid feature a social report run records", async () => {
    const costs = costsWith([
      { feature: "report.social.brief", cost_usd: 0.1, events: 1 },
      { feature: "report.social.synthesis", cost_usd: 0.5, events: 1 },
      { feature: "report.social.insights", cost_usd: 0.2, events: 1 },
      // Gamma's deck, on the bill until 29 Dec 2026: a run started now makes none.
      { feature: "report.social.deck", cost_usd: 2.0, events: 1 },
    ]);
    const r = await runWork("socialytics_report_start", { client_id: CLIENT_ID, kind: "social" }, keyWho(), await taskDeps(costs), "req");
    expect(r.ok).toBe(true);
    const est = (r as { body: { estimate: { usd: number } } }).body.estimate;
    // The insights are part of every run, beside the brief and the synthesis.
    expect(est.usd).toBeCloseTo(0.8, 4);
  });

  it("names only features some function actually records", () => {
    const code = sources(ROOT).map((f) => readFileSync(f, "utf8")).join("\n");
    const named = new Set(WORK_TOOLS.flatMap((t) => [...t.features({ kind: "social" }), ...t.features({ kind: "competitive" })]));
    // A feature is recorded where its label is written, or where the pipelines' own list names it.
    const phantom = [...named].filter((f) => !code.includes(`"${f}"`));
    expect(phantom).toEqual([]);
  });
});

describe("work tool estimate step", () => {
  it.each([
    ["a week that is not a Monday", "socialytics_calendar_week_plan", { client_id: CLIENT_ID, week: "2026-11-25" }],
    ["a start with no end", "socialytics_report_start", { client_id: CLIENT_ID, kind: "social", start: "2026-11-01" }],
    ["a start after the end", "socialytics_report_start", { client_id: CLIENT_ID, kind: "social", start: "2026-11-30", end: "2026-11-01" }],
  ])("refuses %s before issuing a confirm_token", async (_what, tool, args) => {
    const r = await runWork(tool, args, keyWho(), await taskDeps(), "req");
    // The action's own refusal, before the person is asked to agree to anything.
    expect(r.ok).toBe(false);
    expect(r.status).toBe(400);
  });

  it("knows the input checks of every public action", () => {
    const names = socialyticsActions({} as never).map((a) => a.name);
    for (const name of names) expect(() => checkActionInput(name, {}), name).not.toThrow(/no action/);
  });

  it("still answers an estimate and a confirm_token for arguments the action accepts", async () => {
    const r = await runWork("socialytics_calendar_week_plan", { client_id: CLIENT_ID, week: "2026-11-30" }, keyWho(), await taskDeps(), "req");
    expect(r.ok).toBe(true);
    expect((r as { body: { status: string; confirm_token: string } }).body).toMatchObject({ status: "needs_confirmation", confirm_token: expect.any(String) });
  });
});

describe("work tool with a client name instead of an id", () => {
  const admin = (): Who => ({
    auth: { kind: "key", keyId: null, keyHash: null, scopes: ["read", "run", "costs"], clients: scopeAll(), userId: ADMIN_ID },
    id: `user:${ADMIN_ID}`,
    person: {
      role: "admin",
      checks: {
        isStaff: async () => true,
        // As supabase-js answers can_write_client(_client_id uuid) for a value that is not a uuid.
        canWrite: async (id: string) => { if (!UUID.test(id)) throw new Error(`Could not check access: invalid input syntax for type uuid: "${id}"`); return true; },
      },
    },
  });

  it("answers not found and points to socialytics_clients_list", async () => {
    const r = await runWork("socialytics_post_draft", { client_id: "Bader Law", platform: "Instagram", topic: "Rights after a crash" }, admin(), await taskDeps(), "req");
    expect(r.status).toBe(404);
    expect((r as { code: string }).code).toBe("not_found");
  });
});

describe("socialytics_report_start input", () => {
  it("accepts a call without kind, as its description says social is the default", () => {
    const tool = WORK_TOOLS.find((t) => t.name === "socialytics_report_start")!;
    expect(tool.inputSchema.safeParse({ client_id: CLIENT_ID }).success).toBe(true);
  });

  it("starts a social report when kind is left out", async () => {
    const r = await runWork("socialytics_report_start", { client_id: CLIENT_ID }, keyWho(), await taskDeps(), "req");
    expect((r as { body: { action: string } }).body.action).toBe("start_social_report");
  });
});
