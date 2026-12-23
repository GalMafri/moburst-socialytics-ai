// Audit 29 Nov 2026: violations of the rules in CLAUDE.md that the cost-guard detection logic (cost/guard.ts) lets through.
import { describe, expect, it } from "vitest";
import { providerHostsOutside, unexplainedNullClients, unpricedModels, type GuardConfig } from "../../../functions/_shared/cost/guard";
import { PRICES } from "../../../functions/_shared/cost/pricing";
import { CHOKEPOINT, NOT_PAID_SECRETS, QA_PATHS, SHARED_FEATURES } from "../../../functions/_shared/paid/config";

const cfg: GuardConfig = { chokepoint: CHOKEPOINT, notPaidSecrets: NOT_PAID_SECRETS, sharedFeatures: SHARED_FEATURES, qaPaths: QA_PATHS };
const file = (text: string) => [{ path: "supabase/functions/x/index.ts", text }];

describe("cost guard blind spots", () => {
  it("`clientId: x ?? null` passes the client when known and is allowed: a missing one is flagged at run time as unattributed", () => {
    const text = `const ctx = costCtx({ clientId: row.client_id ?? null, feature: "deck.generate", actor: "schedule" });`;
    expect(unexplainedNullClients(file(text), cfg)).toEqual([]);
  });

  it("'clientId: null' for a non-shared feature is caught when written as the literal (control)", () => {
    const text = `const ctx = costCtx({ clientId: null, feature: "deck.generate", actor: "schedule" });`;
    expect(unexplainedNullClients(file(text), cfg).length).toBeGreaterThan(0);
  });

  it("an unpriced model on the Lovable gateway is caught when it is not a google/ id", () => {
    const text = `body: JSON.stringify({ model: "openai/gpt-5-mini", messages })`;
    expect(unpricedModels(file(text), PRICES, new Date("2026-11-25T00:00:00Z")).length).toBeGreaterThan(0);
  });

  it("an unpriced google/ gateway model is caught (control)", () => {
    const text = `body: JSON.stringify({ model: "google/gemini-9-pro", messages })`;
    expect(unpricedModels(file(text), PRICES, new Date("2026-11-25T00:00:00Z")).length).toBeGreaterThan(0);
  });

  it("a direct call to a provider host written in upper case is caught", () => {
    const text = `await fetch("https://API.OPENAI.COM/v1/chat/completions", { method: "POST" });`;
    expect(providerHostsOutside(file(text), cfg).length).toBeGreaterThan(0);
  });

  it("a direct call to another host of a paid provider (s.jina.ai search) is caught", () => {
    const text = `await fetch("https://s.jina.ai/" + encodeURIComponent(q));`;
    expect(providerHostsOutside(file(text), cfg).length).toBeGreaterThan(0);
  });

  it("a direct call to api.openai.com is caught (control)", () => {
    const text = `await fetch("https://api.openai.com/v1/chat/completions", { method: "POST" });`;
    expect(providerHostsOutside(file(text), cfg).length).toBeGreaterThan(0);
  });
});
