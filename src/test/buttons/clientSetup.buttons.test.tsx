/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on ClientSetup, pressed with a backend that never answers (a paid or
// slow action in flight): each press must show a person something within 300ms.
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

import ClientSetup from "@/pages/ClientSetup";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: 'c1', name: 'Bader Law', website_url: 'https://baderlaw.com', timezone: 'America/New_York', geo: 'US', language: 'en', primary_platforms: ['Instagram', 'Facebook'], content_pillars: [{ name: 'Injury law', description: 'Plain answers' }], social_keywords: ['car accident lawyer'], brand_identity: { primary_color: '#112233' }, brief_text: 'We help', media_backend: 'higgsfield', field_sources: {}, location: {}, archived_at: null }];
  who.b.tables.client_lifecycle_steps = [{ client_id: 'c1', step: 'brand', status: 'done', attempted_at: '2026-10-19T10:00:00Z', done_at: '2026-10-19T10:00:00Z' }];
  who.b.tables.sprout_profiles = [{ sprout_profile_id: 11, profile_name: 'Bader IG', network_type: 'fb_instagram_account', is_active: true }];
  who.b.readDelay = 150;
  who.b.functions['sprout-profiles'] = { profiles: [{ id: 11, name: 'Bader IG', native_name: 'baderlaw', network_type: 'fb_instagram_account' }] };
  const comp = (id: string, rank: number) => ({ id, set_id: 's1', client_id: 'c1', name: `Company ${id}`, website_url: `https://${id}.example`, rationale: 'Same buyers', similarity_score: 0.9, source: 'ai', is_selected: true, selected_rank: rank, profile_detection: { status: 'found', discovery_version: 2, checked_at: new Date().toISOString() } });
  who.b.tables.competitor_sets = [{ id: 's1', client_id: 'c1', status: 'confirmed', created_at: '2026-12-01', confirmed_at: '2026-12-01' }];
  who.b.tables.competitors = [comp('a', 1), comp('b', 2), comp('c', 3)];
  who.b.tables.competitor_handles = ['a', 'b', 'c'].map((id) => ({ id: `h-${id}`, competitor_id: id, platform: 'instagram', handle: id, profile_url: null, is_active: true, source: 'auto' }));
  who.b.tables.report_schedules = [{ id: 's1', client_id: 'c1', report_kind: 'social', is_active: true, next_run_at: '2026-12-07T07:15:00Z', last_result: null }];
});

describe("ClientSetup: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <ClientSetup />, "/clients/:id/setup", "/clients/c1/setup");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(6);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
