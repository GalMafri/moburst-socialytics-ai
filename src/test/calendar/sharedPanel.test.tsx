/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// Sharing a post from its own open panel shows there at once (review, 29 Dec 2026): the panel holds the post as it was
// clicked, so its button, its icons and its Send to Sprout stayed on the old platforms until it was opened again.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContentIdeasTab } from "@/components/reports/calendar/ContentIdeasTab";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: "me" } } } }), getUser: async () => ({ data: { user: { id: "me" } } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  rpc: async () => ({ data: null, error: null }),
  from: () => {
    const q: any = { select: () => q, eq: () => q, neq: () => q, not: () => q, in: () => q, is: () => q, order: () => q, range: () => q, limit: () => q, gte: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: any, bad: any) => Promise.resolve({ data: [], error: null }).then(ok, bad) };
    return q;
  },
} }));
afterEach(cleanup);

describe("the open panel of a post", () => {
  it("follows the calendar when the post is shared, and when that is taken back", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const week = (alsoOn?: string) => [{ day: "Monday", date_label: "2027-01-04", posts: [{ _calendarPostKey: "a", _calendarPostId: "p1", platform: "Instagram", _alsoOn: alsoOn, copy: "Monday on both", format: "Carousel" }] }];
    const ui = (alsoOn?: string) => <QueryClientProvider client={qc}><ContentIdeasTab mode="calendar" contentCalendar={week(alsoOn)} aiAnalysis={null} sproutPerformance={null} clientId="c1" availablePlatforms={["Instagram"]} availableLanguages={["en"]} /></QueryClientProvider>;
    const view = render(ui());
    fireEvent.click(await screen.findByRole("button", { name: /^Open post: Monday on both/ }));
    const panel = () => within(screen.getByRole("dialog"));
    expect(await panel().findByRole("button", { name: "Also post to Facebook" })).toBeInTheDocument();
    view.rerender(ui("Facebook"));
    expect(await panel().findByRole("button", { name: "Take off Facebook" })).toBeInTheDocument();
    view.rerender(ui());
    expect(await panel().findByRole("button", { name: "Also post to Facebook" })).toBeInTheDocument();
  });
});
