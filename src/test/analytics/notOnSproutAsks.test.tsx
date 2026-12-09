/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// 9 Dec 2026 (Lital: "auto use sprout when it's connected ... if it's not, it should auto-scrape"): a client not on
// Sprout (strategy-only) has Analytics from its own public page reads, so its analytics page asks sprout-analytics,
// which answers from those reads, and a client none of whose pages has been read (422) sees "No figures yet".
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Analytics from "@/pages/Analytics";

const f = vi.hoisted(() => ({ calls: [] as string[] }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, user: { _id: "u1" } }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/reports/ExportPdfButton", () => ({ ExportPdfButton: () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ CompetitiveSnapshot: () => null }));
// The strategy-only read answers after 50 ms: c1 is strategy-only.
vi.mock("@/lib/strategyOnly", async (orig) => ({
  ...(await orig<any>()),
  useStrategyOnlyClients: () => {
    const q = useQuery({ queryKey: ["so"], queryFn: () => new Promise<Set<string>>((r) => setTimeout(() => r(new Set(["c1"])), 50)) });
    return { isLoading: q.isLoading, ids: q.data ?? new Set(), has: (id: string) => !!q.data?.has(id) };
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  rpc: async () => ({ data: null, error: null }),
  functions: { invoke: async (name: string) => { f.calls.push(name); return { data: null, error: { context: { status: 422 } } }; } },
  from: (table: string) => {
    const q: any = { select: () => q, eq: () => q, order: () => q, not: () => q, limit: () => q, in: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === "clients" ? { id: "c1", name: "Strategy Co" } : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: [], error: null }).then(ok, fail) };
    return q;
  },
} }));
afterEach(() => cleanup());

it("a client not on Sprout has its analytics page, which asks for its figures", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/clients/c1/analytics"]}>
        <Routes><Route path="/clients/:id/analytics" element={<Analytics />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText("No figures yet")).toBeInTheDocument();
  expect(f.calls).toContain("sprout-analytics");
});
