/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// QA 15 Dec 2026 (R12): Open on a report deck, and Download OpenAPI JSON, started their work and let go of its
// promise, so the button never showed it was working. A slow link or download now shows the button busy.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/lib/quietSend", async (orig) => ({ ...(await orig<any>()), sendQuietly: (send: any) => Promise.resolve(send()) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isAdmin: true, isMoburstStaff: true, isClient: false, user: { name: "Staff", email: "staff@example.com" }, isGosSession: false }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: () => undefined, useToast: () => ({ toast: () => undefined }) }));
vi.mock("sonner", () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, actions }: any) => <main><h1>{title}</h1><div>{actions}</div>{children}</main> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { access_token: "jwt" } } }) },
  from: () => { const q: any = { select: () => q, eq: () => q, is: () => q, order: () => q, then: (ok: any) => Promise.resolve({ data: [{ id: "d1", title: "October deck", kind: "deck", file_path: "r1/october.pdf", link: null, created_at: "2026-11-01T00:00:00Z" }], error: null }).then(ok) }; return q; },
  // A link that never comes: the file is still being asked for.
  storage: { from: () => ({ createSignedUrl: () => new Promise(() => undefined) }) },
} }));
import { ReportDecks } from "@/components/reports/ReportDecks";
import ApiPage from "@/pages/ApiPage";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });

describe("R12 two buttons that started work and let go of it", () => {
  it("Open on a deck file is busy while its link is being made", async () => {
    vi.spyOn(window, "open").mockImplementation(() => ({ close: vi.fn(), location: { href: "" } }) as any);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<QueryClientProvider client={qc}><ReportDecks reportId="r1" kind="social" /></QueryClientProvider>);
    const open = await screen.findByRole("button", { name: "Open October deck" });
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByRole("button", { name: "Open October deck" })).toHaveAttribute("aria-busy", "true"));
  });

  it("Download OpenAPI JSON is busy while the document is being fetched", async () => {
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/api-access"]}><ApiPage /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Download OpenAPI JSON/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Download OpenAPI JSON/ })).toHaveAttribute("aria-busy", "true"));
  });
});
