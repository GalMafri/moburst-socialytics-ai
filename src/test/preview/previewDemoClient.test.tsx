/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles, after src/test/preview/previewWrongClient.test.tsx. */
// QA 2 Dec 2026, F2-03: Preview as a client does not offer demo clients. In the preview the person holds the
// client role, so is_admin() is false and the policy "Demo clients are for admins only"
// (20261006120000_demo_rows_admin_only.sql) hides the demo and all its rows: its preview was an empty account.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, userRole: "admin", isAdmin: true, isMoburstStaff: true, isClient: false, user: { name: "Dana", email: "d@example.com" }, refreshIdentity: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => {
  // What an admin's read of clients returns: demo clients are visible to admins (row access).
  const CLIENTS = [
    { id: "c-demo", name: "Aranelli", demo_job_id: "job-1" },
    { id: "c-real", name: "Bader Law", demo_job_id: null },
  ];
  const rows = (): any => { const b: any = new Proxy({}, { get: (_t, p) => (p === "then" ? (ok: any, bad: any) => Promise.resolve({ data: CLIENTS, error: null }).then(ok, bad) : () => b) }); return b; };
  return { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) }, from: () => rows(), functions: { invoke: vi.fn() } } };
});
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => <select aria-label="Client" value={value} onChange={(e) => onValueChange(e.target.value)}><option value="">Choose a client</option>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null, SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}));
import { PreviewAsClient } from "@/components/preview/PreviewAsClient";

describe("F2-03 preview client choice", () => {
  it("does not offer a demo client, whose preview can show nothing", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<MemoryRouter><QueryClientProvider client={qc}><PreviewAsClient /></QueryClientProvider></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Preview as a client" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Bader Law" });
    expect(within(dialog).queryByRole("option", { name: "Aranelli" })).not.toBeInTheDocument();
  });
});
