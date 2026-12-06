/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on ClientStrategy, pressed with a backend that never answers (a paid or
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
const fig = (platform: string, over: Record<string, unknown> = {}) => ({ platform, basis: "public", posts: 31, posts_per_week: 2.41, median_engagement: 42, rate: null, rate_kind: null, followers: 1800, ...over });
const STRATEGY: any = {
  client_id: "c1", shape: 2, written_at: "2026-11-03T10:00:00Z", sources: ["brief", "website", "posts"],
  pillars: [{ name: "Beer League Truths", share: 50 }, { name: "Captain Life", share: 50 }],
  platforms: [
    { platform: "Instagram", key: "instagram", state: "posting", handle: "paythepyper", reason: null, cadence: { per_week: 2.4, source: "published_8w" }, figures: fig("Instagram", { basis: "measured", rate: 0.031, rate_kind: "impression" }), competitors: [] },
    { platform: "TikTok", key: "tiktok", state: "new", handle: null, reason: null, cadence: { per_week: 3, source: "competitors" }, figures: fig("TikTok", { basis: "none", posts: 0, posts_per_week: 0, median_engagement: null, followers: null }), competitors: [] },
    { platform: "YouTube", key: "youtube", state: "not_now", handle: null, reason: "Long video is costly to make.", cadence: null, figures: null, competitors: [] },
  ],
  sections: {
    goals: { items: [{ title: "Grow engagement per post on Instagram", why: "Carousels beat the usual 2.7x.", platform: "Instagram", metric: "median_engagement", direction: "above", baseline: 42, by: "2027-02-01" }] },
    audience: { who: "Rec league captains who run the money.", wants: ["Less chasing", "Fair splits", "Time back"], where: ["Instagram", "TikTok"] },
    positioning: { statement: "The one app built around the captain's week.", points: [{ vs: "BenchApp", point: "BenchApp posts memes; we post checklists." }] },
    "pillar:Beer League Truths": { purpose: "Make captains laugh.", formats: ["carousel", "reel"], planned_share: 60, ideas: [{ hook: "Lo que nadie dice", format: "reel" }] },
    "pillar:Captain Life": { purpose: "Save captains time.", formats: ["carousel"], planned_share: 40, ideas: [{ hook: "Tu checklist", format: "carousel" }] },
    "platform:instagram:posting": { role: "Our home base.", post: ["Checklists", "League truths", "Reminders"], worked: [], checks: { day_30: "x", day_90: "y" } },
    "platform:tiktok:new": { role: "Reach new captains.", post: ["POV skits", "Quick tips", "Replies"], worked: [], first_30: ["Set up the account", "Three skits", "Reply videos", "Review"], checks: { day_30: "Views", day_90: "Follows" } },
    not_now: { items: [{ platform: "YouTube", reason: "Long video is costly to make." }] },
    avoid: { items: [{ pattern: "Office photos with no captain in them", source: "posts" }] },
  },
};

import ClientStrategy from "@/pages/ClientStrategy";

/** The owner's decision of 26 Nov 2026: a deck request that does not go through leaves the button ready for another press, with no note on the page. */
const QUIET = /^Google Slides deck$/;

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Pay The Pyper", logo_url: null, hub_company_name: null }];
  who.b.functions["google-auth"] = (body: any) => (body?.action === "status" ? { ready: true, connected: true, account_email: "ai@moburst.com", connected_at: "2026-11-01T00:00:00Z" } : undefined);
  who.b.tables.content_strategies = [STRATEGY];
});

describe("ClientStrategy: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <ClientStrategy />, "/clients/:id/strategy", "/clients/c1/strategy");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(3);
    expect(silent(report, QUIET).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report, QUIET)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
