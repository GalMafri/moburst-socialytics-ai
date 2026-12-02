/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-06 and L3: the report page shows the monthly report's prose with no data vendor named and no
// sentence about the team's review of competitive gaps ("No gaps were endorsed this period, so recommendations
// address all three suggested plays"), in every part it reads, for staff and clients alike (staff print the PDF).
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

afterEach(cleanup);

it("reads clean in the summary, the highlights, where to act next and the top content", async () => {
  f.report = reportRow(baseData({ ai_analysis: {
    sprout_performance_analysis: {
      month_over_month_summary: "Sprout data shows reach grew on Reels. Reels carried the month.",
      key_insights: ["Reels lead engagement: they took 60% of it."],
      top_performing_content: ["Sprout shows the carousel on hiring led: 3 of 5 top posts."],
      pillar_alignment: { well_represented: [], underrepresented: [], recommendations: ["No gaps were endorsed this period, so recommendations address all three suggested plays. Post two Reels a week: track saves."] },
    },
    competitive_takeaways: ["RivalIQ shows Reyes Law posts 4.7 a week against your 2.8."],
  } }));
  mount(ReportView); await settle();
  const text = document.body.textContent ?? "";
  expect(text).toMatch(/Post two Reels a week/);
  expect(text).toMatch(/carousel on hiring led/);
  expect(text).not.toMatch(/Sprout|RivalIQ/);
  expect(text).not.toMatch(/endorsed|suggested plays/i);
});
