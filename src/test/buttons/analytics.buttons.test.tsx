/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on Analytics, pressed with a backend that never answers (a paid or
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
vi.mock("@/lib/nextRun", () => ({ useNextRun: () => ({ data: null }) }));
vi.mock("@/components/competitive/PostVisual", () => ({ usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, postType: () => null }));
vi.mock("@/components/reports/ExportPdfButton", () => ({ ExportPdfButton: () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ CompetitiveSnapshot: () => null }));
import Analytics from "@/pages/Analytics";


beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Bench Co", timezone: "UTC" }];
  // Periods counted back from today, so the default 30-day window holds a report whatever day this runs.
  const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  who.b.tables.reports = [
    { id: "r1", client_id: "c1", status: "completed", created_at: `${day(40)}T07:20:00Z`, date_range_start: day(70), date_range_end: day(41), report_data: { ai_analysis: { summary_only: true } } },
    { id: "r2", client_id: "c1", status: "completed", created_at: `${day(10)}T07:20:00Z`, date_range_start: day(40), date_range_end: day(11), report_data: { ai_analysis: { summary_only: true } } },
  ];
  who.b.tables.sprout_profiles = [{ id: "p1", client_id: "c1", profile_name: "Bench Facebook", native_name: "Bench", network_type: "facebook", is_active: true }];
  who.b.tables.report_insights = [];
  who.b.tables.competitive_reports = [];
  who.b.rpcs = { trend_themes_in_range: { collected: true, themes: [] } };
  // The live Sprout read a window is answered from: a read the page needs to draw itself, not something a press sent.
  who.b.functions = {
    "sprout-analytics": {
      profiles: [],
      totals: { impressions: 900, reactions: 19, post_link_clicks: 7, video_views: 50, comments: 0, shares: 0 },
      changes: { reactions: { previous: 1, current: 19, percent: 1800 } },
      previous_range: { start: "2026-01-01", end: "2026-01-02", days: 2 },
      by_profile: [{ profile_id: "1", name: "Bench Facebook", network: "facebook", impressions: 900, reactions: 10, video_views: 5 }],
      top_posts: [{ permalink: "https://www.facebook.com/1/posts/1", text: "A post", impressions: 900, reach: 5000, network_type: "facebook", thumbnail_url: null, media_type: "image" }],
    },
    "post-preview": { previews: {} },
  };
});

describe("Analytics: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <Analytics />, "/clients/:id/analytics", "/clients/c1/analytics");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    // What this page's seed reaches (15 Dec 2026): a seed that stops showing its buttons fails here, not silently.
    expect(report.length).toBeGreaterThanOrEqual(12);
    expect(report.map((p) => p.label)).toEqual(expect.arrayContaining(["Last 30 days", "Trends"]));
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
