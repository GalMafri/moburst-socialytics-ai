/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on the design status bar, pressed with a backend that never answers and with one that refuses:
// each press must show a person something within 300ms (31 Dec 2026).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";

const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});
import { DesignStatusBar } from "@/components/design-status/DesignStatusBar";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const request = (id: string, over: any = {}) => ({
  id, client_id: "c1", calendar_post_key: `post:${id}`, platform: "instagram", post_copy: `Copy of ${id}`, status: "preparing", stage: "designing", kind: "single",
  options_wanted: 1, options_ready: 0, requested_by: "u-staff", batch_id: null, error: null, end_reason: null, created_at: ago(3), started_at: ago(3), updated_at: ago(1), ended_at: null, ...over,
});

beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Acme" }];
  who.b.tables.design_requests = [request("a"), request("b", { status: "ready", stage: "ready", options_ready: 1, ended_at: ago(1) })];
  who.b.tables.calendar_posts = [{ id: "p-a", client_id: "c1", post_key: "post:a", post_date: "2027-01-06" }];
});

describe("DesignStatusBar: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press (backend: %s)", async (mode) => {
    who.b.hang = mode === "hang"; who.b.fail = mode === "fail";
    const page = mountPage(who as Who, <DesignStatusBar />, "/reports", "/reports");
    // Each press starts from the open bar: closing or hiding it is remembered in the browser.
    const mount = () => { localStorage.clear(); localStorage.setItem("socialytics.design-status.open", "true"); page(); };
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 1, mode });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    // The bar itself, Hide, and Open on each of the two designs.
    expect(report.length).toBeGreaterThanOrEqual(4);
    expect(report.map((p) => p.label)).toEqual(expect.arrayContaining(["Hide until the next design"]));
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
