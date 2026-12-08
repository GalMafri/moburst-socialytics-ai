/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query double. */
import { describe, expect, it, vi } from "vitest";

// E-06: a legacy report post's key is JSON text. postgrest-js writes an in() list as in.(a,b) and only wraps a value in
// quotes (never escaping the quotes inside it), so a JSON key breaks the filter and the read fails. The double below
// answers an error to any in() on the key that holds such a value, as the database does.
const f = vi.hoisted(() => ({ rows: [] as any[] }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: () => {
    let broken = false;
    const q: any = {
      select: () => q, eq: () => q, not: () => q, is: () => q, order: () => q, range: () => q,
      in: (_c: string, values: string[]) => { if (values.some((v) => /["{]/.test(v))) broken = true; return q; },
      then: (ok: any, fail: any) => Promise.resolve(broken ? { data: null, error: { message: "invalid in filter" } } : { data: f.rows, error: null }).then(ok, fail),
    };
    return q;
  },
} }));
import { fetchChosenDesigns } from "@/lib/designWeek";

describe("fetchChosenDesigns", () => {
  it("counts a design on a post whose key is JSON text", async () => {
    const legacy = '{"day":"Monday","platform":"LinkedIn"}';
    f.rows = [
      { calendar_post_key: legacy, media_urls: ["a.png"] },
      { calendar_post_key: "plan-1", media_urls: ["b.png"] },
      { calendar_post_key: "plan-2", media_urls: [] },
      { calendar_post_key: "other-week", media_urls: ["c.png"] },
    ];
    expect((await fetchChosenDesigns("c1", [legacy, "plan-1", "plan-2"])).sort()).toEqual([legacy, "plan-1"].sort());
  });
});
