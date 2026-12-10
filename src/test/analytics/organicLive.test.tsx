/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 10 Dec 2026 (BetterBee): the live figures are the organic figures of the posts published in the window
// (sprout-analytics, metric_scope posts_published_organic), and the page says so beside the window it shows.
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
  functions: { invoke: async (name: string) => { f.calls.push(name); return name === "sprout-analytics" ? { data: { client: { id: "c1", name: "Strategy Co" }, range: { start: "2026-11-01", end: "2026-11-30", days: 30 }, previous_range: null, metric_scope: "posts_published_organic",
  profiles: [{ id: "1", name: "Brand", network: "facebook" }], totals: { impressions: 1079, reactions: 37, post_link_clicks: 0, video_views: 470, comments: 0, shares: 1 },
  previous_totals: null, changes: {}, daily: [], by_profile: [], top_posts: [], top_posts_failed_networks: [] }, error: null } : { data: null, error: null }; } },
  from: (table: string) => {
    const q: any = { select: () => q, eq: () => q, order: () => q, not: () => q, limit: () => q, in: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === "clients" ? { id: "c1", name: "Strategy Co" } : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: [], error: null }).then(ok, fail) };
    return q;
  },
} }));
afterEach(() => cleanup());

it("says the live figures are the organic figures of the window's posts", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/clients/c1/analytics"]}>
        <Routes><Route path="/clients/:id/analytics" element={<Analytics />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect((await screen.findAllByText(/Organic: the posts published in this window/)).length).toBeGreaterThan(0);
});
