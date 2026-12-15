/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on CompetitiveRun, pressed with a backend that never answers (a paid or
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
import CompetitiveRun from "@/pages/CompetitiveRun";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Acme", social_keywords: ["test"], timezone: "UTC" }];
  who.b.tables.sprout_profiles = [{ id: "p1", client_id: "c1" }];
  who.b.tables.competitor_sets = [{ id: "s1", client_id: "c1", status: "confirmed", created_at: "2026-09-01T00:00:00Z", confirmed_at: "2026-09-01T00:00:00Z", confirmed_by: null, rivaliq_landscape_id: "612909", tracked_since: "2026-09-02T00:00:00Z" }];
  who.b.tables.social_profiles = [
    { client_id: "c1", competitor_id: null, platform: "instagram", handle: "acme", active: true, confirmed: true, last_read_at: "2026-09-16T06:00:00Z", last_read_status: "done" },
    { client_id: "c1", competitor_id: "0", platform: "instagram", handle: "one", active: true, confirmed: true, last_read_at: "2026-09-16T06:00:00Z", last_read_status: "done" },
  ];
  who.b.tables.competitors = ["One", "Two", "Three"].map((name, i) => ({ id: String(i), client_id: "c1", name, selected_rank: i + 1, competitor_handles: [{ is_active: true, source: "rivaliq", detection_confidence: 0.9 }] }));
  who.b.tables.reports = [];
  who.b.tables.competitive_reports = [{ id: "cr1", client_id: "c1", status: "complete", created_at: "2026-08-02T09:00:00Z", date_range_start: "2026-07-01", date_range_end: "2026-07-31" }];
  who.b.rpcs = { report_run_request: [] };
});

describe("CompetitiveRun: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <CompetitiveRun />, "/clients/:id/competitive/run", "/clients/c1/competitive/run");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    // What this page's seed reaches (15 Dec 2026): a seed that stops showing its buttons fails here, not silently.
    expect(report.length).toBeGreaterThanOrEqual(8);
    expect(report.map((p) => p.label)).toEqual(expect.arrayContaining(["Run competitive analysis", "Last 30 days"]));
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
