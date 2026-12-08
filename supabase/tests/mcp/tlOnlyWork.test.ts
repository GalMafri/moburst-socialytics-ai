// @vitest-environment node
// G8-01: the connector's two-step work tools hand a confirm_token (and an estimate)
// for a thought-leadership-only client, and only the second call refuses (409).
// A1-03 (2 Dec) promised "a person is never asked to agree to work the action would refuse".
import { describe, expect, it } from "vitest";
import { runWork } from "../../functions/mcp/tasks";
import { CLIENT } from "../_shared/socialytics-api/fixtures";
import { emptyData, makeFakeStore } from "../_shared/socialytics-api/store.fake";

describe("G8-01 TL-only client and the work tools", () => {
  it("refuses at the first call, not only after the person agreed", async () => {
    const TL = { ...CLIENT, id: "c-tl", name: "Thought Co", tl_only: true };
    const store = makeFakeStore(emptyData({ clients: [TL as never] }));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("s"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const calls: string[] = [];
    const deps = {
      now: () => new Date("2026-12-08T10:00:00Z"),
      work: {
        actions: { store, runs: { claim: async () => ({ claimed: true }), finish: async () => {}, release: async () => {} }, actingUser: async () => "u1", calendarPost: async () => null, call: async (n: string) => { calls.push(n); return { ok: true, status: 200, data: {}, text: "" }; } },
        costs: { summary: async () => [], events: async () => [] },
        sign: async (t: string) => Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t))).toString("hex"),
      },
    } as never;
    const who = { auth: { scopes: ["read", "run"], clients: { allows: () => true, ids: null } }, person: null } as never;
    const first = await runWork("socialytics_post_draft", { client_id: "c-tl", platform: "LinkedIn", topic: "x" }, who, deps, "r1");
    const tok = (first as any).body?.confirm_token;
    const second = tok ? await runWork("socialytics_post_draft", { client_id: "c-tl", platform: "LinkedIn", topic: "x", confirm_token: tok }, who, deps, "r2") : null;
    expect(first.ok).toBe(false);
    expect(tok).toBeUndefined();
    expect(calls).toEqual([]);
  });
});
