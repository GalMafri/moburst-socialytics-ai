/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on CompetitiveReportHistory, pressed with a backend that never answers (a paid or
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
vi.mock("@/lib/nextRun", () => ({ useNextRun: () => ({ data: null }) }));
vi.mock("@/hooks/useRealtimeReport", () => ({ useRealtimeReports: () => {} }));
import CompetitiveReportHistory from "@/pages/CompetitiveReportHistory";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Acme" }];
  who.b.tables.competitive_reports = [
    { id: "cr1", client_id: "c1", status: "complete", created_at: "2026-11-02T09:00:00Z", date_range_start: "2026-10-01", date_range_end: "2026-10-31", duration_minutes: 9, gamma_url: null, report_data: { landscape: { name: "Socialytics - Acme - 1" }, period: { start: "2026-10-01", end: "2026-10-31" } } },
    { id: "cr2", client_id: "c1", status: "running", created_at: new Date().toISOString(), date_range_start: "2026-11-01", date_range_end: "2026-11-30", duration_minutes: null, gamma_url: null, report_data: null },
    { id: "cr3", client_id: "c1", status: "complete", created_at: "2026-09-02T09:00:00Z", date_range_start: "2026-08-01", date_range_end: "2026-08-31", duration_minutes: 8, gamma_url: null, report_data: { quality_check: { state: "needs_review", reasons: ["Verify source period"] } } },
  ];
});

describe("CompetitiveReportHistory: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <CompetitiveReportHistory />, "/clients/:id/competitive/reports", "/clients/c1/competitive/reports");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 3, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    // What this page's seed reaches (15 Dec 2026): a seed that stops showing its buttons fails here, not silently.
    expect(report.length).toBeGreaterThanOrEqual(12);
    expect(report.map((p) => p.label)).toEqual(expect.arrayContaining(["Competitor feed", "New analysis", "View", "Report actions"]));
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
