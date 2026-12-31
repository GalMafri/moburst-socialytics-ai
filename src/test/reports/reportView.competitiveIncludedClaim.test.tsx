/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-03: the report page shows the competitive analysis the report was built with, never the
// client's newest one at viewing time. A report built before the client's first analysis says nothing about one
// ("Latest competitive analysis included", "Against the field", the endorsed gaps) once one lands later.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

beforeEach(() => { f.staff = true; f.competitive = []; });
afterEach(cleanup);

it("does not say a competitive analysis made after the report was included in it", async () => {
  // The November report was made on 7 Dec with no competitive analysis (none existed: no competitive_takeaways).
  f.report = reportRow(baseData(), { created_at: "2026-12-07T07:20:00Z", date_range_start: "2026-11-01", date_range_end: "2026-11-30" });
  // The client's first ready analysis lands on 10 Dec.
  f.competitive = [{ id: "first-analysis", created_at: "2026-12-10T09:00:00Z", report_data: { aggregates: { companies: [{ company_id: "own", name: "Bench Co", is_client: true, post_count: 4, cadence_per_week: 1.5 }] } } }];
  mount(ReportView); await settle();
  await new Promise((r) => setTimeout(r, 50));
  expect(document.body.textContent).not.toMatch(/Against the field/);
});

it("shows the analysis the run recorded on the report, and none when it recorded none", async () => {
  const ready = (id: string, created_at: string) => ({ id, created_at, report_data: { aggregates: { companies: [{ company_id: "own", name: "Bench Co", is_client: true, post_count: 4, cadence_per_week: 1.5 }] } } });
  f.competitive = [ready("newer", "2026-12-10T09:00:00Z"), ready("used", "2026-12-06T09:00:00Z")];
  f.report = reportRow(baseData({ rest: { competitive_report_id: "used" } }), { created_at: "2026-12-07T07:20:00Z" });
  mount(ReportView); await settle();
  await new Promise((r) => setTimeout(r, 50));
  expect(document.body.textContent).toMatch(/Against the field/);
  cleanup();
  f.report = reportRow(baseData({ rest: { competitive_report_id: null } }), { created_at: "2026-12-07T07:20:00Z" });
  mount(ReportView); await settle();
  await new Promise((r) => setTimeout(r, 50));
  expect(document.body.textContent).not.toMatch(/Against the field/);
});

it("an older report with nothing recorded reads the analysis made by the time it was", async () => {
  f.competitive = [{ id: "before", created_at: "2026-11-06T09:00:00Z", report_data: { aggregates: { companies: [{ company_id: "own", name: "Bench Co", is_client: true, post_count: 4, cadence_per_week: 1.5 }] } } }];
  f.report = reportRow(baseData(), { created_at: "2026-11-07T07:20:00Z" });
  mount(ReportView); await settle();
  await new Promise((r) => setTimeout(r, 50));
  expect(document.body.textContent).toMatch(/Against the field/);
});
