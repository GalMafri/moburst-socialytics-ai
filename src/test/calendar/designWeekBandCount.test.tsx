/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, as in src/test/calendar/designWeek.test.tsx. */
// QA 2 Dec 2026, C3-01 and live L1: the week band's "N posts designed" counts the week's designed posts: every post
// any of the week's design runs designed (a week pressed twice counts both presses), and every post of the week with
// a chosen design, however it was made. It used to count only the newest run's ready posts.
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DesignWeekBand } from "@/components/calendar/DesignWeekButton";

const f = vi.hoisted(() => ({ runs: [] as any[], requests: [] as any[], iterations: [] as any[] }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: false, isClient: true }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: null } }) },
  functions: { invoke: async () => ({ data: null, error: null }) },
  from: (table: string) => {
    const rows = () => (table === "design_week_runs" ? f.runs : table === "design_requests" ? f.requests : table === "post_iterations" ? f.iterations : []);
    const q: any = { select: () => q, eq: () => q, in: () => q, not: () => q, is: () => q, order: () => q, range: () => q, limit: () => q, then: (ok: any) => Promise.resolve({ data: rows(), error: null }).then(ok) };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.runs = []; f.requests = []; f.iterations = []; });

const WEEK = "2026-11-30";
const started = (key: string) => ({ post_key: key, kind: "single", post_at: "2026-12-02T09:00:00Z", state: "started", request_id: `r-${key}`, added_by: "me", added_at: "2026-11-30T08:00:00Z" });
const ready = (key: string, batch: string) => ({ id: `r-${key}`, client_id: "c1", calendar_post_key: key, status: "ready", stage: "done", kind: "single", options_wanted: 1, options_ready: 1, batch_id: batch, created_at: "2026-11-30T08:00:00Z", updated_at: "2026-11-30T09:00:00Z" });

it("the week band counts every post the week's design runs designed, not only the newest run's", async () => {
  const first = { id: "run-1", client_id: "c1", week_start: WEEK, status: "done", posts: ["a", "b", "c", "d"].map(started), requested_by: "me", created_at: "2026-11-30T08:00:00Z", updated_at: "2026-11-30T10:00:00Z", finished_at: "2026-11-30T10:00:00Z" };
  const second = { ...first, id: "run-2", posts: [started("e")], created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T09:00:00Z", finished_at: "2026-12-01T09:00:00Z" };
  f.runs = [second, first]; // newest first, as fetchWeekRuns orders them
  f.requests = [...["a", "b", "c", "d"].map((k) => ready(k, "run-1")), ready("e", "run-2")];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={qc}><DesignWeekBand clientId="c1" clientName="Moburst" week={WEEK} /></QueryClientProvider>);
  const badge = await screen.findByText(/posts? designed/);
  // Five of the week's posts were designed by the button.
  expect(badge.textContent).toMatch(/^5 posts designed/);
});

it("the week band counts the week's posts with a chosen design, also those designed by hand", async () => {
  // The week's run designed 4 posts; 3 more were designed one at a time from their panels (live L1: 7 shown Designed).
  const run = { id: "run-1", client_id: "c1", week_start: WEEK, status: "done", posts: ["a", "b", "c", "d"].map(started), requested_by: "me", created_at: "2026-11-30T08:00:00Z", updated_at: "2026-11-30T10:00:00Z", finished_at: "2026-11-30T10:00:00Z" };
  f.runs = [run];
  f.requests = ["a", "b", "c", "d"].map((k) => ready(k, "run-1"));
  const chosen = (key: string) => ({ calendar_post_key: key, media_urls: [`https://x/${key}.png`] });
  f.iterations = ["a", "b", "c", "d", "e", "f", "g"].map(chosen);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={qc}><DesignWeekBand clientId="c1" clientName="Moburst" week={WEEK} postKeys={["a", "b", "c", "d", "e", "f", "g", "h"]} /></QueryClientProvider>);
  await vi.waitFor(() => expect(screen.getByText(/posts? designed/).textContent).toMatch(/^7 posts designed/));
});
