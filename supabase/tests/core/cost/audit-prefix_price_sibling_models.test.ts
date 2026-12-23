// Audit 29 Nov 2026: a price row ending in "*" prices every model that starts with it, including different, cheaper models
// ("gpt-4o*" also matches gpt-4o-mini; "gpt-4.1*" matches gpt-4.1-mini and gpt-4.1-nano). The cost-guard test
// ("every AI model in the code has a price") therefore passes for a switch to such a model, and the money is wrong.
import { expect, it } from "vitest";
import { unpricedModels } from "../../../functions/_shared/cost/guard";
import { priceUsage } from "../../../functions/_shared/cost/price";
import { PRICES } from "../../../functions/_shared/cost/pricing";

const at = new Date("2026-11-25T12:00:00Z");
const usage = (resource: string) => ({ resource, quantities: { input_tokens: 1_000_000, output_tokens: 1_000_000 } });

it("gpt-4o-mini (real price $0.15 / $0.60 per million) is not charged at gpt-4o's $2.50 / $10", () => {
  const p = priceUsage(PRICES, "openai", usage("gpt-4o-mini"), at, false);
  // Expected: unpriced (null) or 0.75. Actual: 12.5
  expect(p.costUsd === null || Math.abs((p.costUsd ?? 0) - 0.75) < 1e-9).toBe(true);
});

it("the cost guard fails when the code switches to gpt-4o-mini", () => {
  const files = [{ path: "supabase/functions/x/index.ts", text: `const model = "gpt-4o-mini";` }];
  expect(unpricedModels(files, PRICES, at).length).toBeGreaterThan(0);
});

it("the cost guard fails when the code switches to gpt-4.1-nano", () => {
  const files = [{ path: "supabase/functions/x/index.ts", text: `const model = "gpt-4.1-nano";` }];
  expect(unpricedModels(files, PRICES, at).length).toBeGreaterThan(0);
});
