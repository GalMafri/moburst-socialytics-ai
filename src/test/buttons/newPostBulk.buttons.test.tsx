/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// The New post dialog's own buttons, several posts at once, pressed with a backend that never
// answers (the paid writing in flight) and one that refuses: each press shows a person something.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("sonner", () => ({ toast: Object.assign((t: any) => who.toasts.push(t), { success: (t: any) => who.toasts.push(t), error: (t: any) => who.toasts.push(t), warning: (t: any) => who.toasts.push(t), info: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});

import { NewPostDialog } from "@/components/calendar/NewPostDialog";

beforeEach(() => { who.b = backend(); who.toasts = []; who.auth = staffAuth; who.b.tables.calendar_posts = []; });

describe("New post, several at once: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const mount = mountPage(who as Who, <NewPostDialog clientId="c1" platforms={["Instagram", "LinkedIn"]} defaultDate="2026-12-21" />, "/", "/");
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 3, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.some((p) => p.path.some((k) => /Several posts/.test(k)))).toBe(true);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
