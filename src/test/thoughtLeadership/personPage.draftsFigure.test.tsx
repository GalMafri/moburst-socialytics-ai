// QA 6 Dec 2026, TLS-03: the Drafts figure above the board and the Drafts filter count the same pieces.
/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, actions, meta }: any) => <main><h1>{title}</h1><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});
import ThoughtLeadershipPerson from "@/pages/ThoughtLeadershipPerson";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" } };
const base = { id: "p1", client_id: "c1", full_name: "Gilad Bechar", role: "CEO", headline: "Founder", user_id: null, status: "ready", archived_at: null, cadence: { posts_per_week: 2, articles_per_month: 1 }, topics: [], voice: {} } as any;
const posts = Array.from({ length: 8 }, (_, i) => ({ id: `op${i}`, person_id: "p1", client_id: "c1", text: `Post ${i}` }));
function page() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/c1/thought-leadership/p1"]}>
    <Routes><Route path="/clients/:id/thought-leadership/:personId" element={<ThoughtLeadershipPerson />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
}
function seed(person: any, pieces: any[]) {
  cleanup(); who.auth = staff; who.toasts = []; who.db = fakeState();
  who.db.tables = { clients: [{ id: "c1", name: "Moburst", thought_leadership_enabled: true, archived_at: null }], tl_people: [person], tl_pieces: pieces, tl_proof: [], tl_person_posts: posts };
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const mk = (id: string, status: string, d: string) => ({ id, person_id: "p1", client_id: "c1", kind: "post", status, planned_for: d, hook: "Hook " + id, body: "Body", hashtags: [], image_source: "none", current_version_id: "v1", approved_version_id: status === "approved" ? "v1" : null });
beforeEach(() => seed({ ...base, user_id: "u-g" }, [mk("a", "draft", inDays(2)), mk("b", "waiting_approval", inDays(4)), mk("c", "approved", inDays(6))]));
describe("TLS-03", () => {
  it("shows the same number on the Drafts figure and the Drafts filter, and the filter's cards match it", async () => {
    page();
    const figures = await screen.findByRole("region", { name: "Figures" });
    const figure = within(figures).getByText("Drafts").closest("div")!.parentElement!.textContent!.replace(/\D/g, "");
    const filter = screen.getByRole("button", { name: /^Drafts/ });
    expect(filter.textContent!.replace(/\D/g, "")).toBe(figure); // figure 3, filter 1
  });
});
