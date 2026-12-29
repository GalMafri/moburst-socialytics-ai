/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/clientOverview.sentToSprout.test.tsx. */
// A post for both Facebook and Instagram is past approval on the Dashboard once either page has it, as its card is.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ sent: [] as any[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isClient: false, isMoburstStaff: true }) }));
vi.mock("@/lib/openTopics", () => ({ fetchOpenTopics: async () => [] }));
vi.mock("@/lib/nextRun", () => ({ fetchNextRun: async () => null }));
vi.mock("../../../supabase/functions/_shared/reports/shownFields", () => ({ readShownInsights: async () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ buildCompetitiveContext: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const q: any = {};
      for (const m of ["select", "eq", "is", "not", "gte", "lte", "in", "order", "limit", "range"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: table === "clients" ? { id: "c", name: "Alpha", timezone: "UTC" } : null, error: null });
      q.then = (ok: any, no: any) => Promise.resolve({
        data: table === "calendar_posts" ? [{ id: "1", post_key: "k1", post_date: "2026-12-04", platform: "Instagram", also_on: "Facebook", format: "Carousel", source: "plan", copy: "Tomorrow's post" }]
          : table === "post_iterations" ? [{ calendar_post_key: "k1", is_selected: true, is_approved: false, media_urls: ["x.png"] }]
          : table === "scheduled_posts" ? f.sent : [],
        error: null,
      }).then(ok, no);
      return q;
    },
  },
}));
import { ClientOverview } from "@/components/dashboard/ClientOverview";

const row = (platform: string) => ({ id: platform, client_id: "c", calendar_post_key: "k1", platform, post_content: "Tomorrow's post", status: "scheduled" });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-03T09:00:00Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const draw = async (sent: any[]) => {
  f.sent = sent;
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ClientOverview clientId="c" /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("Action items");
};

describe("a shared post on the Dashboard", () => {
  it("waits for approval while neither page has it", async () => {
    await draw([]);
    expect(await screen.findByText(/not approved yet/)).toBeInTheDocument();
  });
  it.each([[["Facebook"]], [["Instagram", "Facebook"]]])("is past approval once it is sent to %s", async (pages) => {
    await draw(pages.map(row));
    expect(screen.queryByText(/not approved yet/)).not.toBeInTheDocument();
  });
});
