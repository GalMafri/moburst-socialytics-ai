/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on AllReports, pressed with a backend that never answers (a paid or
// slow action in flight): each press must show a person something within 300ms
// (QA 6 Dec 2026, button audit).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("sonner", () => ({ toast: Object.assign((t: any) => who.toasts.push(t), { success: (t: any) => who.toasts.push(t), error: (t: any) => who.toasts.push(t), warning: (t: any) => who.toasts.push(t), info: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta, back }: any) => <main><div>{back}</div><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});
vi.mock("@/lib/nextRun", () => ({ useNextRun: () => ({ data: null }) }));
vi.mock("@/lib/strategyOnly", async (orig) => ({ ...(await orig<any>()), useStrategyOnlyClients: () => ({ isLoading: false, ids: new Set<string>(), has: () => false }) }));

import AllReports from "@/pages/AllReports";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  const acme = { id: "c1", name: "Acme", logo_url: null, design_brand_settings: null };
  who.b.tables.reports = [
    { id: "r1", client_id: "c1", status: "completed", created_at: "2026-11-02T09:00:00Z", date_range_start: "2026-10-01", date_range_end: "2026-10-31", gamma_url: "https://gamma.example/deck", clients: acme },
    { id: "r2", client_id: "c1", status: "running", created_at: "2026-12-01T09:00:00Z", date_range_start: "2026-11-01", date_range_end: "2026-11-30", gamma_url: null, clients: acme },
  ];
});

describe("AllReports: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <AllReports />, "/reports", "/reports");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(0);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
