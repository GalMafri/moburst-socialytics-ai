/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, R7: Analytics' "Recommendations across N reports" counted each report without its insights
// row, which the report page counts: a report whose recommendations live in its insights read 0 here and N there.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AIDeepInsights } from "@/components/analytics/AIDeepInsights";
import { THEME_WAIT_MS } from "@/hooks/useTrendThemes";

const f = vi.hoisted(() => ({ rows: [] as any[], hang: false, fail: false, reads: [] as any[] }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: { collected: true, themes: [] }, error: null }),
    from: (table: string) => {
      const read: any = { table, eq: [] as any[], in: [] as any[] };
      const q: any = {
        select: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { read.eq.push([k, v]); return q; },
        in: (k: string, v: unknown) => { read.in.push([k, v]); return q; },
        then: (resolve: any, reject: any) => {
          f.reads.push(read);
          if (f.hang) return new Promise(() => {}).then(resolve, reject);
          return Promise.resolve(f.fail ? { data: null, error: { message: "offline" } } : { data: table === "report_insights" ? f.rows : [], error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  },
}));

const insightsRow = (report_id: string, recs: string[], confirmed_at: string) => ({ report_id, facts: [], confirmed_at, fields: { kind: "social", summary: null, insights: [], recommendations: recs.map((text) => ({ text, facts: [] })) } });
const reports = [
  { id: "oct", client_id: "c1", date_range_start: "2026-10-01", date_range_end: "2026-10-31", report_data: { ai_analysis: { summary_only: true } } },
  { id: "nov", client_id: "c1", date_range_start: "2026-11-01", date_range_end: "2026-11-30", report_data: { ai_analysis: { summary_only: true } } },
];
const chartData = [
  { date: "Oct 31", impressions: 100, reactions: 1, link_clicks: 0, video_views: 0, engagements: 10, engagement_rate: 1 },
  { date: "Nov 30", impressions: 200, reactions: 2, link_clicks: 0, video_views: 0, engagements: 20, engagement_rate: 1 },
];

let qc: QueryClient;
function mount() {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><AIDeepInsights clientId="c1" reports={reports} chartData={chartData} /></QueryClientProvider>);
}
async function settle() { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
const tile = (label: string) => screen.getByText(label).closest("p")!.nextElementSibling as HTMLElement;

beforeEach(() => {
  f.hang = false; f.fail = false; f.reads = [];
  // October has a newer and an older confirmed row: the newest counts. November has none.
  f.rows = [insightsRow("oct", ["One", "Two", "Three"], "2026-11-05"), insightsRow("oct", ["Old one"], "2026-11-01")];
});
afterEach(() => { cleanup(); qc?.clear(); });

describe("Analytics: recommendations as each report page counts them", () => {
  it("counts a report's insights recommendations, the newest row only", async () => {
    mount();
    await waitFor(() => expect(tile("Recommendations")).toHaveTextContent("3"));
  });

  it("reads the insights of the reports in the window once, for the reports table", async () => {
    mount();
    await waitFor(() => expect(tile("Recommendations")).toHaveTextContent("3"));
    const reads = f.reads.filter((r) => r.table === "report_insights");
    expect(reads).toHaveLength(1);
    expect(reads[0].eq).toContainEqual(["report_table", "reports"]);
    expect(reads[0].in).toContainEqual(["report_id", ["oct", "nov"]]);
  });

  it("holds the tile while the insights are being read", async () => {
    f.hang = true;
    mount(); await settle();
    expect(tile("Recommendations")).not.toHaveTextContent(/\d/);
  });

  it("falls back to each report's own figures when the insights cannot be read", async () => {
    f.fail = true;
    mount();
    await waitFor(() => expect(tile("Recommendations")).toHaveTextContent("0"));
  });

  it("shows each report's own figures once a read that never answers has been waited out", async () => {
    vi.useFakeTimers();
    try {
      f.hang = true;
      mount();
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(tile("Recommendations")).not.toHaveTextContent(/\d/);
      await act(async () => { await vi.advanceTimersByTimeAsync(THEME_WAIT_MS + 50); });
      expect(tile("Recommendations")).toHaveTextContent("0");
    } finally {
      vi.useRealTimers();
    }
  });
});
