/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, D4: the approve chip on a board card went back with nothing said when the write was refused.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContentIdeasTab } from "@/components/reports/calendar/ContentIdeasTab";

const store = vi.hoisted(() => ({ approved: false, refuse: true }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: "me" } } } }), getUser: async () => ({ data: { user: { id: "me" } } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: (table: string) => {
    let updating: any = null;
    const row = () => ({ id: "it1", client_id: "c1", calendar_post_key: "a", platform: "Instagram", post_copy: "Monday on Instagram", media_urls: ["https://x/1.png"], is_selected: true, is_approved: store.approved, variant_group_id: null, created_at: "2026-11-03T10:00:00Z" });
    const q: any = { select: () => q, eq: () => q, neq: () => q, in: () => q, is: () => q, order: () => q, range: () => q, limit: () => q, gte: () => q,
      update: (u: any) => { updating = u; return q; },
      maybeSingle: async () => ({ data: { variant_group_id: null, is_approved: store.approved }, error: null }),
      then: (ok: any, bad: any) => {
        if (updating) {
          if (store.refuse) return Promise.resolve({ data: null, error: { code: "42501", message: "permission denied" } }).then(ok, bad);
          store.approved = updating.is_approved;
          return Promise.resolve({ data: null, error: null }).then(ok, bad);
        }
        return Promise.resolve({ data: table === "post_iterations" ? [row()] : [], error: null }).then(ok, bad);
      } };
    return q;
  },
} }));
afterEach(() => { cleanup(); store.approved = false; store.refuse = true; });

function board() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const week = [{ day: "Monday", date_label: "Nov 9", posts: [{ _calendarPostKey: "a", platform: "Instagram", copy: "Monday on Instagram", format: "Single Image" }] }];
  render(<QueryClientProvider client={qc}><ContentIdeasTab mode="calendar" contentCalendar={week} aiAnalysis={null} sproutPerformance={null} clientId="c1" availablePlatforms={["Instagram"]} availableLanguages={["en"]} /></QueryClientProvider>);
}

describe("an approval the server refuses", () => {
  it("says Not saved yet and the chip goes back to Mark as approved", async () => {
    board();
    fireEvent.click(await screen.findByRole("button", { name: "Mark as approved" }, { timeout: 3000 }));
    expect(await screen.findByText("Not saved yet.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark as approved" })).toBeInTheDocument());
  });

  it("clears the line when the next press goes through", async () => {
    board();
    fireEvent.click(await screen.findByRole("button", { name: "Mark as approved" }, { timeout: 3000 }));
    expect(await screen.findByText("Not saved yet.")).toBeInTheDocument();
    store.refuse = false;
    fireEvent.click(await screen.findByRole("button", { name: "Mark as approved" }));
    await waitFor(() => expect(screen.queryByText("Not saved yet.")).toBeNull());
  });
});
