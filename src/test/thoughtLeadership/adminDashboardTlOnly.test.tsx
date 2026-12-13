/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/adminDashboard.demoClients.test.tsx. */
// A company that buys only thought leadership (3 Dec 2026) is on the Thought leadership page and on no
// social screen: the admin Dashboard neither lists it nor counts it among the active clients.
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ clients: [] as any[] }));
vi.mock("@/components/dashboard/ClientOverview", () => ({ ClientOverview: () => null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true, canManageClients: true, canRunAnalysis: true, canDelete: true }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
  removeChannel: vi.fn(),
  from: () => ({ select: () => ({ order: async () => ({ data: f.clients, error: null }) }) }),
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }) }) },
} }));
import { AdminDashboard } from "@/components/dashboard/AdminDashboard";

afterEach(() => cleanup());
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AdminDashboard /></MemoryRouter></QueryClientProvider>);
const tile = async (name: string) => (await screen.findByText(name)).closest("p")!.nextElementSibling!.textContent;

it("leaves a TL-only company out of the active clients it counts and lists", async () => {
  f.clients = [
    { id: "r1", name: "Bader Law", demo_job_id: null, archived_at: null, tl_only: false, primary_platforms: [], reports: [], competitive_reports: [] },
    { id: "t1", name: "Pine Street Labs", demo_job_id: null, archived_at: null, tl_only: true, primary_platforms: [], reports: [], competitive_reports: [] },
  ];
  mount();
  expect(await tile("Active clients")).toBe("1");
  expect(screen.getByText(/^1 active client,/)).toBeInTheDocument();
  expect(screen.queryByText("Pine Street Labs")).toBeNull();
});

// A Satellite site (10 Dec 2026) is managed from Satellites: no card, no count here.
it("leaves a Satellite client out of the active clients it counts and lists", async () => {
  f.clients = [
    { id: "r1", name: "Bader Law", demo_job_id: null, archived_at: null, tl_only: false, satellite_site_id: null, primary_platforms: [], reports: [], competitive_reports: [] },
    { id: "s1", name: "Faceless Gadgets", demo_job_id: null, archived_at: null, tl_only: false, satellite_site_id: 42, primary_platforms: [], reports: [], competitive_reports: [] },
  ];
  mount();
  expect(await tile("Active clients")).toBe("1");
  expect(screen.queryByText("Faceless Gadgets")).toBeNull();
});
