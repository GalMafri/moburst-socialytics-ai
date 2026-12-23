// Audit 29 Nov 2026: history mode splits one Apify run across clients and writes one row per part, all with provider_ref = run id.
// The audit decides "already recorded" by provider_ref, so when the first part is written and a later part fails
// (DB hiccup), the next run sees the run as recorded and the failed part's money is never written.
import { expect, it } from "vitest";
import { clearActorCache, type ApifyActors } from "../../../functions/_shared/cost/apify";
import { runChecks, type AuditStore, type CheckDeps } from "../../../functions/_shared/cost/audit";
import { DEFAULT_THRESHOLD } from "../../../functions/_shared/cost/reconcile";

const ACTORS: ApifyActors = { owned: [{ name: "apify/facebook-ads-scraper", id: "METAid00000000000" }], shared: [] };
const RUN = { id: "RUNa0000000000001", actId: "METAid00000000000", actorTaskId: null, status: "SUCCEEDED", startedAt: "2026-11-20T10:00:00.000Z", finishedAt: "2026-11-20T11:00:00.000Z", usageTotalUsd: 3 };

it("a part that failed to write in the first history run is written by the next one", async () => {
  clearActorCache();
  const written = new Map<string, { clientId: string | null; usd: number }>(); // idempotency key -> row
  let failClient: string | null = "B";
  const store: AuditStore = {
    ours: async () => ({}),
    saveReconciliation: async () => {},
    openIntents: async () => [],
    recordedApifyRuns: async (ids) => new Set([...written.keys()].map((k) => k.split(":")[1]).filter((id) => ids.includes(id))), // provider_ref = run id
    saveUnclaimed: async () => {},
    saveAlerts: async () => {},
  };
  const deps: CheckDeps = {
    tool: "advisor", store, actors: ACTORS, threshold: DEFAULT_THRESHOLD, unattributedPct: 0.1, now: () => new Date("2026-11-23T09:00:00Z"),
    env: () => undefined,
    credentials: (p) => (p === "apify" ? { headers: { Authorization: "Bearer t" } } : { missing: "X" }),
    fetch: async (url) => {
      const u = new URL(url);
      if (u.pathname === "/v2/actor-runs") return new Response(JSON.stringify({ data: { items: Number(u.searchParams.get("offset")) ? [] : [RUN] } }));
      return new Response("{}", { status: 404 });
    },
    attribute: async () => new Map([[RUN.id, [{ clientId: "A", executionId: null, share: 2 }, { clientId: "B", executionId: null, share: 1 }]]]),
    record: async (ctx, _p, usage) => {
      if (ctx.clientId === failClient) return false;
      written.set(usage.idempotencyKey!, { clientId: ctx.clientId, usd: usage.costUsd! });
      return true;
    },
  };
  await runChecks({ days: ["2026-11-20"], dryRun: false, mode: "history", bills: false }, deps); // B's write fails
  failClient = null; // the DB is back
  await runChecks({ days: ["2026-11-20"], dryRun: false, mode: "history", bills: false }, deps); // the "repeat without dry_run" CLAUDE.md prescribes
  const total = [...written.values()].reduce((n, r) => n + r.usd, 0);
  // Expected: the run's full $3 is recorded (A $2 + B $1). Actual: only A's $2.
  expect(Math.round(total * 1e6) / 1e6).toBe(3);
});
