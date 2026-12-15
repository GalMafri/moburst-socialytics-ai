/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, R1, R2, R4, R6: a report that looks empty or wrong says what is missing, and Delete leaves a page that exists.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ReportView from "@/pages/ReportView";

const f = vi.hoisted(() => ({
  staff: false, report: null as any, themes: [] as any[], themesHang: false, reportFail: false, reportReads: 0,
  eqs: [] as [string, string, unknown][], previewCalls: [] as any[][], titles: [] as unknown[], competitive: [] as any[],
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: f.staff, isClient: !f.staff, canRunAnalysis: f.staff, canDelete: false }) }));
vi.mock("@/hooks/useRealtimeReport", () => ({ useRealtimeReports: () => {} }));
vi.mock("@/hooks/useTrackView", () => ({ useTrackView: () => {} }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("@/hooks/useInsightFeedback", () => ({ useInsightFeedback: () => ({ verdictFor: () => null }) }));
vi.mock("@/components/competitive/PostVisual", () => ({ usePostPreviews: (urls: any[]) => { f.previewCalls.push(urls); return { previews: {} }; }, PostVisual: () => null, postType: () => null }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title }: any) => { f.titles.push(title); return <main>{children}</main>; } }));
vi.mock("@/components/reports/ReportActions", () => ({ ReportActions: (p: any) => <button onClick={() => p.onDeleted?.()}>Delete report</button> }));
vi.mock("@/components/reports/ExportPdfButton", () => ({ ExportPdfButton: () => null }));
vi.mock("@/components/reports/ReportDecks", () => ({ ReportDecks: () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ CompetitiveSnapshot: () => null }));
vi.mock("@/components/calendar/NewPostDialog", () => ({ NewPostDialog: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: () => (f.themesHang ? new Promise(() => {}) : Promise.resolve({ data: { collected: true, themes: f.themes }, error: null })),
    from: (table: string) => {
      let single = false;
      const q: any = {
        select: () => q, neq: () => q, in: () => q, is: () => q, order: () => q, limit: () => q, range: () => q,
        eq: (col: string, val: unknown) => { f.eqs.push([table, col, val]); return q; },
        maybeSingle() { single = true; return q; },
        then: (resolve: any, reject: any) => {
          if (table === "reports" && single) {
            f.reportReads += 1;
            if (f.reportFail) return Promise.resolve({ data: null, error: { message: "network down" } }).then(resolve, reject);
          }
          const data = table === "reports" && single ? f.report : table === "competitive_reports" ? f.competitive : single ? null : [];
          return Promise.resolve({ data, error: null, count: 0 }).then(resolve, reject);
        },
      };
      return q;
    },
  },
}));

const change = (previous: number, current: number) => ({ previous, current, percent: previous > 0 ? ((current - previous) / previous) * 100 : null });
const reportRow = (report_data: any, over: Record<string, unknown> = {}) => ({
  id: "r1", client_id: "c1", status: "completed", report_type: "monthly", created_at: "2026-11-01T08:00:00Z",
  date_range_start: "2026-10-01", date_range_end: "2026-10-31", gamma_url: null, report_data, clients: { id: "c1", name: "Bench Co", timezone: "Pacific/Auckland" }, ...over,
});
const mkPost = (over: Record<string, unknown> = {}) => ({
  permalink: "https://example.com/p/1", url: "https://example.com/p/1", text: "A post", network_type: "LINKEDIN", platform: "LINKEDIN", platform_display: "LinkedIn",
  impressions: 1000, reactions: 50, comments: 5, shares: 2, engagements: 57, posted_at: "2026-10-12T10:00:00Z", ...over,
});
/** A stored report with the sections a small account has: figures, platforms and posts. */
const baseData = (over: Record<string, any> = {}) => ({
  sprout_performance: {
    month_comparison: {
      changes: { impressions: change(10000, 14000), reactions: change(500, 520), comments: change(1, 0), shares: change(1, 19) },
      current_month: { impressions: 14000, reactions: 520, comments: 0, shares: 19 },
      previous_month: { impressions: 10000, reactions: 500, comments: 1, shares: 1 },
    },
    platform_breakdown: [{ network: "LINKEDIN", current: { impressions: 14000, reactions: 520 }, previous: null, changes: null, post_count: 4, profile_names: [] }],
    top_posts: [mkPost()],
    ...(over.sprout_performance || {}),
  },
  ai_analysis: over.ai_analysis ?? {},
  data_counts: over.data_counts,
  ...(over.rest || {}),
});

let qc: QueryClient;
function mount() {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/clients/c1/reports/r1"]}>
        <Routes><Route path="/clients/:id/reports/:reportId" element={<ReportView />} /><Route path="/clients/:id/reports" element={<p>History page</p>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
async function settle() {
  await waitFor(() => {
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Loading (report|trends|recommendations)/);
  });
}
beforeEach(() => { f.staff = true; f.report = reportRow(baseData()); f.themes = []; f.themesHang = false; f.reportFail = false; f.reportReads = 0; f.eqs = []; f.previewCalls = []; f.titles = []; f.competitive = []; });
afterEach(() => { cleanup(); qc?.clear(); });

describe("R4: Delete from the report page", () => {
  it("leaves the person on the client's report history, not on a page that says the report is not available", async () => {
    mount(); await settle();
    fireEvent.click(screen.getByRole("button", { name: "Delete report" }));
    expect(await screen.findByText("History page")).toBeInTheDocument();
    expect(screen.queryByText("This report is not available")).toBeNull();
  });
});

describe("R2: an empty pillar card", () => {
  it("shows no pillars section when the analysis holds two empty lists and nothing recommended", async () => {
    f.report = reportRow(baseData({ ai_analysis: { sprout_performance_analysis: { pillar_alignment: { well_represented: [], underrepresented: [] } } } }));
    mount(); await settle();
    expect(document.body.textContent).not.toMatch(/0 pillars well represented/);
  });
  it("still shows the section when a list has an entry", async () => {
    f.report = reportRow(baseData({ ai_analysis: { sprout_performance_analysis: { pillar_alignment: { well_represented: ["Education"], underrepresented: [] } } } }));
    mount(); await settle();
    expect(screen.getByText("Education")).toBeInTheDocument();
  });
});

describe("R6: trend counts with nothing behind them", () => {
  const counts = { tiktok_trends: 12, instagram_trends: 7, total_recommendations: 0 };
  it("lists no TikTok or Instagram count when the report has no trends posts of its own", async () => {
    f.report = reportRow(baseData({ data_counts: counts }));
    mount(); await settle();
    expect(screen.queryByText("TikTok trends")).toBeNull();
    expect(screen.queryByText("Instagram trends")).toBeNull();
  });
  it("lists the count when the report has the posts", async () => {
    f.report = reportRow(baseData({ data_counts: counts, rest: { tiktok_trends: { posts: [{ url: "https://t.example/1", text: "t", views: 10 }] } } }));
    mount(); await settle();
    expect(screen.getAllByText("TikTok trends").length).toBeGreaterThan(0);
  });
});

describe("R1: a completed report with nothing for the Overview", () => {
  it("says so instead of showing a blank tab", async () => {
    f.report = reportRow({ sprout_performance: {}, ai_analysis: {} });
    mount(); await settle();
    expect(screen.getByText("This report has no figures, posts or insights to show yet.")).toBeInTheDocument();
  });
  it("hides the In this report card beside it, which would list zeros", async () => {
    f.report = reportRow({ sprout_performance: {}, ai_analysis: {}, data_counts: { total_recommendations: 0 } });
    mount(); await settle();
    expect(screen.getByText("This report has no figures, posts or insights to show yet.")).toBeInTheDocument();
    expect(screen.queryByText("In this report")).toBeNull();
  });
  it("says nothing of the kind for a report that has sections", async () => {
    mount(); await settle();
    expect(screen.queryByText("This report has no figures, posts or insights to show yet.")).toBeNull();
  });
});
