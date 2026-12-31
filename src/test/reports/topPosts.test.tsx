/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// The report Top posts section reads the per-platform lists too, so every connected network with posts has its filter (REPORTS-03).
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
vi.mock("@/components/reports/ReportActions", () => ({ ReportActions: () => null }));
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
        <Routes><Route path="/clients/:id/reports/:reportId" element={<ReportView />} /></Routes>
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
beforeEach(() => { f.staff = false; f.report = reportRow(baseData()); f.themes = []; f.themesHang = false; f.reportFail = false; f.reportReads = 0; f.eqs = []; f.previewCalls = []; f.titles = []; f.competitive = []; });
afterEach(() => { cleanup(); qc?.clear(); vi.useRealTimers(); });

const li = (n: number, over: Record<string, unknown> = {}) => mkPost({ permalink: `https://www.linkedin.com/posts/${n}`, url: `https://www.linkedin.com/posts/${n}`, text: `LinkedIn post ${n}`, engagements: 500 - n, reactions: 400 - n, impressions: 9000 - n * 10, ...over });
const fb = (n: number) => mkPost({ permalink: `https://www.facebook.com/p/${n}`, url: `https://www.facebook.com/p/${n}`, text: `Facebook post ${n}`, network_type: "FACEBOOK", platform: "FACEBOOK", platform_display: "Facebook", engagements: 40 - n, reactions: 30, impressions: 300 - n });

describe("report top posts per network", () => {
  it("shows the Facebook filter and lists those posts when the top ten are all LinkedIn", async () => {
    f.report = reportRow(baseData({
      sprout_performance: { top_posts: Array.from({ length: 10 }, (_, i) => li(i + 1)), top_posts_by_platform: { LinkedIn: [li(1), li(2)], Facebook: [fb(1), fb(2), fb(3)] } },
    }));
    mount(); await settle();
    const filter = await screen.findByRole("button", { name: "Facebook" });
    fireEvent.click(filter);
    expect(await screen.findAllByText("Facebook post 1")).not.toHaveLength(0);
    expect(screen.queryByText("LinkedIn post 1")).not.toBeInTheDocument();
  });

  it("lists a post once, by impressions and by engagement, when it is in both stored lists", async () => {
    f.report = reportRow(baseData({ sprout_performance: { top_posts: [li(1), li(2)], top_posts_by_platform: { LinkedIn: [li(1), li(2)] } } }));
    mount(); await settle();
    expect(screen.getAllByText("LinkedIn post 1")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "By engagement" }));
    expect(screen.getByRole("heading", { name: "Top posts by engagement" })).toBeInTheDocument();
    expect(screen.getAllByText("LinkedIn post 1")).toHaveLength(1);
  });

  it("opens a report stored with only the flat list", async () => {
    f.report = reportRow(baseData({ sprout_performance: { top_posts: [li(1), fb(1)] } }));
    mount(); await settle();
    expect(await screen.findByRole("button", { name: "Facebook" })).toBeInTheDocument();
  });

  it("shows the section for a report whose flat list is empty but whose per-platform lists are not", async () => {
    f.report = reportRow(baseData({ sprout_performance: { top_posts: [], top_posts_by_platform: { Facebook: [fb(1)] } } }));
    mount(); await settle();
    expect(screen.getAllByText("Facebook post 1").length).toBeGreaterThan(0);
  });

  // Pay The Pyper, Nov 2026: Facebook's best post by impressions (a video, 266 impressions, no engagements) was stored
  // only in the per-network impressions list, so "Top posts by impressions" led with a 217-impression Instagram post.
  it("ranks by impressions with the per-network impressions lists too", async () => {
    const video = mkPost({ permalink: "https://www.facebook.com/p/video", url: "https://www.facebook.com/p/video", text: "Facebook video", network_type: "FACEBOOK", platform: "FACEBOOK", platform_display: "Facebook", impressions: 266, reactions: 0, comments: 0, shares: 0, engagements: 0 });
    const ig = mkPost({ permalink: "https://www.instagram.com/p/sub", url: "https://www.instagram.com/p/sub", text: "Instagram sub post", network_type: "INSTAGRAM", platform: "INSTAGRAM", platform_display: "Instagram", impressions: 217, reactions: 3, engagements: 3 });
    const small = mkPost({ permalink: "https://www.facebook.com/p/small", url: "https://www.facebook.com/p/small", text: "Facebook small post", network_type: "FACEBOOK", platform: "FACEBOOK", platform_display: "Facebook", impressions: 11, reactions: 2, engagements: 2 });
    f.report = reportRow(baseData({
      sprout_performance: { top_posts: [ig, small], top_posts_by_platform: { Instagram: [ig], Facebook: [small] }, top_posts_by_platform_impressions: { Instagram: [ig], Facebook: [video, small] } },
    }));
    mount(); await settle();
    expect(document.body.textContent).toContain("The best post reached 266 impressions on Facebook");
    const heading = screen.getByText("Top posts by impressions");
    const block = heading.parentElement!;
    expect(within(block).getAllByText(/Facebook video|Instagram sub post/)[0]).toHaveTextContent("Facebook video");
  });

  // Lital, 31 Dec 2026: the same posts were listed twice, once by impressions and once by engagement.
  it("is one list, ranked again by engagement on request", async () => {
    const seen = mkPost({ permalink: "https://www.facebook.com/p/seen", url: "https://www.facebook.com/p/seen", text: "Seen by many", network_type: "FACEBOOK", platform: "FACEBOOK", platform_display: "Facebook", impressions: 900, reactions: 1, comments: 0, shares: 0, engagements: 1 });
    const liked = mkPost({ permalink: "https://www.facebook.com/p/liked", url: "https://www.facebook.com/p/liked", text: "Liked by many", network_type: "FACEBOOK", platform: "FACEBOOK", platform_display: "Facebook", impressions: 100, reactions: 40, comments: 0, shares: 0, engagements: 40 });
    f.report = reportRow(baseData({ sprout_performance: { top_posts: [seen, liked] } }));
    mount(); await settle();
    const order = () => screen.getAllByText(/^(Seen|Liked) by many$/).map((e) => e.textContent);
    expect(order()).toEqual(["Seen by many", "Liked by many"]);
    fireEvent.click(screen.getByRole("button", { name: "By engagement" }));
    expect(order()).toEqual(["Liked by many", "Seen by many"]);
  });
});
