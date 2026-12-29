/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on CompetitiveReportView, pressed with a backend that never answers (a paid or
// slow action in flight) and with one that refuses: each press must show a person
// something within 300ms, and say so when it is refused (QA 15 Dec 2026, a page
// with buttons gets one of these).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";
import { BADER_REPORT } from "../competitive/fixtures/bader20260930";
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
vi.mock("@/components/competitive/PostVisual", () => ({ usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, normalizePlatform: (x: string) => x, platformLabel: (x: string) => x, postType: () => null }));
vi.mock("@/components/reports/ExportPdfButton", () => ({ ExportPdfButton: () => null }));
import CompetitiveReportView from "@/pages/CompetitiveReportView";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.functions["google-auth"] = (body: any) => (body?.action === "status" ? { ready: true, connected: true } : undefined);
  who.b.tables.report_slides = [];
  who.b.tables.clients = [{ id: "c1", name: "Bader Law" }];
  who.b.tables.competitive_reports = [
    { id: "cr1", client_id: "c1", status: "complete", created_at: "2026-10-07T09:00:00Z", date_range_start: "2026-09-01", date_range_end: "2026-09-30", duration_minutes: 12, gamma_url: null, report_data: BADER_REPORT },
    { id: "cr0", client_id: "c1", status: "complete", created_at: "2026-09-07T09:00:00Z", date_range_start: "2026-08-01", date_range_end: "2026-08-31", duration_minutes: 12, gamma_url: null, report_data: BADER_REPORT },
  ];
  who.b.tables.report_insights = [];
  who.b.tables.competitive_insight_feedback = [];
  who.b.tables.competitive_learnings = [{ id: "l1", client_id: "c1", kind: "avoid", text: "Giveaways", created_at: "2026-10-01T00:00:00Z" }];
});

describe("CompetitiveReportView: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <CompetitiveReportView />, "/clients/:id/competitive/reports/:reportId", "/clients/c1/competitive/reports/cr1");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    // What this page's seed reaches (15 Dec 2026): a seed that stops showing its buttons fails here, not silently.
    expect(report.length).toBeGreaterThanOrEqual(30);
    expect(report.map((p) => p.label)).toEqual(expect.arrayContaining(["Implement", "Delete", "Google Slides deck"]));
    // The "Compared with" company names jump to that company's card: the page scrolls, which the harness cannot see.
    expect(silent(report, /^(TopDog Law|Morgan & Morgan P\.A\.|Reyes Law|Google Slides deck)$/).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report, /^Google Slides deck$/)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
