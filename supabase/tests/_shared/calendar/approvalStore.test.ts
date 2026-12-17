// The approval link's store over Supabase: which rows each question reads and
// which rows an approval writes. A recording client answers each table from
// fixtures and keeps every filter it was given.
import { describe, expect, it } from "vitest";
import { supabaseApprovalStore } from "../../../functions/_shared/calendar/approval.ts";

type Call = { table: string; op: string; filters: Array<[string, ...unknown[]]>; payload?: unknown };

function recorder(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      const answer = () => Promise.resolve({ data: answers[`${table}.${call.op}`] ?? answers[table] ?? null, error: null, count: (answers[`${table}.count`] as number) ?? null });
      for (const m of ["select", "eq", "is", "in", "not", "gt", "order", "limit", "range", "or", "neq"]) {
        chain[m] = (...args: unknown[]) => { if (m !== "select" || call.op === "select") call.filters.push([m, ...args]); return chain; };
      }
      chain.insert = (payload: unknown) => { call.op = "insert"; call.payload = payload; return chain; };
      chain.update = (payload: unknown) => { call.op = "update"; call.payload = payload; return chain; };
      chain.single = answer;
      chain.maybeSingle = answer;
      chain.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => answer().then(ok, bad);
      return chain;
    },
  };
  return { db, calls };
}

const publicUrl = (path: string) => `https://p.supabase.co/storage/v1/object/public/generated-media/${path}`;

describe("supabaseApprovalStore", () => {
  it("reads the live designs of one post of one client, leaving out turned-down and archived ones", async () => {
    const { db, calls } = recorder({ post_iterations: [{ id: "d1", media_urls: ["a.png"], variant_group_id: null, is_selected: false, variant_angle: "Design option 1", created_at: "2026-12-01T00:00:00Z" }, { id: "d2", media_urls: [], variant_group_id: null }] });
    const rows = await supabaseApprovalStore(db, publicUrl).liveDesigns("c1", "k1");
    expect(rows.map((r) => r.id)).toEqual(["d1"]);
    const f = calls[0].filters;
    expect(f).toContainEqual(["eq", "client_id", "c1"]);
    expect(f).toContainEqual(["eq", "calendar_post_key", "k1"]);
    expect(f).not.toContainEqual(["eq", "is_selected", true]);
    expect(rows[0]).toMatchObject({ is_selected: false, variant_angle: "Design option 1", created_at: "2026-12-01T00:00:00Z" });
    expect(f).toContainEqual(["is", "rejected_at", null]);
    expect(f).toContainEqual(["is", "archived_at", null]);
  });

  it("writes an approval to the designs by id and to their variant groups, within the client", async () => {
    const { db, calls } = recorder({});
    await supabaseApprovalStore(db, publicUrl).setApproval("c1", ["d1"], ["g1"], { is_approved: true, approved_at: "t", approved_by: null });
    const writes = calls.filter((c) => c.op === "update");
    expect(writes).toHaveLength(2);
    for (const w of writes) {
      expect(w.table).toBe("post_iterations");
      expect(w.payload).toEqual({ is_approved: true, approved_at: "t", approved_by: null });
      expect(w.filters).toContainEqual(["eq", "client_id", "c1"]);
    }
    expect(writes[0].filters).toContainEqual(["in", "id", ["d1"]]);
    expect(writes[1].filters).toContainEqual(["in", "variant_group_id", ["g1"]]);
  });

  it("writes nothing to the variant groups when there are none", async () => {
    const { db, calls } = recorder({});
    await supabaseApprovalStore(db, publicUrl).setApproval("c1", ["d1"], [], { is_approved: false, approved_at: null, approved_by: null });
    expect(calls.filter((c) => c.op === "update")).toHaveLength(1);
  });

  it("shows the client's stored logo on its own colour, else the logo address it was set up with", async () => {
    const stored = recorder({ clients: { name: "Kitcaster", logo_url: "https://x/old.png", design_brand_settings: [{ logo_path: "c1/logo.png", background: "#112233" }] } });
    expect(await supabaseApprovalStore(stored.db, publicUrl).clientFace("c1")).toEqual({ name: "Kitcaster", logo_url: publicUrl("c1/logo.png"), logo_background: "#112233" });
    const plain = recorder({ clients: { name: "Kitcaster", logo_url: "https://x/old.png", design_brand_settings: { logo_path: null, background: "not a colour" } } });
    expect(await supabaseApprovalStore(plain.db, publicUrl).clientFace("c1")).toEqual({ name: "Kitcaster", logo_url: "https://x/old.png", logo_background: null });
  });

  it("finds which post keys belong to the client", async () => {
    const { db, calls } = recorder({ calendar_posts: [{ post_key: "k1" }] });
    expect(await supabaseApprovalStore(db, publicUrl).postKeysOf("c1", ["k1", "k2"])).toEqual(new Set(["k1"]));
    expect(calls[0].filters).toContainEqual(["eq", "client_id", "c1"]);
    expect(calls[0].filters).toContainEqual(["in", "post_key", ["k1", "k2"]]);
  });
});
