// A Satellite site (clients.satellite_site_id, 10 Dec 2026) is left out of every client list unless the screen asks for it.
import { describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => [
  { id: "c1", name: "Acme", archived_at: null, tl_only: false, satellite_site_id: null },
  { id: "c-pine", name: "Pine Street Labs", archived_at: null, tl_only: true, satellite_site_id: null },
  { id: "c-sat", name: "Faceless Gadgets", archived_at: null, tl_only: false, satellite_site_id: 42 },
]);
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const filters: Array<(r: (typeof rows)[number]) => boolean> = [];
      const q: any = {
        select: () => q,
        is: (col: string, v: null) => { filters.push((r) => (r as any)[col] === v); return q; },
        eq: (col: string, v: unknown) => { filters.push((r) => (r as any)[col] === v); return q; },
        in: (col: string, v: unknown[]) => { filters.push((r) => v.includes((r as any)[col])); return q; },
        order: () => q,
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows.filter((r) => filters.every((f) => f(r))), error: null }).then(ok),
      };
      return q;
    },
  },
}));
import { fetchActiveClients } from "@/lib/activeClients";

const ids = async (opts?: { includeTlOnly?: boolean; includeSatellites?: boolean }) => (await fetchActiveClients("id, name", undefined, opts)).map((c) => c.id);

describe("the client lists", () => {
  it("leave out a Satellite client unless the screen asks for it", async () => {
    expect(await ids()).toEqual(["c1"]);
    expect(await ids({ includeSatellites: true })).toEqual(["c1", "c-sat"]);
  });

  it("keep their TL-only rule as it was", async () => {
    expect(await ids({ includeTlOnly: true })).toEqual(["c1", "c-pine"]);
    expect(await ids({ includeTlOnly: true, includeSatellites: true })).toEqual(["c1", "c-pine", "c-sat"]);
  });
});
