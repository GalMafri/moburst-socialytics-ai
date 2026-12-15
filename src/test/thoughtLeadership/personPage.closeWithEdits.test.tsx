/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// QA 15 Dec 2026, TL2: Esc, a click outside or the close button closed the piece workspace and threw away typed words
// without a word. With words typed and not saved, the page now asks first.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title }: any) => <main><h1>{title}</h1>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import ThoughtLeadershipPerson from "@/pages/ThoughtLeadershipPerson";

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" } };

function openPiece() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/c1/thought-leadership/p1?piece=pc1"]}>
      <Routes>
        <Route path="/clients/:id/thought-leadership/:personId" element={<ThoughtLeadershipPerson />} />
      </Routes>
    </MemoryRouter></QueryClientProvider>,
  );
}

const workspace = () => screen.queryByTestId("piece-workspace");
const escape = () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

beforeEach(() => {
  who.auth = staff;
  who.db = fakeState();
  who.toasts = [];
  who.db.tables = {
    clients: [{ id: "c1", name: "Acme", thought_leadership_enabled: true, archived_at: null }],
    tl_people: [{
      id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", headline: "CEO at Acme", user_id: "u-dana", status: "ready", archived_at: null, auto_draft: true,
      cadence: { posts_per_week: 2, articles_per_month: 1 }, topics: [], voice: { platforms: {}, corrections: [] }, performance: { statements: [] }, look: { synthesis: null, reference_paths: [] },
    }],
    tl_pieces: [
      { id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: inDays(2), hook: "Why we stopped A/B testing onboarding", body: "Body", hashtags: [], current_version_id: "v1", approved_version_id: null, image_source: "none" },
    ],
    tl_proof: [],
    tl_person_posts: [],
  };
  who.db.answer = () => ({ data: { ok: true }, error: null });
});

describe("closing a piece's workspace", () => {
  it("closes at once when nothing was typed", async () => {
    openPiece();
    await screen.findByTestId("piece-workspace");
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    escape();
    await waitFor(() => expect(workspace()).toBeNull());
  });

  it("asks before it closes with typed words, and keeps them when the person cancels", async () => {
    openPiece();
    await screen.findByTestId("piece-workspace");
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Words I typed." } });
    escape();
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent(/Discard your changes\?/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(workspace()).not.toBeNull();
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("Words I typed.");
  });

  it("closes and drops the words when the person says to discard them", async () => {
    openPiece();
    await screen.findByTestId("piece-workspace");
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Words I typed." } });
    escape();
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(workspace()).toBeNull());
  });

  it("does not ask again after the words were saved", async () => {
    openPiece();
    await screen.findByTestId("piece-workspace");
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Words I typed." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByLabelText("Body")).toBeNull());
    escape();
    await waitFor(() => expect(workspace()).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
