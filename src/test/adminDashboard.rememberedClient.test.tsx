// QA 2 Dec 2026, F2-06: the client chosen on the admin Dashboard is kept for the tab. The sidebar's Dashboard
// link and the logo go to a bare "/", so a choice kept only in "?client=" was lost on the way back and the
// Dashboard opened on the first client by name.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const auth = { isLoading: false, isAuthenticated: true, isAdmin: true, isMoburstStaff: true, isClient: false, canManageClients: false, canRunAnalysis: true, canDelete: true, user: { name: "Dana", email: "d@example.com" }, isGosSession: false };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useThoughtLeadership", () => ({ useThoughtLeadershipVisible: () => false, useTlWaiting: () => 0 }));
vi.mock("@/components/preview/PreviewAsClient", () => ({ PreviewAsClient: () => null }));
vi.mock("@/utils/gosAuth", () => ({ portalUrl: () => "https://portal.example" }));
vi.mock("@/components/dashboard/ClientOverview", () => ({ ClientOverview: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
  removeChannel: vi.fn(),
  from: () => ({ select: () => ({ order: async () => ({ data: [
    { id: "a", name: "Alpha", archived_at: null, primary_platforms: [], reports: [] },
    { id: "z", name: "Zeta", archived_at: null, primary_platforms: [], reports: [] },
  ], error: null }) }) }),
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }) }) },
} }));
import { AdminDashboard } from "@/components/dashboard/AdminDashboard";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";

describe("F2-06 the chosen client across navigation", () => {
  it("is still the selected client after going to its setup and back with the sidebar's Dashboard link", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}><MemoryRouter initialEntries={["/"]}><SidebarProvider>
        <AppSidebar />
        <Routes>
          <Route path="/" element={<AdminDashboard />} />
          <Route path="/clients/:id/setup" element={<p>Setup page</p>} />
        </Routes>
      </SidebarProvider></MemoryRouter></QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Zeta/ })); // choose Zeta in the picker
    fireEvent.click(await screen.findByRole("button", { name: "Open Zeta client setup" }));
    await screen.findByText("Setup page");
    fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
    expect(await screen.findByText("Selected client")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Zeta client setup" })).toBeInTheDocument(); // not Alpha, the first by name
  });
});
