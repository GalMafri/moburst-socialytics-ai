/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 10 Dec 2026 (BetterBee): the monthly report's figures are the organic figures of the posts published in the
// period (pipelines/social/nodes.ts), and each platform shows its followers from Sprout. The note under the
// charts says what the figures are; a report made before keeps its own note.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { baseData, mount, reportRow, settle, type Fixture } from "./reportViewHarness";

const f = vi.hoisted(() => ({ staff: true, report: null as any, competitive: [] as any[] }) as Fixture);
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: f.staff, isClient: !f.staff, canRunAnalysis: f.staff, canDelete: false }) }));
vi.mock("@/hooks/useRealtimeReport", () => ({ useRealtimeReports: () => {} }));
vi.mock("@/hooks/useTrackView", () => ({ useTrackView: () => {} }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("@/hooks/useInsightFeedback", () => ({ useInsightFeedback: () => ({ verdictFor: () => null }) }));
vi.mock("@/components/competitive/PostVisual", () => ({ usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, postType: () => null }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/reports/ReportActions", () => ({ ReportActions: () => null }));
vi.mock("@/components/reports/ExportPdfButton", () => ({ ExportPdfButton: () => null }));
vi.mock("@/components/reports/ReportDecks", () => ({ ReportDecks: () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ CompetitiveSnapshot: () => null }));
vi.mock("@/components/calendar/NewPostDialog", () => ({ NewPostDialog: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { fakeSupabase } = await import("./reportViewHarness");
  return { supabase: fakeSupabase(f) };
});
import ReportView from "@/pages/ReportView";


const platform = (over: Record<string, any> = {}) => ({ network: "Instagram", current: { impressions: 773, reactions: 37, comments: 0, shares: 1, engagements: 40 }, previous: null, changes: null, post_count: 9, profile_names: ["betterbee.ai"], ...over });

it("shows each platform's followers and their change over the period", async () => {
  f.report = reportRow(baseData({ sprout_performance: { metric_scope: "posts_published_organic", platform_breakdown: [platform({ followers: { current: 95, previous: 57 } })] } }));
  mount(ReportView); await settle();
  const text = document.body.textContent ?? "";
  expect(text).toMatch(/95 followers/);
  expect(text).toMatch(/\+38/);
});

it("says the figures are the organic figures of the period's posts", async () => {
  f.report = reportRow(baseData({ sprout_performance: { metric_scope: "posts_published_organic", platform_breakdown: [platform()] } }));
  mount(ReportView); await settle();
  const text = document.body.textContent ?? "";
  expect(text).toMatch(/posts published in the reporting period/);
  expect(text).not.toMatch(/Profile figures cover the selected reporting period/);
  expect(text).not.toMatch(/followers/);
});

it("keeps the note of a report made before the change", async () => {
  f.report = reportRow(baseData({ sprout_performance: { metric_scope: "reporting_period", platform_breakdown: [platform()] } }));
  mount(ReportView); await settle();
  expect(document.body.textContent ?? "").toMatch(/Profile figures cover the selected reporting period/);
});
