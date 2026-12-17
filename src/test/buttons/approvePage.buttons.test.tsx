/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on the client's approval page, pressed with a backend that never
// answers and with one that refuses: each press must show the person something
// at once, and say so when it is refused (CLAUDE.md, Buttons).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";

const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("sonner", () => ({ toast: Object.assign((t: any) => who.toasts.push(t), { success: (t: any) => who.toasts.push(t), error: (t: any) => who.toasts.push(t), warning: (t: any) => who.toasts.push(t), info: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});

import ApprovePage from "@/pages/ApprovePage";

const post = (key: string, over: any = {}) => ({
  key, date: "2026-12-21", time: "9:00 AM EST", platform: "Instagram", platformKey: "instagram", format: "Single image", isStory: false, textOnly: false,
  copy: `Copy of ${key}`, hashtags: [], cta: "", media: [{ url: `https://m/${key}.png`, kind: "image" }], stories: [], ...over,
});

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = { isLoading: false, isAuthenticated: false, isMoburstStaff: false, isClient: false };
  localStorage.clear();
  localStorage.setItem("approval-name:tok1", "Dana");
  who.b.functions["calendar-approval"] = (body: any) => (body?.action === "view" ? {
    ok: true,
    client: { name: "Kitcaster", logo_url: null, logo_background: null },
    link: { date_from: "2026-12-21", date_to: "2026-12-27", expires_at: "2027-01-19T00:00:00Z" },
    snapshot: { days: [{ date: "2026-12-21", label: "Monday, Dec 21", posts: [post("k1")] }], counts: { posts: 1, stories: 0 }, platforms: ["Instagram"] },
    entries: [],
  } : undefined);
});

describe("ApprovePage: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <ApprovePage />, "/approve/:token", "/approve/tok1");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(0);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
