// QA 6 Dec 2026, TLS-04: the Next step never promises Write the draft when the piece cannot offer it (spend off).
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
const idea = { id: "i1", person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: inDays(9), title: "An idea", angle: "An idea", hook: null, body: null, hashtags: [], image_path: null, image_source: null };
beforeEach(() => seed({ ...base, user_id: "u-g" }, [idea]));
describe("TLS-04", () => {
  it("does not lead with Write the draft when spend is off and the piece has no such button", async () => {
    who.db.spend = false;
    page();
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    await screen.findByText("Planned");
    expect(screen.queryByRole("region", { name: "Next step" })).toBeNull();
    expect(screen.queryByText(/Write the draft/)).toBeNull();
  });

  it("leads with Write the draft while spend is on, and the piece offers it", async () => {
    who.db.spend = true;
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).toMatch(/Write the draft/);
    fireEvent.click(within(next).getByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("button", { name: "Write the draft" })).toBeTruthy();
  });

  it("still leads with a step that costs nothing when spend is off", async () => {
    who.db.spend = false;
    seed({ ...base, user_id: "u-g" }, [idea, { ...idea, id: "d1", status: "draft", planned_for: inDays(3), hook: "A written draft", body: "Body", current_version_id: "v1" }]);
    who.db.spend = false;
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).toMatch(/Review the draft/);
  });
});
