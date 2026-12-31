/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles of the database and the session. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { tooltipOf } from "../tooltipText";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AdminDashboard } from "@/components/dashboard/AdminDashboard";
import { ClientDashboard } from "@/components/dashboard/ClientDashboard";

// The dashboard for a strategy-only client (no active account in Sprout):
// its card says so in one sentence and leads to its strategy, in place of
// its performance, this week's posts and its report links. A client with an
// account keeps the card it always had.

const w = vi.hoisted(() => ({
  auth: {} as any,
  clients: [] as any[],
  only: [] as string[],
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => w.auth }));
vi.mock("@/components/dashboard/ClientOverview", () => ({ ClientOverview: ({ clientId }: any) => <div>Overview of {clientId}</div> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
  removeChannel: vi.fn(),
  rpc: async (name: string) => ({ data: name === "strategy_only_clients" ? w.only : null, error: null }),
  from: () => {
    const q: any = {
      select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, limit: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: any) => Promise.resolve({ data: w.clients, error: null }).then(ok),
    };
    return q;
  },
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }) }) },
} }));

const done = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, status: "completed", created_at: "2026-10-07T08:00:00Z" }));
const mount = (node: React.ReactNode, path = "/") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter initialEntries={[path]}>{node}</MemoryRouter></QueryClientProvider>,
);
beforeEach(() => {
  w.auth = { canManageClients: true, canRunAnalysis: true, canDelete: true, isMoburstStaff: true, isClient: false, user: { _id: "staff-1" } };
  w.clients = [
    { id: "only", name: "Harbor Lane", reports: done(1), archived_at: null, primary_platforms: ["Instagram"], hub_company_name: null },
    { id: "in", name: "Pine Street Labs", reports: done(2), archived_at: null, primary_platforms: ["Instagram"], hub_company_name: null },
  ];
  w.only = ["only"];
});
afterEach(() => cleanup());

const LINE = "Its monthly social report opens once its social accounts are connected in Sprout.";
const REPORT_NAMES = ["Run monthly report", "Monthly reports", "Analytics"];
const COMPETITIVE_NAMES = ["Run competitive analysis", "Competitive analyses"];

describe("the staff dashboard's client card", () => {
  it("for a strategy-only client: the sentence and the way to its strategy and its calendar, in place of performance and report links", async () => {
    mount(<AdminDashboard />, "/?client=only");
    // An amber badge with a plug icon; the client's state is its tooltip.
    expect(await screen.findByText("No social accounts")).toBeInTheDocument();
    expect(await tooltipOf(screen.getByTestId("no-accounts-badge"))).toBe(`Harbor Lane has no social accounts connected yet. ${LINE}`);
    expect(screen.queryByText(LINE)).not.toBeInTheDocument();
    // Its two links are inside the notice, and neither is a primary button.
    const notice = screen.getByTestId("strategy-only-notice");
    expect(within(notice).getAllByRole("link").map((l) => l.textContent?.trim())).toEqual(["Open the strategy", "Open the calendar"]);
    expect(screen.getByRole("link", { name: "Open the strategy" })).toHaveAttribute("href", "/clients/only/strategy");
    // Its calendar and designs are open (1 Dec 2026).
    expect(screen.getByRole("link", { name: "Open the calendar" })).toHaveAttribute("href", "/clients/only/calendar");
    // What stays: its setup (the card's own button, so the sentence carries no second one) and its competitors, which the strategy is written from.
    expect(screen.queryByRole("link", { name: "Client setup" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Client setup" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit competitors" })).toBeInTheDocument();
    // Its competitive report is open (1 Dec 2026).
    for (const name of COMPETITIVE_NAMES) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    // What is closed.
    expect(screen.queryByText("Overview of only")).not.toBeInTheDocument();
    for (const name of REPORT_NAMES) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("for a client with an account in Sprout: the card it always had", async () => {
    mount(<AdminDashboard />, "/?client=in");
    expect(await screen.findByText("Overview of in")).toBeInTheDocument();
    for (const name of REPORT_NAMES) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.queryByText(/no social accounts connected/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the strategy" })).not.toBeInTheDocument();
  });

  it("opens by itself once the client has an account: nothing on the client says strategy-only", async () => {
    w.only = [];
    mount(<AdminDashboard />, "/?client=only");
    expect(await screen.findByText("Overview of only")).toBeInTheDocument();
    for (const name of REPORT_NAMES) expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });

  it("counts only the reports that are shown: a strategy-only client's stored reports are not in the line under the title", async () => {
    w.clients = w.clients.map((c: any) => ({ ...c, reports: c.reports.map((r: any) => ({ ...r, created_at: new Date().toISOString() })) }));
    mount(<AdminDashboard />);
    expect(await screen.findByText(/^2 active clients, 2 reports this month\.$/)).toBeInTheDocument();
  });
});

describe("a client user's dashboard", () => {
  beforeEach(() => { w.auth = { isMoburstStaff: false, isClient: true, isGosSession: true, user: { _id: "client-user-1", company: null } }; });

  it("for a strategy-only client: the same sentence, with the way to its calendar only and without the word Sprout, in place of the overview and the report cards", async () => {
    w.clients = [w.clients[0]];
    mount(<ClientDashboard />);
    expect(await screen.findByText("Harbor Lane has no social accounts connected yet")).toBeInTheDocument();
    expect(screen.getByText("No social accounts")).toBeInTheDocument();
    expect(await tooltipOf(screen.getByTestId("no-accounts-badge"))).toBe("Its monthly social report opens once its social accounts are connected.");
    expect(document.body.textContent).not.toMatch(/Sprout/);
    expect(screen.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["/clients/only/calendar"]);
    expect(screen.queryByText("Overview of only")).not.toBeInTheDocument();
    for (const name of ["Open the latest report", "Open report history", "Open competitive analyses", "Open analytics"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("for a client with an account in Sprout: the dashboard it always had", async () => {
    w.clients = [w.clients[1]];
    mount(<ClientDashboard />);
    expect(await screen.findByText("Overview of in")).toBeInTheDocument();
    for (const name of ["Open report history", "Open competitive analyses"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    // The overview opens the latest report and the menu opens Analytics.
    for (const name of ["Open the latest report", "Open analytics"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByText(/no social accounts connected/)).not.toBeInTheDocument();
  });
});
