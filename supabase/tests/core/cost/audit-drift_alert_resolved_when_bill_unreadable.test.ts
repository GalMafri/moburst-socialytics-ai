// Audit 29 Nov 2026: the daily job re-checks yesterday and the day before. When the re-check cannot read the provider's bill
// (billing API 5xx, rate limit exhausted, admin key missing), every row is "error"/"unreconciled", yet runChecks still
// asks saveAlerts to RESOLVE open 'drift' alerts for those days. A real drift alert disappears from GET /v1/costs
// without anyone having judged the day again, and later runs no longer cover that day.
import { expect, it } from "vitest";
import { clearActorCache } from "../../../functions/_shared/cost/apify";
import { runChecks, type AlertKind, type AuditStore, type CheckDeps } from "../../../functions/_shared/cost/audit";
import { clearOwnKeyCache, DEFAULT_THRESHOLD } from "../../../functions/_shared/cost/reconcile";

it("an open drift alert is not resolved by a run that could not read the provider's bill", async () => {
  clearActorCache(); clearOwnKeyCache();
  let saved: { days: string[]; kinds: AlertKind[] } | null = null;
  const store: AuditStore = {
    ours: async () => ({ anthropic: { usd: 100, unpricedEvents: 0 } }),
    saveReconciliation: async () => {},
    openIntents: async () => [],
    recordedApifyRuns: async () => new Set(),
    saveUnclaimed: async () => {},
    saveAlerts: async (_a, days, kinds) => { saved = { days, kinds }; },
  };
  const deps: CheckDeps = {
    tool: "advisor", store, actors: { owned: [], shared: [] }, threshold: DEFAULT_THRESHOLD, unattributedPct: 0.1,
    now: () => new Date("2026-11-23T09:00:00Z"), env: () => undefined,
    credentials: (p) => (p === "anthropic" ? { headers: { "x-api-key": "k" } } : { missing: "X" }),
    fetch: async () => new Response("overloaded", { status: 529 }),
    record: async () => true,
  };
  const r = await runChecks({ days: ["2026-11-22"], dryRun: false, mode: "check" }, deps);
  expect(r.rows.find((x) => x.provider === "anthropic")!.status).toBe("error");
  expect(r.rows.some((x) => x.status === "ok" || x.status === "drift")).toBe(false);
  // Expected: 'drift' is not among the kinds this run resolves (no provider-day was judged). Actual: it is.
  expect(saved!.kinds).not.toContain("drift");
});
