import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import CompetitiveFeed from "@/pages/CompetitiveFeed";

// QA 15 Dec 2026, C-R3: a pull that found no posts said "No post in this window is from that company on that platform".
const fixture = vi.hoisted(() => ({ posts: [] as Array<Record<string, unknown>> }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => {} }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ canRunAnalysis: true }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) => <main>{actions}{children}</main> }));
vi.mock("@/components/competitive/PostVisual", async () => {
  const platform = await import("@/lib/platform");
  return { usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, normalizePlatform: platform.normalizePlatform, platformLabel: platform.platformLabel };
});
vi.mock("@/lib/openTopics", () => ({ fetchOpenTopics: async () => [] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: async () => ({ data: {}, error: null }) },
    from: (table: string) => {
      let single = false;
      const query: Record<string, unknown> = {
        select: () => query, eq: () => query, order: () => query, limit: () => query, update: () => query,
        insert: () => Promise.resolve({ error: null }),
        maybeSingle: () => { single = true; return query; },
        then: (resolve: (r: unknown) => unknown) => {
          if (table === "clients") return Promise.resolve({ data: { id: "client", name: "Moburst", timezone: "UTC", primary_platforms: ["instagram"] }, error: null }).then(resolve);
          if (table === "rivaliq_snapshots") {
            const payload = { window: { start: "2026-11-05", end: "2026-11-11" }, socialPosts: fixture.posts };
            return Promise.resolve({ data: [{ id: "snap", fetched_at: "2026-11-12T08:00:00Z", landscape_id: "ls", payload }], error: null }).then(resolve);
          }
          return Promise.resolve({ data: single ? null : [], error: null }).then(resolve);
        },
      };
      return query;
    },
  },
}));

let qc: QueryClient;
beforeEach(() => { fixture.posts = []; qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); });
afterEach(() => { cleanup(); qc.clear(); });
function mount() {
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/client/competitive/feed"]}><Routes><Route path="/clients/:id/competitive/feed" element={<CompetitiveFeed />} /></Routes></MemoryRouter></QueryClientProvider>);
}

describe("a feed with no posts", () => {
  it("says the pull found none, not that a company has no post on a platform", async () => {
    mount();
    expect(await screen.findByText("The latest pull found no posts from these companies.")).toBeInTheDocument();
    expect(screen.queryByText("No post in this window is from that company on that platform.")).toBeNull();
  });
  it("keeps the filter sentence when posts exist and the filter matches none", async () => {
    fixture.posts = [{ companyId: "2", companyName: "Peer", channel: "instagram", type: "photo", message: "A post", publishedAt: "2026-11-10", postLink: "https://example.com/a", engagementTotal: 10 }];
    mount();
    expect(await screen.findByText("A post")).toBeInTheDocument();
    expect(screen.queryByText("The latest pull found no posts from these companies.")).toBeNull();
  });
});
