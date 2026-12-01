/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta }: any) => <main><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import ThoughtLeadershipPerson from "@/pages/ThoughtLeadershipPerson";
import { STUCK_MS, useStuckSweep } from "@/hooks/useThoughtLeadership";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" } };
const client = { ...staff, isMoburstStaff: false, isClient: true, user: { name: "Dana" } };

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/c1/thought-leadership/p1"]}>
      <Routes>
        <Route path="/clients/:id/thought-leadership/:personId" element={<ThoughtLeadershipPerson />} />
        <Route path="/clients/:id/thought-leadership" element={<p>People list</p>} />
      </Routes>
    </MemoryRouter></QueryClientProvider>,
  );
}

/** Opens the person's More menu and returns it. */
async function openMore() {
  const more = await screen.findByRole("button", { name: "More actions for Dana Levi" });
  fireEvent.keyDown(more, { key: "Enter" });
  return screen.findByRole("menu");
}

beforeEach(() => {
  who.db = fakeState();
  who.toasts = [];
  who.db.tables = {
    clients: [{ id: "c1", name: "Acme", thought_leadership_enabled: true, archived_at: null }],
    tl_people: [{
      id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", headline: "CEO at Acme", user_id: "u-dana", status: "ready", archived_at: null, auto_draft: true,
      cadence: { posts_per_week: 2, articles_per_month: 1 }, topics: [{ name: "Product-led growth", state: "learned" }, { name: "Pricing", state: "pinned" }],
      voice: { platforms: { linkedin: { summary: "Direct and warm.", opening: "Opens with a number.", length: "Short posts.", structure: "One idea, three short paragraphs." } }, corrections: ["No emojis."] },
      performance: { statements: [{ text: "Text-only posts get about twice the usual engagement", posts: 20 }] },
      look: { synthesis: { imagery_style: "Clean product shots" }, reference_paths: [] },
    }],
    tl_pieces: [
      { id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: "2026-12-08", hook: "Why we stopped A/B testing onboarding", body: "Body", hashtags: [], current_version_id: "v1", approved_version_id: null, image_source: "none", proof_id: "pr1", proof_snapshot: { kind: "proof", id: "pr1", title: "Study", url: "https://news.example.com/x", facts: [] } },
      { id: "pc2", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: "2026-12-10", hook: "What 40k support tickets taught us", body: "Body", hashtags: [], current_version_id: "v1", approved_version_id: null, image_source: "none" },
      { id: "pc3", person_id: "p1", client_id: "c1", kind: "article", status: "idea", planned_for: "2026-12-14", title: "The case against vanity retention metrics", angle: "Vanity", hashtags: [], image_source: null },
      { id: "pc4", person_id: "p1", client_id: "c1", kind: "post", status: "published", planned_for: "2026-11-20", hook: "An older post", published_url: "https://www.linkedin.com/feed/update/1", published_at: "2026-11-20T10:00:00Z", hashtags: [] },
    ],
    tl_proof: [{ id: "pr1", client_id: "c1", url: "https://news.example.com/x", title: "Study", outside_domain: true, status: "read", removed_at: null, facts: [] }],
  };
  who.db.answer = (body) => body.action === "person.linkable_users"
    ? { data: { users: [{ user_id: "u-dana", name: "Dana Levi", email: "dana@acme.com", staff: false }] }, error: null }
    : { data: { ok: true }, error: null };
});

describe("a person's page", () => {
  it("sweeps the client's stuck work when it opens, with no spend", async () => {
    who.auth = staff;
    open();
    await screen.findByRole("heading", { name: /Dana Levi/ });
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "client.sweep", client_id: "c1" } }));
    expect(who.db.invoked.filter((c) => c.body.action === "client.sweep")).toHaveLength(1);
  });

  it("offers Extend the plan and Read posts again while spend is on", async () => {
    who.auth = staff;
    open();
    expect(await screen.findByRole("button", { name: "Extend the plan" })).toBeInTheDocument();
    await openMore();
    expect(screen.getByRole("menuitem", { name: "Read posts again" })).toBeInTheDocument();
  });

  it("leads with Extend the plan and keeps the other person actions in the More menu, Delete styled as destructive", async () => {
    who.auth = { ...staff, isAdmin: true };
    open();
    const extend = await screen.findByRole("button", { name: "Extend the plan" });
    for (const name of ["Read posts again", "Link to an account", "Archive", "Delete person"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(extend).toBeEnabled();
    const menu = await openMore();
    const items = within(menu).getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["Read posts again", "Link to an account", "Archive", "Delete person"]);
    expect(within(menu).getByRole("menuitem", { name: "Delete person" }).className).toMatch(/text-destructive/);
  });

  it("shows the person's figures above the tabs", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces.push({ id: "pc6", person_id: "p1", client_id: "c1", kind: "post", status: "published", planned_for: "2026-12-01", hook: "Posted this month", published_url: "https://www.linkedin.com/feed/update/2", published_at: new Date().toISOString(), hashtags: [] });
    open();
    const figures = await screen.findByRole("region", { name: "Figures" });
    const figure = async (label: string) => within(figures).getByText(label).closest("div")!.parentElement!.textContent;
    expect(await figure("Planned")).toMatch(/Planned3/);
    expect(await figure("Drafts")).toMatch(/Drafts2/);
    expect(await figure("Waiting for approval")).toMatch(/Waiting for approval2/);
    expect(await figure("Published this month")).toMatch(/Published this month1/);
  });

  it("shows the plan as cards with the piece's image when it has one, a placeholder when not, and a coloured state", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces[0].image_path = "c1/tl/pc1-1.png";
    open();
    await screen.findByRole("region", { name: "Figures" });
    const plan = within(screen.getByRole("tabpanel", { name: "Plan" }));
    const card = plan.getByText("Why we stopped A/B testing onboarding").closest("button")!;
    expect(within(card).getByTestId("piece-thumb")).toHaveAttribute("src", "https://media.example/c1/tl/pc1-1.png");
    expect(within(card).getByText("Waiting").closest("div")!.className).toMatch(/text-warning/);
    const other = plan.getByText("What 40k support tickets taught us").closest("button")!;
    expect(within(other).queryByTestId("piece-thumb")).toBeNull();
    expect(within(other).getByTestId("piece-thumb-empty")).toBeInTheDocument();
    expect(within(plan.getByText("The case against vanity retention metrics").closest("button")!).getByText("Idea").closest("div")!.className).toMatch(/text-info/);
  });

  it("spreads a week's cards across the full width, keeps titles to two lines with the whole title kept, and gives a piece without an image a short placeholder", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces[1].image_source = "pending";
    open();
    await screen.findByRole("region", { name: "Figures" });
    const plan = within(screen.getByRole("tabpanel", { name: "Plan" }));
    expect(plan.getAllByRole("list")[0].className).toMatch(/auto-fit/);
    const title = plan.getByText("The case against vanity retention metrics");
    expect(title.className).toMatch(/line-clamp-2/);
    expect(title).toHaveAttribute("title", "The case against vanity retention metrics");
    const idea = within(title.closest("button")!).getByTestId("piece-thumb-empty");
    expect(idea.className).toMatch(/h-24/);
    expect(idea.querySelector(".animate-spin")).toBeNull();
    const making = within(plan.getByText("What 40k support tickets taught us").closest("button")!).getByTestId("piece-thumb-empty");
    expect(making.querySelector(".animate-spin")).not.toBeNull();
  });

  it("opens a piece in its editor from its card", async () => {
    who.auth = staff;
    open();
    await screen.findByRole("region", { name: "Figures" });
    fireEvent.click(within(screen.getByRole("tabpanel", { name: "Plan" })).getByText("Why we stopped A/B testing onboarding").closest("button")!);
    expect(await screen.findByRole("article", { name: "LinkedIn preview" })).toBeInTheDocument();
  });

  it("hides the paid buttons quietly while spend is off, and keeps the rest", async () => {
    who.auth = staff;
    who.db.spend = false;
    open();
    await screen.findByRole("heading", { name: /Dana Levi/ });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Extend the plan" })).toBeNull();
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Read posts again" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument();
    expect(pageText()).not.toMatch(TOOL_STATE);
  });

  it("says what Auto-draft does without promising when", async () => {
    who.auth = staff;
    open();
    expect(await screen.findByText("Write planned pieces automatically")).toBeInTheDocument();
    expect(pageText()).not.toMatch(/ahead of their date/);
  });

  it("has the four tabs and the week's plan", async () => {
    who.auth = staff;
    open();
    for (const tab of ["Plan", "Drafts", "Published", "Voice and topics"]) expect(await screen.findByRole("tab", { name: tab })).toBeInTheDocument();
    expect(screen.getAllByText("Why we stopped A/B testing onboarding").length).toBeGreaterThan(0);
    expect(screen.getAllByText("The case against vanity retention metrics").length).toBeGreaterThan(0);
  });

  it("shows the linked person how many pieces wait for them", async () => {
    who.auth = client;
    who.db.userId = "u-dana";
    open();
    expect(await screen.findByText("2 waiting for Dana")).toBeInTheDocument();
  });

  it("shows no waiting count to someone the person is not linked to", async () => {
    who.auth = staff;
    open();
    await screen.findByRole("heading", { name: /Dana Levi/ });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/waiting for Dana$/)).toBeNull();
  });

  it("offers the link dialog to staff, with the accounts the function lists", async () => {
    who.auth = staff;
    open();
    await openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Link to an account" }));
    expect(await screen.findByText(/dana@acme\.com/)).toBeInTheDocument();
    expect(who.db.invoked.some((c) => c.body.action === "person.linkable_users" && c.body.person_id === "p1")).toBe(true);
  });

  it("keeps a long account list in its own scrolling box, with a search, so Save stays on screen", async () => {
    who.auth = staff;
    const many = Array.from({ length: 30 }, (_, i) => ({ user_id: `u-${i}`, name: `Person ${i}`, email: `p${i}@moburst.com`, staff: true }));
    who.db.answer = (body) => body.action === "person.linkable_users"
      ? { data: { users: [...many, { user_id: "u-dana", name: "Dana Levi", email: "dana@acme.com", staff: false }] }, error: null }
      : { data: { ok: true }, error: null };
    open();
    await openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Link to an account" }));
    await screen.findByText(/dana@acme\.com/);
    const list = screen.getByRole("group", { name: "Account" });
    expect(list.className).toMatch(/overflow-y-auto/);
    expect(list.className).toMatch(/max-h-/);
    fireEvent.change(screen.getByLabelText("Find an account"), { target: { value: "p3@" } });
    expect(screen.getByText(/p3@moburst\.com/)).toBeInTheDocument();
    expect(screen.queryByText(/dana@acme\.com/)).toBeNull();
    expect(screen.getByText("Nobody yet")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Person 3/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual(expect.objectContaining({ body: { action: "person.link", person_id: "p1", user_id: "u-3" } })));
  });

  it("never offers the link dialog to a client user", async () => {
    who.auth = client;
    who.db.userId = "u-dana";
    open();
    await screen.findByRole("heading", { name: /Dana Levi/ });
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Link to an account" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Link to an account" })).toBeNull();
  });

  it("shows what was learned, the topics with their controls, and the cadence", async () => {
    who.auth = staff;
    open();
    expect(await screen.findByText("Opens with a number.")).toBeInTheDocument();
    expect(screen.getByText("Text-only posts get about twice the usual engagement")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pin Product-led growth" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Drop Pricing" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Drop Pricing" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "person.update", person_id: "p1", topic: { name: "Pricing", state: "dropped" } } }));
  });

  it("offers an admin Delete person, which asks first, names the person, deletes and returns to the people list", async () => {
    who.auth = { ...staff, isAdmin: true };
    open();
    await openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete person" }));
    expect(await screen.findByText(/Dana Levi/, { selector: "h2" })).toBeInTheDocument();
    expect(screen.getByText(/posts, drafts and images/)).toBeInTheDocument();
    expect(who.db.invoked.some((c) => c.body.action === "person.delete")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "person.delete", person_id: "p1" } }));
    expect(await screen.findByText("People list")).toBeInTheDocument();
  });

  it("never offers Delete person to staff who are not admins, or to a client user", async () => {
    who.auth = staff;
    open();
    await screen.findByRole("heading", { name: /Dana Levi/ });
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Delete person" })).toBeNull();
    cleanup();
    who.auth = client;
    who.db.userId = "u-dana";
    open();
    await screen.findByRole("heading", { name: /Dana Levi/ });
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Delete person" })).toBeNull();
  });

  it("leaves discarded pieces out of the plan and the drafts", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces.push({ id: "pc5", person_id: "p1", client_id: "c1", kind: "post", status: "discarded", planned_for: "2026-12-09", hook: "A piece put aside", hashtags: [] });
    open();
    await screen.findAllByText("Why we stopped A/B testing onboarding");
    expect(screen.queryByText("A piece put aside")).toBeNull();
  });

  it("sweeps once more, with no spend, when a piece has been writing or waiting for its image for 5 minutes while the page is open", async () => {
    vi.useFakeTimers();
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      const sweeps = () => who.db.invoked.filter((c) => c.body.action === "client.sweep");
      const writing = [{ id: "pc1", status: "drafting", image_source: "none" }] as any;
      const view = renderHook(({ pieces }) => useStuckSweep("c1", pieces), { wrapper, initialProps: { pieces: writing } });
      await act(async () => { vi.advanceTimersByTime(STUCK_MS - 1000); });
      view.rerender({ pieces: [...writing] });
      await act(async () => { vi.advanceTimersByTime(500); });
      expect(sweeps()).toHaveLength(0);
      await act(async () => { vi.advanceTimersByTime(1000); });
      expect(sweeps()).toEqual([{ name: "thought-leadership", body: { action: "client.sweep", client_id: "c1" } }]);
      view.rerender({ pieces: [{ id: "pc2", status: "draft", image_source: "pending" }] as any });
      await act(async () => { vi.advanceTimersByTime(3 * STUCK_MS); });
      expect(sweeps()).toHaveLength(1);
      // Nothing under way: no sweep at all.
      const idle = renderHook(() => useStuckSweep("c1", [{ id: "pc3", status: "draft", image_source: "none" }] as any), { wrapper });
      await act(async () => { vi.advanceTimersByTime(3 * STUCK_MS); });
      expect(sweeps()).toHaveLength(1);
      idle.unmount();
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads plainly: no dashes and nothing about the tool's own state", async () => {
    who.auth = staff;
    open();
    await screen.findByText("Opens with a number.");
    expect(pageText()).not.toMatch(/[—–]/);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});
