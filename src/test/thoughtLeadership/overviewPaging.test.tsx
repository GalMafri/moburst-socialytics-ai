/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// A8-06: the database answers at most 1,000 rows to one request. The section's first page counts every client's
// people and pieces in a few reads, so past 1,000 rows the figures dropped rows silently. They read page by page.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const who = vi.hoisted(() => ({ tables: {} as Record<string, any[]> }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock("@/integrations/supabase/client", () => {
  // A table as the database serves it: filters, then at most 1,000 rows unless a range is asked for.
  const from = (table: string) => {
    const filters: Array<(r: any) => boolean> = [];
    let window: [number, number] | null = null;
    const q: any = {
      select: () => q,
      order: () => q,
      range: (a: number, b: number) => { window = [a, b]; return q; },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return q; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      gte: (c: string, v: string) => { filters.push((r) => r[c] != null && r[c] >= v); return q; },
      lte: (c: string, v: string) => { filters.push((r) => r[c] != null && r[c] <= v); return q; },
      then: (ok: any, bad: any) => {
        const all = (who.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        const [a, b] = window ?? [0, 999];
        return Promise.resolve({ data: all.slice(a, Math.min(b, a + 999) + 1), error: null }).then(ok, bad);
      },
    };
    return q;
  };
  return { supabase: { from, auth: { getSession: async () => ({ data: { session: null } }) } } };
});

import { useTlOverview } from "@/hooks/useThoughtLeadership";

describe("useTlOverview past 1,000 rows", () => {
  it("counts every active person and every piece, not the first thousand", async () => {
    who.tables = {
      tl_people: Array.from({ length: 1200 }, (_, i) => ({ id: `p${i}`, client_id: "c1", archived_at: null })),
      tl_pieces: Array.from({ length: 1100 }, (_, i) => ({ id: `x${i}`, client_id: "c1", person_id: `p${i}`, status: "waiting_approval", planned_for: "2026-12-08" })),
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useTlOverview("2026-12-01", "2026-12-31"), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.get("c1")).toEqual({ people: 1200, month: 1100, waiting: 1100 });
  });
});
