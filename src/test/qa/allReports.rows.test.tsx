/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// All reports, Monthly reports tab: the client's logo in its cell, a coloured
// state, a row that opens its report, and the presentation as an icon link.
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AllReports from "@/pages/AllReports";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isAdmin: true, canDelete: false, user: { _id: "u1" } }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/lib/nextRun", () => ({ useNextRun: () => ({ data: null }) }));
vi.mock("@/lib/strategyOnly", async (orig) => ({ ...(await orig<any>()), useStrategyOnlyClients: () => ({ isLoading: false, ids: new Set<string>(), has: () => false }) }));

const acme = { id: "c1", name: "Acme", logo_url: "https://acme.example.com/logo.png", design_brand_settings: null };
const rows = [
  { id: "r1", client_id: "c1", status: "completed", created_at: "2026-11-02T09:00:00Z", date_range_start: "2026-10-01", date_range_end: "2026-10-31", gamma_url: "https://gamma.example/deck", clients: acme },
  { id: "r2", client_id: "c1", status: "running", created_at: "2026-12-01T09:00:00Z", date_range_start: "2026-11-01", date_range_end: "2026-11-30", gamma_url: null, clients: acme },
];
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: (table: string) => {
    const q: any = { select: () => q, order: () => q, eq: () => q, not: () => q, is: () => q, in: () => q, range: () => q,
      then: (ok: any, fail: any) => Promise.resolve({ data: table === "reports" ? rows : [], error: null }).then(ok, fail) };
    return q;
  },
  functions: { invoke: async () => ({ data: null, error: null }) },
} }));
afterEach(() => cleanup());

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={["/reports"]}>
      <Routes><Route path="/reports" element={<AllReports />} /><Route path="*" element={<p>Report page</p>} /></Routes>
      <Where />
    </MemoryRouter></QueryClientProvider>,
  );
}

it("shows the client's logo on each row, and a state only on a report that is not ready", async () => {
  mount();
  const ready = (await screen.findByRole("link", { name: /^Open report, / })).closest("tr")!;
  expect(ready.querySelector("img")).toHaveAttribute("src", "https://acme.example.com/logo.png");
  expect(within(ready).getByText("Acme")).toBeInTheDocument();
  expect(within(ready).queryByText("Ready")).toBeNull();
  expect(within(screen.getByText("Running").closest("tr")!).getByText("Running").className).toMatch(/text-info/);
});

it("opens a ready report from anywhere on its row, and not from a running one", async () => {
  mount();
  const running = (await screen.findByText("Running")).closest("tr")!;
  fireEvent.click(within(running).getByText("Acme"));
  expect(screen.getByTestId("where")).toHaveTextContent("/reports");
  fireEvent.click(within(screen.getByRole("link", { name: /^Open report, / }).closest("tr")!).getByText("Acme"));
  expect(screen.getByTestId("where")).toHaveTextContent("/clients/c1/reports/r1");
});

it("offers the presentation as an icon link with its name, which does not open the report", async () => {
  mount();
  const link = await screen.findByRole("link", { name: "Open presentation" });
  expect(link).toHaveAttribute("href", "https://gamma.example/deck");
  expect(link.textContent).toBe("");
  fireEvent.click(link);
  expect(screen.getByTestId("where")).toHaveTextContent("/reports");
});
