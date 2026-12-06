// QA 6 Dec 2026, TLS-05: staff can record that a linked person's approved post went out (Mark as posted).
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
const approved = { id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "approved", planned_for: inDays(2), hook: "Hook", body: "Body", hashtags: [], image_path: null, image_source: null, current_version_id: "v2", approved_version_id: "v2" };
beforeEach(() => seed({ ...base, user_id: "u-gilad" }, [approved]));
describe("TLS-05", () => {
  it("gives staff a way to record that an approved post went out (Mark as posted), as the Next step says Post it", async () => {
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).toMatch(/Post it/);
    fireEvent.click(within(next).getByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    // Mark as posted leads the piece for staff when LinkedIn posting is not set up, and finishes it.
    fireEvent.click(await within(dialog).findByRole("button", { name: "Mark as posted" }));
    fireEvent.change(await screen.findByLabelText("The post's link on LinkedIn"), { target: { value: "https://www.linkedin.com/feed/update/urn:li:activity:1" } });
    const buttons = screen.getAllByRole("button", { name: "Mark as posted" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "piece.mark_posted" && c.body.piece_id === "pc1")).toBe(true));
  });

  it("gives staff the same for an approved article (Save the link)", async () => {
    seed({ ...base, user_id: "u-gilad" }, [{ ...approved, kind: "article", title: "An article", sections: [{ heading: "H", body: "B" }] }]);
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    fireEvent.click(within(next).getByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("button", { name: "Save the link" })).toBeTruthy();
  });

  it("does not offer Mark as posted to staff before the person has approved the piece", async () => {
    seed({ ...base, user_id: "u-gilad" }, [{ ...approved, status: "draft", approved_version_id: null }]);
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    fireEvent.click(within(next).getByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("button", { name: /^Send to/ });
    expect(within(dialog).queryByRole("button", { name: "Mark as posted" })).toBeNull();
  });
});
