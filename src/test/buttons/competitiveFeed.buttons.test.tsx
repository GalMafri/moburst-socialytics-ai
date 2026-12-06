/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on CompetitiveFeed, pressed with a backend that never answers (a paid or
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
vi.mock("@/components/competitive/PostVisual", async () => {
  const platform = await import("@/lib/platform");
  return { usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, normalizePlatform: platform.normalizePlatform, platformLabel: platform.platformLabel };
});
vi.mock("@/lib/openTopics", () => ({ fetchOpenTopics: async () => [] }));

import CompetitiveFeed from "@/pages/CompetitiveFeed";

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Moburst", timezone: "America/New_York", primary_platforms: ["instagram"] }];
  const post = (i: number) => ({ companyId: "2", companyName: "Peer", channel: "instagram", type: "photo", message: `A post ${i}`, publishedAt: "2026-11-10", postLink: `https://example.com/${i}`, engagementTotal: 10 + i });
  who.b.tables.rivaliq_snapshots = [{ id: "snap", client_id: "c1", fetched_at: "2026-11-12T08:00:00Z", landscape_id: "ls", payload: { window: { start: "2026-11-05", end: "2026-11-11" }, socialPosts: [1, 2, 3].map(post) } }];
});

describe("CompetitiveFeed: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <CompetitiveFeed />, "/clients/:id/competitive/feed", "/clients/c1/competitive/feed");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(1);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
