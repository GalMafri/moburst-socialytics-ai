/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-07: the "At a glance" tiles write a figure as the platform card and bars on the same page do
// (compactNumber): 1,969,952 reads 1.97M everywhere, and 999,960 never reads "1000.0K".
import { afterEach, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { baseData, change, mount, reportRow, settle, type Fixture } from "./reportViewHarness";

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

afterEach(cleanup);

it("the impressions tile and the platform card write the same figure", async () => {
  f.report = reportRow(baseData({ sprout_performance: {
    month_comparison: { changes: { impressions: change(1_500_000, 1_969_952), reactions: change(900, 999_960) }, current_month: { impressions: 1_969_952, reactions: 999_960 }, previous_month: { impressions: 1_500_000, reactions: 900 } },
    platform_breakdown: [{ network: "LINKEDIN", current: { impressions: 1_969_952, reactions: 999_960 }, previous: null, changes: null, post_count: 4, profile_names: [] }],
  } }));
  mount(ReportView); await settle();
  const text = document.body.textContent ?? "";
  expect(text).toMatch(/1\.97M/); // the platform card (compactNumber)
  expect(text).not.toMatch(/2\.0M/); // the tile must not round the same impressions to 2.0M
  expect(text).not.toMatch(/1000\.0K/);
});
