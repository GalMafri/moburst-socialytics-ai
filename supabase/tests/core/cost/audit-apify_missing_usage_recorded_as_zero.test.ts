// Audit 29 Nov 2026: needs Apify to answer a finished run without usageTotalUsd, which the docs do not rule out):
// the Apify reader turns a missing/null usageTotalUsd into costUsd 0, cost_source "provider". The row is keyed
// apify:<runId> with ignoreDuplicates, so the later (correct) sighting by the webhook or the daily audit is dropped
// and the audit treats the run as recorded. cost_events is append-only, so the $0 stays.
import { expect, it } from "vitest";
import { createMeter, type CostEventRow } from "../../../functions/_shared/cost/meter";
import { PRICES } from "../../../functions/_shared/cost/pricing";

it("a finished Apify run with no usage figure is not recorded as a final $0", async () => {
  const rows: CostEventRow[] = [];
  const meter = createMeter({
    tool: "advisor", env: "test", prices: PRICES, sharedFeatures: new Set(),
    sink: { insert: async (r) => { rows.push(...r); } },
    fetch: (async () => new Response(JSON.stringify({ data: { id: "RUNa0000000000001", actId: "METAid00000000000", status: "SUCCEEDED", usageTotalUsd: null } }), { headers: { "content-type": "application/json" } })) as typeof fetch,
  });
  await meter.fetch({ tool: "advisor", clientId: "c1", feature: "weekly_report.scrape_meta", actor: "schedule" }, "apify", "/v2/actor-runs/RUNa0000000000001");
  // Expected: no row (try again later) or an unpriced row. Actual: cost_usd 0, cost_source "provider".
  expect(rows.filter((r) => r.cost_usd === 0 && r.cost_source === "provider")).toEqual([]);
});
