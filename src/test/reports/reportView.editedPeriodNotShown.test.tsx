/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-05: "Edit report" writes the period (date_range_start/end) and the presentation link (gamma_url)
// on the row. The report page shows what was saved: the edited period, and no presentation once its link is cleared.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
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

// The run stored October in its data; staff then corrected the report to November with Edit and cleared the deck link.
const edited = () => reportRow(
  baseData({ rest: { report_period: { current_month: { start: "2026-10-01", end: "2026-10-31" } }, gamma_url: "https://gamma.app/docs/old-deck" } }),
  { date_range_start: "2026-11-01", date_range_end: "2026-11-30", gamma_url: null },
);

beforeEach(() => { f.staff = true; f.competitive = []; f.report = edited(); });
afterEach(cleanup);

it("shows the period the report was edited to", async () => {
  mount(ReportView); await settle();
  expect(document.body.textContent).toMatch(/Nov 1, 2026 to Nov 30, 2026/);
});

it("shows no presentation once its link was cleared", async () => {
  mount(ReportView); await settle();
  expect(screen.queryByRole("button", { name: /Open presentation/ })).toBeNull();
});
