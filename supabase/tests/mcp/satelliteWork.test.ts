// @vitest-environment node
// A Satellite site (clients.satellite_site_id): the connector's work tools refuse its report and competitor work at the
// first call (409, no estimate, nothing started), as the public actions do; drafting and calendar tools hand an estimate.
import { describe, expect, it } from "vitest";
import { runWork } from "../../functions/mcp/tasks";
import { CLIENT } from "../_shared/socialytics-api/fixtures";
import { emptyData, makeFakeStore } from "../_shared/socialytics-api/store.fake";

async function setup() {
  const SAT = { ...CLIENT, id: "c-sat", name: "Faceless Gadgets", satellite_site_id: 42 };
  const store = makeFakeStore(emptyData({ clients: [SAT as never] }));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("s"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const calls: string[] = [];
  const deps = {
    now: () => new Date("2026-12-09T10:00:00Z"),
    work: {
      actions: { store, runs: { claim: async () => ({ claimed: true }), finish: async () => {}, release: async () => {} }, actingUser: async () => "u1", calendarPost: async () => null, call: async (n: string) => { calls.push(n); return { ok: true, status: 200, data: {}, text: "" }; } },
      costs: { summary: async () => [], events: async () => [] },
      sign: async (t: string) => Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t))).toString("hex"),
    },
  } as never;
  const who = { auth: { scopes: ["read", "run"], clients: { allows: () => true, ids: null } }, person: null } as never;
  return { deps, who, calls };
}

describe("a Satellite client and the work tools", () => {
  it("refuses the report and competitor tools at the first call", async () => {
    const { deps, who, calls } = await setup();
    const answers = [
      await runWork("socialytics_report_start", { client_id: "c-sat", kind: "social" }, who, deps, "r1"),
      await runWork("socialytics_competitors_identify", { client_id: "c-sat" }, who, deps, "r2"),
      await runWork("socialytics_competitor_feed_refresh", { client_id: "c-sat" }, who, deps, "r3"),
    ];
    for (const a of answers) {
      expect(a.ok).toBe(false);
      expect(JSON.stringify(a)).toContain("Faceless Gadgets is a Satellite site, so reports and competitor work do not run for it.");
    }
    expect(calls).toEqual([]);
  });

  it("still hands an estimate for drafting", async () => {
    const { deps, who } = await setup();
    const first = await runWork("socialytics_post_draft", { client_id: "c-sat", platform: "Instagram", topic: "A new gadget" }, who, deps, "r4");
    expect(first.ok).toBe(true);
    expect((first as any).body?.confirm_token).toBeTruthy();
  });
});

describe("a Satellite client in the connector's client list", () => {
  it("lists only Satellite clients to a satellites key, and none to a key for every company", async () => {
    const { runTool } = await import("../../functions/mcp/tools");
    const { scopeOf, scopeAll } = await import("../../functions/_shared/api/keys");
    const { satelliteReachOver } = await import("../../functions/_shared/satellite/scope");
    const { eqs, fakeDb } = await import("../support/dbFake");
    const SAT = { ...CLIENT, id: "c-sat", name: "Faceless Gadgets", satellite_site_id: 42, created_at: "2026-12-01T00:00:00.000Z" };
    const store = makeFakeStore(emptyData({ clients: [CLIENT as never, SAT as never] }));
    const keyRows = fakeDb((c) => ({ data: eqs(c).id === "k-sat" ? { company_slugs: ["satellites"], owner_user_id: null } : { company_slugs: null, owner_user_id: null } })).db;
    const deps = { store, analytics: async () => ({ ok: true, status: 200, data: {} }), trendThemes: async () => ({}), apiUrl: "https://x.invalid/functions/v1/api", satelliteReach: satelliteReachOver(keyRows) } as never;
    const ids = async (reader: any) => {
      const r = await runTool("socialytics_clients_list", {}, reader, deps, "r");
      expect(r.ok).toBe(true);
      return ((r as any).body.data as Array<{ id: string }>).map((c) => c.id);
    };
    expect(await ids({ userId: "u", scope: scopeOf(["c-sat"]), keyId: "k-sat" })).toEqual(["c-sat"]);
    expect(await ids({ userId: "u", scope: scopeAll(), keyId: "k-all" })).toEqual(["c-bader"]);
  });
});
