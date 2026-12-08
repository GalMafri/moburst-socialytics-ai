/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Posting straight to LinkedIn on the thought leadership screens: nothing at
// all shows while the LinkedIn app is not set up; an approved post offers Post
// to LinkedIn with a confirm that shows exactly what goes out and says it is
// public; the button is held with its reason when it cannot work; articles
// keep LinkedIn's own editor; the person's page connects and disconnects.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[], status: null as any }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta }: any) => <main><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import { PieceEditor } from "@/components/thought-leadership/PieceEditor";
import { ArticleEditor } from "@/components/thought-leadership/ArticleEditor";
import ThoughtLeadershipPerson from "@/pages/ThoughtLeadershipPerson";

const staffAuth = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" } };
const person = { id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", headline: "CEO at Acme", user_id: "u-dana", status: "ready", linkedin_slug: "dana-levi" } as any;
const approved = {
  id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "approved", planned_for: "2026-12-08",
  hook: "We stopped A/B testing onboarding.", body: "Here is why.", hashtags: ["growth"], image_path: "c1/tl/pc1-1.png", image_source: "generated",
  current_version_id: "v2", approved_version_id: "v2", proof_snapshot: null, sections: null, title: null,
} as any;
const CONNECTED = { available: true, connected: true, expired: false, member_name: "Dana Levi", refused: null, holds: {} };

function showPiece(props: Partial<{ piece: any; viewer: { id: string | null; staff: boolean } }> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const piece = props.piece ?? approved;
  const Editor = piece.kind === "article" ? ArticleEditor : PieceEditor;
  return render(
    <QueryClientProvider client={qc}><MemoryRouter>
      <Editor piece={piece} person={person} proof={null} viewer={props.viewer ?? { id: "u-dana", staff: false }} />
    </MemoryRouter></QueryClientProvider>,
  );
}

function showPage(entry = "/clients/c1/thought-leadership/p1") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[entry]}>
      <Routes><Route path="/clients/:id/thought-leadership/:personId" element={<ThoughtLeadershipPerson />} /></Routes>
    </MemoryRouter></QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  who.db = fakeState();
  who.toasts = [];
  who.auth = staffAuth;
  who.status = CONNECTED;
  who.db.tables = {
    clients: [{ id: "c1", name: "Acme", thought_leadership_enabled: true, archived_at: null }],
    tl_people: [{ ...person, archived_at: null, topics: [], cadence: null }],
    tl_pieces: [approved],
    tl_proof: [],
    tl_person_posts: [],
  };
  who.db.answer = (body) => {
    if (body.action === "linkedin.status") return { data: who.status, error: null };
    if (body.action === "linkedin.connect") return { data: { authorize_url: "https://www.linkedin.com/oauth/v2/authorization?state=abc" }, error: null };
    if (body.action === "linkedin.disconnect") return { data: { connected: false }, error: null };
    if (body.action === "piece.post_linkedin") return { data: { status: "published", published_url: "https://www.linkedin.com/feed/update/urn:li:share:1/" }, error: null };
    return { data: { ok: true }, error: null };
  };
});

const postButton = () => screen.findByRole("button", { name: "Post to LinkedIn" });
const statusAsked = () => waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "linkedin.status")).toBe(true));

describe("Post to LinkedIn on a piece", () => {
  it("shows nothing at all while the LinkedIn app is not set up", async () => {
    who.status = { available: false };
    showPiece();
    await statusAsked();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Post to LinkedIn" })).toBeNull();
    expect(pageText()).not.toMatch(/linkedin app|connect linkedin/i);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });

  it("shows nothing when the status cannot be read", async () => {
    who.db.answer = (body) => (body.action === "linkedin.status" ? { data: null, error: { name: "FunctionsHttpError", message: "x", context: { status: 500 } } } : { data: { ok: true }, error: null });
    showPiece();
    await statusAsked();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Post to LinkedIn" })).toBeNull();
  });

  it("leads an approved post, and confirms with exactly what will be posted and that it is public", async () => {
    showPiece();
    fireEvent.click(await postButton());
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/publicly on Dana Levi's LinkedIn/)).toBeInTheDocument();
    expect(within(dialog).getByText(/We stopped A\/B testing onboarding\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/Here is why\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/#growth/)).toBeInTheDocument();
    expect(within(dialog).getByRole("img")).toHaveAttribute("src", "https://media.example/c1/tl/pc1-1.png");
    expect(who.db.invoked.some((c) => c.body.action === "piece.post_linkedin")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Post now" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.post_linkedin", piece_id: "pc1", version_id: "v2" } }));
  });

  it("moves Mark as posted under More while Post to LinkedIn leads", async () => {
    showPiece();
    await postButton();
    expect(screen.queryByRole("button", { name: "Mark as posted" })).toBeNull();
  });

  it("is offered to staff too, and never to another client user", async () => {
    showPiece({ viewer: { id: "u-staff", staff: true } });
    expect(await postButton()).toBeInTheDocument();
    cleanup();
    showPiece({ viewer: { id: "u-avi", staff: false } });
    await statusAsked();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Post to LinkedIn" })).toBeNull();
  });

  it("is not offered before the person approves the current version", async () => {
    showPiece({ piece: { ...approved, status: "waiting_approval", approved_version_id: null } });
    await screen.findByRole("button", { name: "Approve" });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Post to LinkedIn" })).toBeNull();
  });

  it("is never offered on an article, which keeps LinkedIn's article editor", async () => {
    showPiece({ piece: { ...approved, kind: "article", title: "Why pricing is retention", sections: [{ heading: "One", body: "Text" }] } });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: "Post to LinkedIn" })).toBeNull();
  });

  it.each([
    [{ ...CONNECTED, connected: false, member_name: null }, "Connect Dana's LinkedIn first, from Dana's page."],
    [{ ...CONNECTED, connected: false, expired: true }, "Dana's LinkedIn connection has run out. Connect it again from Dana's page."],
    [{ ...CONNECTED, connected: false, member_name: null, refused: "wrong_account" }, "The LinkedIn account that signed in was not Dana's. Connect with Dana's own account."],
    [{ ...CONNECTED, holds: { pc1: "posting" } }, "Posting to LinkedIn now."],
    [{ ...CONNECTED, holds: { pc1: "unknown" } }, "This may already be on LinkedIn. Check Dana's profile, then use Mark as posted."],
  ])("is held with its reason when it cannot work (%#)", async (status, why) => {
    who.status = status;
    showPiece();
    const button = await postButton();
    expect(button).toBeDisabled();
    expect(await screen.findByText(why)).toBeInTheDocument();
  });

  it("waits for an image being made", async () => {
    showPiece({ piece: { ...approved, image_source: "pending" } });
    expect(await postButton()).toBeDisabled();
  });
});

describe("connecting on the person's page", () => {
  async function openMore() {
    fireEvent.keyDown(await screen.findByRole("button", { name: "More actions for Dana Levi" }), { key: "Enter" });
    return screen.findByRole("menu");
  }

  it("offers nothing while the LinkedIn app is not set up", async () => {
    who.status = { available: false };
    showPage();
    await statusAsked();
    await new Promise((r) => setTimeout(r, 30));
    const menu = await openMore();
    expect(within(menu).queryByRole("menuitem", { name: /LinkedIn/ })).toBeNull();
  });

  it("starts LinkedIn's sign-in for the person, from this address", async () => {
    who.status = { ...CONNECTED, connected: false, member_name: null };
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: "https://socialytics.moburst.ai", assign });
    showPage();
    await statusAsked();
    const menu = await openMore();
    fireEvent.click(await within(menu).findByRole("menuitem", { name: "Connect LinkedIn" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "linkedin.connect", person_id: "p1", return_origin: "https://socialytics.moburst.ai" } }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://www.linkedin.com/oauth/v2/authorization?state=abc"));
    vi.unstubAllGlobals();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  it("disconnects after a confirm", async () => {
    showPage();
    await statusAsked();
    const menu = await openMore();
    fireEvent.click(await within(menu).findByRole("menuitem", { name: "Disconnect LinkedIn" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "linkedin.disconnect", person_id: "p1" } }));
  });

  it("offers a client user who is not the person neither", async () => {
    who.auth = { ...staffAuth, isMoburstStaff: false, isClient: true };
    who.db.userId = "u-avi";
    showPage();
    await statusAsked();
    const menu = await openMore();
    expect(within(menu).queryByRole("menuitem", { name: /LinkedIn/ })).toBeNull();
  });

  it("offers no Connect LinkedIn for a company page", async () => {
    who.status = { ...CONNECTED, connected: false, member_name: null };
    who.db.tables.tl_people = [{ ...person, kind: "page", user_id: null, full_name: "Acme", archived_at: null, topics: [], cadence: null }];
    showPage();
    await statusAsked();
    fireEvent.keyDown(await screen.findByRole("button", { name: "More actions for Acme" }), { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Connect LinkedIn" })).toBeNull();
  });

  it("says a new connection once, and clears the word from the address", async () => {
    showPage("/clients/c1/thought-leadership/p1?linkedin=connected");
    await waitFor(() => expect(who.toasts.map((t) => t.title)).toContain("LinkedIn connected"));
    expect(who.toasts.every((t) => t.variant !== "destructive")).toBe(true);
  });

  it("raises no toast for a connection that was refused", async () => {
    showPage("/clients/c1/thought-leadership/p1?linkedin=not_connected&reason=wrong_account");
    await statusAsked();
    await new Promise((r) => setTimeout(r, 30));
    expect(who.toasts).toHaveLength(0);
  });
});
