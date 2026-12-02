/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// Shared fixtures for the ReportView tests (QA 2 Dec 2026, R1-03, R1-05, R1-07) (not a test file). The vi.mock calls live in each test file,
// after src/test/reports/reportPage.test.tsx, because vi.mock is only hoisted inside the test module itself.
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { expect } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

export type Fixture = { staff: boolean; report: any; competitive: any[] };

/** The supabase double: one report row, competitive rows (filtered by id and created_at, paged by range), empty everything else. */
export function fakeSupabase(f: Fixture) {
  return {
    rpc: () => Promise.resolve({ data: { collected: true, themes: [] }, error: null }),
    from: (table: string) => {
      let single = false;
      let win: [number, number] | null = null;
      const tests: Array<(r: any) => boolean> = [];
      const q: any = {
        select: () => q, neq: () => q, in: () => q, is: () => q, order: () => q,
        eq: (col: string, val: unknown) => { if (col === "id") tests.push((r) => r.id === val); return q; },
        lte: (col: string, val: string) => { tests.push((r) => String(r[col]) <= val); return q; },
        limit: (n: number) => { win = [0, n - 1]; return q; },
        range: (from: number, to: number) => { win = [from, to]; return q; },
        maybeSingle() { single = true; return q; },
        then: (resolve: any, reject: any) => {
          const matching = f.competitive.filter((r) => tests.every((t) => t(r)));
          const rows = table === "competitive_reports" && win ? matching.slice(win[0], win[1] + 1) : matching;
          const data = table === "reports" && single ? f.report : table === "competitive_reports" ? rows : single ? null : [];
          return Promise.resolve({ data, error: null, count: 0 }).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

export const change = (previous: number, current: number) => ({ previous, current, percent: previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null });

export const reportRow = (report_data: any, over: Record<string, unknown> = {}) => ({
  id: "r1", client_id: "c1", status: "completed", report_type: "monthly", created_at: "2026-11-01T08:00:00Z",
  date_range_start: "2026-10-01", date_range_end: "2026-10-31", gamma_url: null, report_data,
  clients: { id: "c1", name: "Bench Co", timezone: "Asia/Jerusalem" }, ...over,
});

export const baseData = (over: Record<string, any> = {}) => ({
  sprout_performance: {
    month_comparison: {
      changes: { impressions: change(10000, 14000), reactions: change(500, 520) },
      current_month: { impressions: 14000, reactions: 520 },
      previous_month: { impressions: 10000, reactions: 500 },
    },
    platform_breakdown: [{ network: "LINKEDIN", current: { impressions: 14000, reactions: 520 }, previous: null, changes: null, post_count: 4, profile_names: [] }],
    top_posts: [],
    ...(over.sprout_performance || {}),
  },
  ai_analysis: over.ai_analysis ?? {},
  data_counts: over.data_counts ?? { sprout_top_posts: 4 },
  ...(over.rest || {}),
});

export function mount(ReportView: React.ComponentType) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/clients/c1/reports/r1"]}>
        <Routes><Route path="/clients/:id/reports/:reportId" element={<ReportView />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return qc;
}

export async function settle() {
  await waitFor(() => expect(document.body.textContent ?? "").not.toMatch(/Loading (report|trends|recommendations)/));
}
