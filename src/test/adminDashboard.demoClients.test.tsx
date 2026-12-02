/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/adminDashboard.staff.test.tsx. */
// QA 2 Dec 2026, F2-05: a demo client (demo_job_id set) is a prospect's, as everywhere else
// (gos-usage-push, the Trends sweep). The admin Dashboard lists it with its Demo badge but counts only real
// clients and their reports in the header and tiles, and opens on the first real client by default.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const thisMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12).toISOString();
beforeEach(() => {
  f.clients = [
    { id: "d1", name: "Aranelli", demo_job_id: "job-1", archived_at: null, primary_platforms: [], reports: [{ id: "dr", status: "completed", created_at: thisMonth }], competitive_reports: [] },
    { id: "r1", name: "Bader Law", demo_job_id: null, archived_at: null, primary_platforms: [], reports: [{ id: "rr", status: "completed", created_at: thisMonth }], competitive_reports: [] },
  ];
});
afterEach(() => cleanup());
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AdminDashboard /></MemoryRouter></QueryClientProvider>);
const tile = async (name: string) => (await screen.findByText(name)).closest("p")!.nextElementSibling!.textContent;

describe("F2-05 demo clients on the admin Dashboard", () => {
  it("counts only real clients and their reports in the tiles", async () => {
    mount();
    expect(await tile("Active clients")).toBe("1");
    expect(await tile("Reports this month")).toBe("1");
  });
  it("does not open on a demo client by default", async () => {
    mount();
    await screen.findByText("Selected client");
    expect(screen.queryByRole("button", { name: "Open Aranelli client setup" })).not.toBeInTheDocument();
  });
});
