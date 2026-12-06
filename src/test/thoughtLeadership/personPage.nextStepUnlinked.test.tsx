// QA 6 Dec 2026, TLS-01: the Next step never tells staff to send a draft to a person with no account to send it to.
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
const draft = { id: "d1", person_id: "p1", client_id: "c1", kind: "post", status: "draft", planned_for: inDays(2), hook: "Paid installs are a tax", body: "Body", hashtags: [], image_path: null, image_source: null, current_version_id: "v1", updated_at: "2026-12-01T10:00:00Z" };
beforeEach(() => seed({ ...base, user_id: null }, [draft]));
describe("TLS-01", () => {
  it("does not tell staff to send a draft to a person who has no account to send it to", async () => {
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    fireEvent.click(within(next).getByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    // The piece offers no Send for an unlinked person...
    expect(within(dialog).queryByRole("button", { name: /^Send to/ })).toBeNull();
    // ...so the banner must not promise it.
    expect(next.textContent).not.toMatch(/send it to/i);
  });

  it("tells staff what they can do for a person with no account: review it, post it for them, mark it as posted", async () => {
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).toMatch(/Review the draft, post it for Gilad and mark it as posted/);
  });

  it("still says send it to the person when the person has an account", async () => {
    seed({ ...base, user_id: "u-gilad" }, [draft]);
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).toMatch(/send it to Gilad/);
  });
});
