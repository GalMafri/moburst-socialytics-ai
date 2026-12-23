// Audit 29 Nov 2026: GET /v1/costs withholds alerts from a key limited to some clients ("alerts are account-wide") but still returns
// the tool-wide reconciliation rows: ours_usd (all clients' spend) and theirs_usd (the whole provider account).
import { expect, it } from "vitest";
import { scopeAll, scopeOf } from "../../../functions/_shared/api/keys";
import type { AuthContext, RouteContext } from "../../../functions/_shared/api/router";
import { PRICES } from "../../../functions/_shared/cost/pricing";
import { costRoutes, type CostStore } from "../../../functions/_shared/cost/routes";

it("a key limited to client c1 does not see tool-wide spend in 'reconciliation'", async () => {
  const store: CostStore = {
    summary: async (_f, _t, _g, filters) => [{ cost_usd: filters.client_id ? 1 : 500, events: 1, unattributed_usd: 0, unattributed_events: 0, estimated_usd: 0, unpriced_events: 0, quantities: {} }],
    events: async () => [],
    reconciliation: async () => [
      { provider: "anthropic", day: "2026-11-22", status: "ok", ours_usd: 812.5, theirs_usd: 815 },
      { provider: "apify", day: "2026-11-22", status: "ok", ours_usd: 0, theirs_usd: 0 },
    ],
    alerts: async () => [],
  };
  const routes = costRoutes({ tool: "advisor", store, prices: PRICES, now: () => new Date("2026-11-23T00:00:00Z") });
  const auth: AuthContext = { kind: "key", keyId: "k", keyHash: "h", scopes: ["costs"], clients: scopeOf(["c1"]) };
  void scopeAll;
  const r = routes.find((x) => x.path === "/v1/costs")!;
  const ctx: RouteContext = { params: {}, query: new URLSearchParams("client_id=c1"), body: null, auth, requestId: "r", url: new URL("https://x/v1/costs?client_id=c1") };
  const body = (await r.handler(ctx)).body as { data: { totals: { cost_usd: number }; reconciliation: Array<{ provider: string; ours_usd: number; theirs_usd: number | null }> } };
  expect(body.data.totals.cost_usd).toBe(1);
  // Expected: nothing account-wide. Actual: every provider's tool-wide and account-wide dollars.
  expect(body.data.reconciliation).toEqual([]);
});
