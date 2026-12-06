/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on CompetitorReview, pressed with a backend that never answers (a paid or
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
vi.mock("@/lib/telemetry", () => ({ track: vi.fn() }));

import CompetitorReview from "@/pages/CompetitorReview";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  const comp = (id: string, extra: any = {}) => ({ id, set_id: "s1", client_id: "c1", name: `Company ${id}`, website_url: `https://${id}.example`, rationale: "Same buyers", similarity_score: 0.9, source: "ai", is_selected: false, selected_rank: null, profile_detection: { status: "found", discovery_version: 2, checked_at: new Date().toISOString() }, ...extra });
  who.b.tables.clients = [{ id: "c1", name: "Client" }];
  who.b.tables.competitor_sets = [{ id: "s1", client_id: "c1", status: "draft", created_at: "2026-12-01" }];
  who.b.tables.competitors = [comp("a", { is_selected: true, selected_rank: 1 }), comp("b"), comp("c"), comp("d")];
  who.b.tables.competitor_handles = ["a", "b", "c", "d"].map((id) => ({ id: `h-${id}`, competitor_id: id, platform: "instagram", handle: id, profile_url: null, is_active: true, source: "auto" }));
});

describe("CompetitorReview: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <CompetitorReview />, "/clients/:id/competitive", "/clients/c1/competitive");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(6);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
