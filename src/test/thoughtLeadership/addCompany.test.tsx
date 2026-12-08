/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Adding a company that buys only thought leadership (3 Dec 2026). Lital: "i
// don't want to have to setup a client if they only have TL as a service",
// and "it should be able to identify an existing client TL if it exists and if
// not, set it up with that guardrail". Staff add it from the Thought
// leadership page: what they type is looked up among the clients first, a
// match is used, and only otherwise is a new company added. A TL-only company
// is listed on the Thought leadership page and on no social screen.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, actions }: any) => <main><h1>{title}</h1><div>{actions}</div>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import ThoughtLeadershipIndex from "@/pages/ThoughtLeadershipIndex";
import { fetchActiveClients } from "@/lib/activeClients";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" }, isGosSession: false };
const clientUser = { ...staff, isMoburstStaff: false, isClient: true, user: { name: "Dana", company: null }, isGosSession: true };

const WENDOVER = { client_id: "c-wen", name: "Wendover Housing Partners", website_url: "https://wendovergroup.com/", logo_url: null, archived: true, tl_only: false, tl_on: false };

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
function at(path = "/thought-leadership") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/thought-leadership" element={<ThoughtLeadershipIndex />} />
        <Route path="/clients/:id/thought-leadership" element={<p>Company page</p>} />
      </Routes>
      <Where />
    </MemoryRouter></QueryClientProvider>,
  );
}

const calls = (action: string) => who.db.invoked.filter((i) => i.body.action === action).map((i) => i.body);
const dialog = () => screen.getByRole("dialog");
const type = (label: RegExp, value: string) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });

beforeEach(() => {
  who.db = fakeState();
  who.toasts = [];
  who.db.tables = {
    clients: [
      { id: "c1", name: "Acme", thought_leadership_enabled: true, archived_at: null, hub_company_name: null, tl_only: false },
      { id: "c-pine", name: "Pine Street Labs", thought_leadership_enabled: true, archived_at: null, hub_company_name: null, tl_only: true },
    ],
    tl_people: [],
    tl_pieces: [],
  };
});

describe("the client lists", () => {
  it("leave out a TL-only company unless the screen asks for it", async () => {
    expect((await fetchActiveClients("id, name")).map((c) => c.id)).toEqual(["c1"]);
    expect((await fetchActiveClients("id, name", undefined, { includeTlOnly: true })).map((c) => c.id)).toEqual(["c1", "c-pine"]);
  });

  it("show a TL-only company on the Thought leadership page", async () => {
    who.auth = staff;
    at();
    expect(await screen.findByText("Pine Street Labs")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
  });
});

describe("Add a company", () => {
  it("is offered to staff, and not to a client user", async () => {
    who.auth = staff;
    const { unmount } = at();
    expect(await screen.findByRole("button", { name: /Add a company/ })).toBeInTheDocument();
    unmount();
    who.auth = clientUser;
    at();
    await screen.findByText("Acme");
    expect(screen.queryByRole("button", { name: /Add a company/ })).toBeNull();
  });

  it("looks up what is typed, and uses the client it finds: an archived one is brought back for thought leadership", async () => {
    who.auth = staff;
    who.db.answer = (body) => body.action === "company.find"
      ? { data: { matches: [{ ...WENDOVER, by: ["website", "name"] }] }, error: null }
      : { data: { client_id: "c-wen", created: false, restored: true }, error: null };
    at();
    fireEvent.click(await screen.findByRole("button", { name: /Add a company/ }));
    type(/Company name/, "Wendover Housing Partners");
    type(/Website/, "wendovergroup.com");
    type(/LinkedIn company page/, "https://www.linkedin.com/company/wendover-housing-partners/posts/?feedView=all");
    const match = await within(dialog()).findByText("Wendover Housing Partners");
    const row = match.closest("li")!;
    expect(within(row).getByText(/Archived/)).toBeInTheDocument();
    expect(calls("company.find").at(-1)).toEqual({
      action: "company.find", name: "Wendover Housing Partners", website: "wendovergroup.com", linkedin: "https://www.linkedin.com/company/wendover-housing-partners/posts/?feedView=all",
    });
    // Its website matched: it is this company, so no new one is offered.
    expect(within(dialog()).queryByRole("button", { name: /Add as a new company|different company/ })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: /Use this one/ }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/clients/c-wen/thought-leadership"));
    expect(calls("company.add")).toEqual([{ action: "company.add", client_id: "c-wen" }]);
  });

  it("holds Use this one for staff who are not admins when it would turn the tab on for an active client, and offers it to an admin", async () => {
    const active = { ...WENDOVER, archived: false, tl_on: false, by: ["website"] };
    who.db.answer = (body) => body.action === "company.find"
      ? { data: { matches: [active] }, error: null }
      : { data: { client_id: "c-wen", created: false, restored: false }, error: null };
    who.auth = staff;
    const view = at();
    fireEvent.click(await screen.findByRole("button", { name: /Add a company/ }));
    type(/Company name/, "Wendover Housing Partners");
    const use = await within(dialog()).findByRole("button", { name: /Use this one/ });
    expect(use).toBeDisabled();
    expect(within(dialog()).getByText("An admin turns thought leadership on for an existing client.")).toBeInTheDocument();
    view.unmount();
    who.auth = { ...staff, isAdmin: true };
    at();
    fireEvent.click(await screen.findByRole("button", { name: /Add a company/ }));
    type(/Company name/, "Wendover Housing Partners");
    expect(await within(dialog()).findByRole("button", { name: /Use this one/ })).toBeEnabled();
  });

  it("adds a new company when nothing matches, and opens it", async () => {
    who.auth = staff;
    who.db.answer = (body) => body.action === "company.find"
      ? { data: { matches: [] }, error: null }
      : { data: { client_id: "c-new", created: true, restored: false }, error: null };
    at();
    fireEvent.click(await screen.findByRole("button", { name: /Add a company/ }));
    type(/Company name/, "Northgate Homes");
    type(/Website/, "northgatehomes.org");
    await waitFor(() => expect(calls("company.find").length).toBeGreaterThan(0));
    const add = await within(dialog()).findByRole("button", { name: /Add as a new company/ });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/clients/c-new/thought-leadership"));
    expect(calls("company.add")).toEqual([{ action: "company.add", name: "Northgate Homes", website: "northgatehomes.org", linkedin: "" }]);
  });

  it("asks before adding a company whose name only looks like a client's", async () => {
    who.auth = staff;
    who.db.answer = (body) => body.action === "company.find"
      ? { data: { matches: [{ ...WENDOVER, archived: false, by: ["name"] }] }, error: null }
      : { data: { client_id: "c-farm", created: true, restored: false }, error: null };
    at();
    fireEvent.click(await screen.findByRole("button", { name: /Add a company/ }));
    type(/Company name/, "Wendover Farms");
    await within(dialog()).findByText("Wendover Housing Partners");
    expect(within(dialog()).queryByRole("button", { name: /^Add as a new company/ })).toBeNull();
    fireEvent.click(within(dialog()).getByRole("button", { name: /different company/ }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/clients/c-farm/thought-leadership"));
    expect(calls("company.add")[0]).toMatchObject({ name: "Wendover Farms", new_anyway: true });
  });

  it("says nothing about the tool itself", async () => {
    who.auth = staff;
    who.db.answer = () => ({ data: { matches: [] }, error: null });
    at();
    fireEvent.click(await screen.findByRole("button", { name: /Add a company/ }));
    type(/Company name/, "Northgate Homes");
    await within(dialog()).findByRole("button", { name: /Add as a new company/ });
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});
