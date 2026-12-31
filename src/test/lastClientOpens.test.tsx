/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// Lital, 31 Dec 2026: Strategy and Analytics open on the client last worked on, each with a switcher to the others.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ staff: true }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: f.staff, isClient: !f.staff, isGosSession: true, user: { name: "Lital Aloni" }, isAuthenticated: true, isLoading: false }) }));
vi.mock("@/components/layout/AppSidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/preview/RolePreviewBand", () => ({ RolePreviewBand: () => null }));
vi.mock("@/integrations/supabase/client", () => {
  const rows = [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }];
  const q: any = { select: () => q, eq: () => q, is: () => q, order: () => q, in: () => q, then: (ok: any, no: any) => Promise.resolve({ data: rows, error: null }).then(ok, no) };
  return { supabase: { from: () => q, storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) } } };
});

import StrategyIndex from "@/pages/StrategyIndex";
import AnalyticsIndex from "@/pages/AnalyticsIndex";
import { AppLayout } from "@/components/layout/AppLayout";
import { ClientSwitcher } from "@/components/clients/ClientSwitcher";
import { rememberClient, rememberedClient } from "@/lib/rememberedClient";

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
function mount(path: string, page: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><Routes><Route path={path} element={page} /><Route path="*" element={<p>Client page</p>} /></Routes><Where /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { f.staff = true; });

describe.each([["strategy", <StrategyIndex key="s" />], ["analytics", <AnalyticsIndex key="a" />]] as const)("the %s menu item", (page, el) => {
  it("opens the client last worked on", async () => {
    rememberClient("b");
    mount(`/${page}`, el);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/clients/b/${page}`));
  });
  it("lists the clients when none was opened yet, or the last one is no longer active", async () => {
    rememberClient("gone");
    mount(`/${page}`, el);
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent(`/${page}`);
  });
});

it("a client user with several clients still chooses on the Analytics tab", async () => {
  f.staff = false;
  rememberClient("b");
  mount("/analytics", <AnalyticsIndex />);
  expect(await screen.findByText("Alpha")).toBeInTheDocument();
  expect(screen.getByTestId("where")).toHaveTextContent("/analytics");
});

it("the switcher names the client on screen and remembers it", async () => {
  mount("/x", <ClientSwitcher value="a" page="analytics" />);
  expect(await screen.findByText("Alpha")).toBeInTheDocument();
  expect(rememberedClient()).toBe("a");
});

it("greets on the Dashboard only", () => {
  const home = mount("/", <AppLayout title="Clients"><p>Body</p></AppLayout>);
  expect(screen.getByText(/^Good (morning|afternoon|evening), Lital$/)).toBeInTheDocument();
  home.unmount();
  mount("/reports", <AppLayout title="Reports"><p>Body</p></AppLayout>);
  expect(screen.getByRole("heading", { name: "Reports" })).toBeInTheDocument();
  expect(screen.queryByText(/^Good /)).toBeNull();
});
