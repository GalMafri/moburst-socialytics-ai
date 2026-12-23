// n-cost (Suspected, assumes PostgREST's default max-rows of 1000, which supabase/config.toml does not override):
// GET /v1/cost-events fetches limit + 1 rows to learn whether a next page exists. With limit=1000 it asks for 1001; a
// server capped at 1000 answers 1000, "rows.length > limit" is false and next_cursor is null although events remain.
import { expect, it } from "vitest";
import { scopeAll } from "../../../functions/_shared/api/keys";
import type { AuthContext, RouteContext } from "../../../functions/_shared/api/router";
import { PRICES } from "../../../functions/_shared/cost/pricing";
import { costRoutes, type CostStore } from "../../../functions/_shared/cost/routes";

it("limit=1000 still returns a next_cursor when more events exist", async () => {
  const TOTAL = 1500, CAP = 1000;
  const store: CostStore = {
    summary: async () => [],
    events: async (_f, _t, _fl, limit) => Array.from({ length: Math.min(limit, CAP, TOTAL) }, (_, i) => ({ id: `e${i}`, occurred_at: "2026-11-20T00:00:00.000Z" } as never)),
  };
  const routes = costRoutes({ tool: "advisor", store, prices: PRICES, now: () => new Date("2026-11-23T00:00:00Z") });
  const auth: AuthContext = { kind: "key", keyId: "k", keyHash: "h", scopes: ["costs"], clients: scopeAll() };
  const r = routes.find((x) => x.path === "/v1/cost-events")!;
  const ctx: RouteContext = { params: {}, query: new URLSearchParams("limit=1000"), body: null, auth, requestId: "r", url: new URL("https://x/v1/cost-events?limit=1000") };
  const body = (await r.handler(ctx)).body as { data: unknown[]; next_cursor: string | null };
  expect(body.data).toHaveLength(1000);
  expect(body.next_cursor).not.toBeNull();
});
