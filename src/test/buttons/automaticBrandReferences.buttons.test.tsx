/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on the Brand references card of Client setup (Check posts now, Keep, Leave out),
// pressed with a backend that never answers and one that refuses: each press shows a person
// something within 300ms, and a refused one says so.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("sonner", () => ({ toast: Object.assign((t: any) => who.toasts.push(t), { success: (t: any) => who.toasts.push(t), error: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});

import { AutomaticBrandReferences } from "@/components/onboarding/AutomaticBrandReferences";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{
    id: "c1", design_references: [], social_voice: null,
    design_style_synthesis: { synthesized_at: "2026-12-09T07:18:02Z", source_count: 9, reference_pipeline_version: 2 },
    harvested_design_references: [
      { path: "c1/ig-1.jpg", platform: "Instagram", posted_at: "2026-12-01T15:00:00Z", source_url: "https://x/1" },
      { path: "c1/li-1.jpg", platform: "LinkedIn", posted_at: "2026-11-28T15:00:00Z", source_url: "https://x/2" },
    ],
  }];
  who.b.tables.client_lifecycle_steps = [{ client_id: "c1", step: "design_refs", status: "done", done_at: "2026-12-09T07:18:02Z", attempted_at: "2026-12-09T07:18:02Z", result: {} }];
  who.b.tables.design_reference_choices = [];
});

describe("Brand references: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <AutomaticBrandReferences clientId="c1" savedVersion={0} onReady={() => undefined} />, "/clients/:id/setup", "/clients/c1/setup");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 1, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.map((p) => p.label)).toContain("Check posts now");
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 300_000);
});
