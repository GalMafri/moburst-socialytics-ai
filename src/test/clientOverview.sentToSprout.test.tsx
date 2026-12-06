/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/clientOverview.render.test.tsx. */
// QA 2 Dec 2026, F2-09: a post sent to Sprout is past approval on the Dashboard, as on the calendar, where it
// reads "Draft in Sprout" (resolvePostStatus: sent beats approved). Sending never marks a post approved, so
// without reading the sent posts the item asked for an approval no one could give.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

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
      for (const m of ["select", "eq", "is", "not", "gte", "lte", "in", "order", "limit", "range"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: table === "clients" ? { id: "c", name: "Alpha", timezone: "UTC" } : null, error: null });
      q.then = (ok: any, no: any) => Promise.resolve({
        data: table === "calendar_posts" ? [{ id: "1", post_key: "k1", post_date: "2026-12-04", platform: "LinkedIn", source: "plan", copy: "Tomorrow's post" }]
          : table === "post_iterations" ? [{ calendar_post_key: "k1", is_selected: true, is_approved: false, media_urls: ["x.png"] }]
          : table === "scheduled_posts" ? [{ id: "s1", client_id: "c", calendar_post_key: "k1", platform: "LinkedIn", post_content: "Tomorrow's post", status: "scheduled" }]
          : [],
        error: null,
      }).then(ok, no);
      return q;
    },
  },
}));
import { ClientOverview } from "@/components/dashboard/ClientOverview";

afterEach(() => vi.useRealTimers());

describe("F2-09 a post sent to Sprout on the Dashboard", () => {
  it("is not listed as waiting for approval once it is a draft in Sprout", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T09:00:00Z"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ClientOverview clientId="c" /></MemoryRouter></QueryClientProvider>);
    await screen.findByText("Action items");
    expect(screen.queryByText(/not approved yet/)).not.toBeInTheDocument();
  });
});
