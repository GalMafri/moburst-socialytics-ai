/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on ClientCalendar, pressed with a backend that never answers (a paid or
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
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });

import ClientCalendar from "@/pages/ClientCalendar";

/** The owner's decision of 26 Nov 2026: a visual that does not come back leaves the post as it was and the button ready again, with no note on the page. */
/** The send dialog reads Sprout's profile list when it opens: a read of the dialog's own, not what the press sent. */
const READ = (c: { kind: string; name: string }) => c.kind === "function" && c.name === "sprout-profiles";
const QUIET = /^Regenerate visual$/;

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  const today = new Date().toISOString().slice(0, 10);
  who.b.tables.clients = [{ id: "c1", name: "Kitcaster", timezone: "UTC", archived_at: null, primary_platforms: ["LinkedIn"] }];
  const post = (i: number, platform: string) => ({ id: `p${i}`, post_key: `k${i}`, client_id: "c1", report_id: null, post_date: today, posting_time: "09:00", platform, format: "Single image", copy: `Copy for post ${i}`, hashtags: [], reasons: [], source: "plan", created_at: "2026-12-01T00:00:00Z" });
  who.b.tables.calendar_posts = [post(1, "LinkedIn"), post(2, "Instagram")];
  who.b.tables.sprout_profiles = [{ id: "sp1", client_id: "c1", sprout_profile_id: 1, profile_name: "LinkedIn", network_type: "linkedin", is_active: true }];
});

describe("ClientCalendar: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <ClientCalendar />, "/clients/:id/calendar", "/clients/c1/calendar");
    const report = await pressEvery(mount, probeOf(who as Who, READ), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(3);
    expect(silent(report, QUIET).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report, QUIET)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
