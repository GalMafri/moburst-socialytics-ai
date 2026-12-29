/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on ReportView, pressed with a backend that never answers (a paid or
// slow action in flight) and with one that refuses: each press must show a person
// something within 300ms, and say so when it is refused (QA 15 Dec 2026, a page
// with buttons gets one of these).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("sonner", () => ({ toast: Object.assign((t: any) => who.toasts.push(t), { success: (t: any) => who.toasts.push(t), error: (t: any) => who.toasts.push(t), warning: (t: any) => who.toasts.push(t), info: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta, back, nav }: any) => <main><div>{back}</div><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{nav}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("@/hooks/useRealtimeReport", () => ({ useRealtimeReports: () => {} }));
vi.mock("@/hooks/useTrackView", () => ({ useTrackView: () => {} }));
vi.mock("@/lib/nextRun", () => ({ useNextRun: () => ({ data: null }) }));
vi.mock("@/components/competitive/PostVisual", () => ({ usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, postType: () => null }));
vi.mock("@/components/reports/ExportPdfButton", () => ({ ExportPdfButton: () => null }));
vi.mock("@/components/reports/ReportDecks", () => ({ ReportDecks: () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ CompetitiveSnapshot: () => null }));
vi.mock("@/components/calendar/NewPostDialog", () => ({ NewPostDialog: () => null }));
import ReportView from "@/pages/ReportView";

const change = (previous: number, current: number) => ({ previous, current, percent: previous > 0 ? ((current - previous) / previous) * 100 : null });
const post = (n: string, impressions: number) => ({
  permalink: `https://example.com/p/${n}`, url: `https://example.com/p/${n}`, text: `A post ${n}`, network_type: "LINKEDIN", platform: "LINKEDIN", platform_display: "LinkedIn",
  impressions, reactions: 50, comments: 5, shares: 2, engagements: 57, posted_at: "2026-10-12T10:00:00Z",
});

/** The owner's decision of 26 Nov 2026: a deck request that does not go through leaves the button ready for another press, with no note on the page. */
const QUIET = /^Google Slides deck$/;

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.functions["google-auth"] = (body: any) => (body?.action === "status" ? { ready: true, connected: true } : undefined);
  who.b.tables.report_slides = [];
  who.b.tables.clients = [{ id: "c1", name: "Bench Co", timezone: "UTC" }];
  who.b.tables.reports = [{
    id: "r1", client_id: "c1", status: "completed", report_type: "monthly", created_at: "2026-11-01T08:00:00Z", date_range_start: "2026-10-01", date_range_end: "2026-10-31", gamma_url: "https://gamma.example/deck",
    clients: { id: "c1", name: "Bench Co", timezone: "UTC" },
    report_data: {
      sprout_performance: {
        month_comparison: {
          changes: { impressions: change(10000, 14000), reactions: change(500, 520), comments: change(1, 0), shares: change(1, 19) },
          current_month: { impressions: 14000, reactions: 520, comments: 0, shares: 19 },
          previous_month: { impressions: 10000, reactions: 500, comments: 1, shares: 1 },
        },
        platform_breakdown: [{ network: "LINKEDIN", current: { impressions: 14000, reactions: 520 }, previous: null, changes: null, post_count: 4, profile_names: [] }],
        top_posts: [post("1", 1000), post("2", 400)],
      },
      ai_analysis: { sprout_performance_analysis: { pillar_alignment: { well_represented: ["Education"], underrepresented: ["Culture"] } } },
      data_counts: { total_recommendations: 0 },
    },
  }];
  who.b.tables.competitive_reports = [];
  who.b.tables.report_insights = [];
  who.b.tables.competitive_insight_feedback = [];
  who.b.rpcs = { trend_themes_in_range: { collected: true, themes: [] } };
});

describe("ReportView: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <ReportView />, "/clients/:id/reports/:reportId", "/clients/c1/reports/r1");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    // What this page's seed reaches (15 Dec 2026): a seed that stops showing its buttons fails here, not silently.
    expect(report.length).toBeGreaterThanOrEqual(6);
    expect(report.map((p) => p.label)).toEqual(expect.arrayContaining(["Open presentation", "Google Slides deck", "Report actions"]));
    expect(silent(report, QUIET).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report, QUIET)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
