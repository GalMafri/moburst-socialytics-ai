/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/clientOverview.render.test.tsx. */
// QA 2 Dec 2026, F2-04: the Dashboard's action items count work done on the calendar (approving, choosing
// designs, sending to Sprout). The overview is read again each time it opens, so coming back from the calendar
// a minute later shows the work as done; kept for 60 s, the item still asked for the approval just given.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ approved: false }));
// The overview reads who is looking from the role (F2-02); this one is staff.
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isClient: false, isMoburstStaff: true }) }));
vi.mock("@/lib/openTopics", () => ({ fetchOpenTopics: async () => [] }));
vi.mock("@/lib/nextRun", () => ({ fetchNextRun: async () => null }));
vi.mock("../../supabase/functions/_shared/reports/shownFields", () => ({ readShownInsights: async () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ buildCompetitiveContext: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const q: any = {};
      for (const m of ["select", "eq", "is", "not", "gte", "order", "limit", "range"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: table === "clients" ? { id: "c", name: "Alpha", timezone: "UTC" } : null, error: null });
      q.then = (ok: any, no: any) => Promise.resolve({
        data: table === "calendar_posts" ? [{ id: "1", post_key: "k1", post_date: "2026-12-03", platform: "LinkedIn", source: "plan", copy: "Today's post" }]
          : table === "post_iterations" ? [{ calendar_post_key: "k1", is_selected: true, is_approved: f.approved, media_urls: ["x.png"] }]
          : [],
        error: null,
      }).then(ok, no);
      return q;
    },
  },
}));
import { ClientOverview } from "@/components/dashboard/ClientOverview";

afterEach(() => vi.useRealTimers());

describe("F2-04 overview after work on the calendar", () => {
  it("reads the posts again when the person comes back from approving them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T09:00:00Z"));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = () => render(<QueryClientProvider client={qc}><MemoryRouter><ClientOverview clientId="c" /></MemoryRouter></QueryClientProvider>);
    const first = view();
    expect(await screen.findByText(/1 post going out in the next three days is not approved yet/)).toBeInTheDocument();
    first.unmount(); // the person follows the item to the calendar
    f.approved = true; // and approves the post there; the calendar then invalidates its own key
    await qc.invalidateQueries({ queryKey: ["post-iterations", "c"] });
    vi.setSystemTime(new Date("2026-12-03T09:00:20Z")); // back on the Dashboard 20 seconds later
    view();
    await waitFor(() => expect(screen.queryByText(/not approved yet/)).not.toBeInTheDocument());
  });
});
