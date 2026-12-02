/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-04: the monthly run page names the competitive analysis the report will be built with: the
// newest one that passed its checks, however many held (complete, not ready) runs are newer. It reads page by page,
// as the payload (payloads.ts) and the report page do, never a fixed window of newest rows.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const held = (i: number) => ({ id: `held-${i}`, created_at: `2026-11-${String(28 - i).padStart(2, "0")}T00:00:00Z`, report_data: { provider_status: 0, aggregates: { companies: [] } } });
const f = vi.hoisted(() => ({ competitive: [] as any[] }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, canRunAnalysis: true, user: { _id: "staff" } }) }));
vi.mock("@/hooks/useRealtimeReport", () => ({ useRealtimeReports: () => {} }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn() }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  rpc: async () => ({ data: [], error: null }),
  functions: { invoke: async () => ({ data: null, error: null }) },
  from: (table: string) => {
    let win: [number, number] = [0, Infinity];
    const q: any = {
      select: () => q, is: () => q, eq: () => q, neq: () => q, order: () => q, in: () => q, gt: () => q,
      limit: (n: number) => { win = [0, n - 1]; return q; },
      range: (a: number, b: number) => { win = [a, b]; return q; },
      maybeSingle: async () => ({ data: table === "clients" ? { id: "c1", name: "Acme", timezone: "UTC", geo: "US", language: "en" } : null, error: null }),
      then: (resolve: any, reject: any) => {
        const rows = table === "competitive_reports" ? f.competitive.slice(win[0], win[1] + 1) : table === "sprout_profiles" ? [{ id: "p1" }] : [];
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      },
    };
    return q;
  },
} }));
import RunAnalysis from "@/pages/RunAnalysis";

afterEach(cleanup);

it("names the ready analysis behind thirteen newer held runs", async () => {
  f.competitive = [...Array.from({ length: 13 }, (_, i) => held(i)), { id: "ready-sep", created_at: "2026-10-07T00:00:00Z", report_data: { aggregates: { companies: [] } } }];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/c1/run"]}>
    <Routes><Route path="/clients/:id/run" element={<RunAnalysis />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("From Oct 7, 2026")).toBeTruthy();
});
