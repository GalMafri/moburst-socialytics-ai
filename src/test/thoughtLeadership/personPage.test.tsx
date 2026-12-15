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

/** A date this many days from today: pieces dated before today are set aside, so fixtures never use fixed dates. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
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
      look: { synthesis: { imagery_style: "Clean product shots", source_count: 2 }, reference_paths: [], photo_style: { summary: "Warm shots of the team's offices", framing: "Wide" } },
    }],
    tl_pieces: [
      { id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: inDays(2), hook: "Why we stopped A/B testing onboarding", body: "Body", hashtags: [], current_version_id: "v1", approved_version_id: null, image_source: "none", proof_id: "pr1", proof_snapshot: { kind: "proof", id: "pr1", title: "Study", url: "https://news.example.com/x", facts: [] } },
      { id: "pc2", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: inDays(4), hook: "What 40k support tickets taught us", body: "Body", hashtags: [], current_version_id: "v1", approved_version_id: null, image_source: "none" },
      { id: "pc3", person_id: "p1", client_id: "c1", kind: "article", status: "idea", planned_for: inDays(8), title: "The case against vanity retention metrics", angle: "Vanity", hashtags: [], image_source: null },
      { id: "pc4", person_id: "p1", client_id: "c1", kind: "post", status: "published", planned_for: "2026-11-20", hook: "An older post", published_url: "https://www.linkedin.com/feed/update/1", published_at: "2026-11-20T10:00:00Z", hashtags: [] },
    ],
    tl_proof: [{ id: "pr1", client_id: "c1", url: "https://news.example.com/x", title: "Study", outside_domain: true, status: "read", removed_at: null, facts: [] }],
    // Enough posts with text for a full plan (the plan job's THIN_POSTS is 5).
    tl_person_posts: Array.from({ length: 8 }, (_, i) => ({ id: `op${i}`, person_id: "p1", client_id: "c1", text: `Post ${i}` })),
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
    for (const name of ["Read posts again", "Change photo", "Link to an account", "Archive", "Delete person"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(extend).toBeEnabled();
    const menu = await openMore();
    const items = within(menu).getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["Read posts again", "Change photo", "Link to an account", "Archive", "Delete person"]);
    expect(within(menu).getByRole("menuitem", { name: "Delete person" }).className).toMatch(/text-destructive/);
  });

  it("shows the person's figures above the tabs", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces.push({ id: "pc6", person_id: "p1", client_id: "c1", kind: "post", status: "published", planned_for: "2026-12-01", hook: "Posted this month", published_url: "https://www.linkedin.com/feed/update/2", published_at: new Date().toISOString(), hashtags: [] });
    open();
    const figures = await screen.findByRole("region", { name: "Figures" });
    const figure = async (label: string) => within(figures).getByText(label).closest("div")!.parentElement!.textContent;
    expect(await figure("Planned")).toMatch(/Planned3/);
    // The Drafts figure counts what the Drafts filter counts: the two waiting pieces are Waiting, not Drafts (QA 6 Dec 2026, TLS-03).
    expect(await figure("Drafts")).toMatch(/Drafts0/);
    expect(await figure("Waiting for approval")).toMatch(/Waiting for approval2/);
    expect(await figure("Published this month")).toMatch(/Published this month1/);
  });

  // QA 2 Dec 2026, L6: nothing of a person with no linked account waits for approval (staff save the live link instead).
  it("shows Waiting for approval only for a person with a linked account", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].user_id = null;
    for (const p of who.db.tables.tl_pieces) if (p.status === "waiting_approval") p.status = "draft";
    open();
    const figures = await screen.findByRole("region", { name: "Figures" });
    expect(within(figures).queryByText("Waiting for approval")).toBeNull();
    expect(within(figures).getByText("Planned")).toBeInTheDocument();
    expect(within(figures).getByText("Drafts")).toBeInTheDocument();
    expect(within(figures).getByText("Published this month")).toBeInTheDocument();
  });

  it("shows the plan as cards with the piece's whole image when it has one, nothing in its place when not, and a coloured state", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces[0].image_path = "c1/tl/pc1-1.png";
    open();
    await screen.findByRole("region", { name: "Figures" });
    const plan = within(screen.getByRole("tabpanel", { name: "Plan" }));
    const card = plan.getByText("Why we stopped A/B testing onboarding").closest("li")!;
    const img = within(card).getByTestId("piece-thumb");
    expect(img).toHaveAttribute("src", "https://media.example/c1/tl/pc1-1.png");
    // The images carry their own headline: shown whole, never cropped.
    expect(img.className).toMatch(/object-contain/);
    expect(img.className).not.toMatch(/object-cover/);
    // The frame has the images' own 16:9 shape (they are made 2752x1536): no black bars, no crop (2 Dec 2026).
    expect(img.parentElement!.className).toMatch(/aspect-video/);
    expect(img.parentElement!.className).not.toMatch(/aspect-square/);
    expect(within(card).getByText("Waiting").closest("div")!.className).toMatch(/text-warning/);
    const other = plan.getByText("What 40k support tickets taught us").closest("button")!;
    expect(within(other).queryByTestId("piece-thumb")).toBeNull();
    expect(within(other).queryByTestId("piece-thumb-empty")).toBeNull();
    // An idea is a dashed card with a bulb, never one that passes for a draft.
    const idea = plan.getByText("The case against vanity retention metrics").closest("li")!;
    expect(idea).toHaveAttribute("data-kind", "idea");
    expect(within(idea).getByTestId("piece-cover").className).toMatch(/border-dashed/);
    expect(within(idea).getAllByText("Idea").some((el) => /text-info/.test(el.closest("div")!.className))).toBe(true);
    // The row opens with its date as a calendar tile: weekday and day of the month.
    expect(within(idea).getByTestId("piece-date").textContent).toMatch(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\d{1,2}/);
  });

  // 6 Dec 2026, owner: "this page is just a wall of text". Each piece is one agenda row: the title on at most two
  // lines with the whole of it as its tooltip (and in the piece's panel), no copy under it, and a spinner tile while
  // its image is made.
  it("shows each piece as one full-width row with a short title, and no copy under it", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces[1].image_source = "pending";
    who.db.tables.tl_pieces[2].title = "The case against vanity retention metrics, and what boards should ask for instead when commissions and churn move together";
    open();
    await screen.findByRole("region", { name: "Figures" });
    const plan = within(screen.getByRole("tabpanel", { name: "Plan" }));
    expect(plan.getAllByRole("list")[0].className).toBe("grid gap-2");
    const title = plan.getByText(/The case against vanity retention metrics, and what boards/);
    expect(title.className).toMatch(/line-clamp-2/);
    expect(title).toHaveAttribute("title", who.db.tables.tl_pieces[2].title);
    const ideaRow = title.closest("button")!;
    expect(within(ideaRow).queryByTestId("piece-thumb-empty")).toBeNull();
    expect(ideaRow.querySelector(".animate-spin")).toBeNull();
    expect(ideaRow.querySelector("[data-testid='cover-line']")).toBeNull();
    const making = within(plan.getByText("What 40k support tickets taught us").closest("button")!).getByTestId("piece-thumb-making");
    expect(making.querySelector(".animate-spin")).not.toBeNull();
  });

  // Every group (Date passed, each week) is the same full-width list of rows, one under the other, so rows line up
  // and no row is left half empty (6 Dec 2026: the card grid left the right half of most weeks blank).
  it("lays every group out as the same full-width list of rows", async () => {
    who.auth = staff;
    const monday = (iso: string) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
    const base = monday(inDays(7));
    const day = (offset: number) => { const t = new Date(`${base}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + offset); return t.toISOString().slice(0, 10); };
    const mk = (id: string, planned_for: string) => ({ id, person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for, date_passed: false, title: `Idea ${id}`, hashtags: [] });
    who.db.tables.tl_pieces = [mk("a1", day(1)), mk("a2", day(3)), mk("b1", day(8)), mk("c1", day(15)), mk("c2", day(16)), mk("c3", day(17)), mk("late", inDays(-3))];
    open();
    await screen.findByRole("region", { name: "Figures" });
    const late = screen.getByRole("region", { name: "Date passed" });
    const weeks = screen.getAllByRole("region", { name: /^Week of/ });
    expect(weeks.map((w) => within(w).getAllByRole("listitem").length)).toEqual([2, 1, 3]);
    expect(screen.queryByTestId("short-weeks")).toBeNull();
    for (const w of [late, ...weeks]) {
      expect(within(w).getByRole("list").className).toBe("grid gap-2");
      expect(w.className).not.toMatch(/col-span|max-w/);
    }
    expect(new Set(weeks.map((w) => w.parentElement)).size).toBe(1);
  });

  // Every row has a small 16:9 media tile: the design, the image being made, or the kind's icon. A row never
  // repeats "LinkedIn post" or carries the draft's copy (6 Dec 2026).
  it("gives every row a small 16:9 media tile and leaves the copy for the piece's panel", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces[0].image_path = "c1/tl/pc1-1.png";
    open();
    await screen.findByRole("region", { name: "Figures" });
    const plan = within(screen.getByRole("tabpanel", { name: "Plan" }));
    for (const row of plan.getAllByRole("listitem")) {
      const media = row.querySelector("[data-testid='piece-thumb'], [data-testid='piece-cover'], [data-testid='piece-thumb-making']");
      expect(media).not.toBeNull();
      const frame = media!.getAttribute("data-testid") === "piece-thumb" ? media!.parentElement! : (media as HTMLElement);
      expect(frame.className).toMatch(/aspect-video/);
      expect(frame.className).toMatch(/w-\[112px\]/);
      expect(row.textContent).not.toMatch(/LinkedIn post/);
    }
    const row = plan.getByText("What 40k support tickets taught us").closest("li")!;
    expect(within(row).queryByText("Body")).toBeNull();
  });

  it("closes the piece's panel with Escape, even after the pointer or focus rested on its details", async () => {
    who.auth = staff;
    who.db.tables.tl_pieces[0].angle = "Onboarding tests hide a pricing problem that only shows up three months later in churn";
    open();
    await screen.findByRole("region", { name: "Figures" });
    fireEvent.click(within(screen.getByRole("tabpanel", { name: "Plan" })).getByText("Why we stopped A/B testing onboarding").closest("button")!);
    const dialog = await screen.findByRole("dialog");
    const angle = within(dialog).getByText(/Onboarding tests hide a pricing problem/);
    fireEvent.focus(angle);
    fireEvent.pointerMove(angle);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  // 6 Dec 2026, owner: "a wall of text". Each trait is a tile: its name, quoted examples as chips, a range as a
  // figure, the rest as one point per sentence, every word kept.
  it("shows the writing traits and the graphic style as tiles, every word kept", async () => {
    who.auth = staff;
    const opening = "A provocative one-line thesis, frequently a contrarian claim ('Most retention advice is wrong', 'Stop A/B testing'). Followed by a blank line.";
    who.db.tables.tl_people[0].voice.platforms.linkedin.opening = opening;
    who.db.tables.tl_people[0].voice.platforms.linkedin.length = "About 3 to 8 sentences (roughly 60 to 150 words).";
    who.db.tables.tl_people[0].look.synthesis.composition_patterns = "Square 1:1 format. A two- or three-line headline set in bold type across the top third";
    open();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Voice and topics" }), { button: 0 });
    const tile = await screen.findByRole("article", { name: "Opening" });
    expect(within(tile).getByRole("list", { name: "Opening examples" }).textContent).toBe("Most retention advice is wrongStop A/B testing");
    expect(within(tile).getByText("A provocative one-line thesis, frequently a contrarian claim.")).toBeInTheDocument();
    expect(within(tile).getByText("Followed by a blank line.")).toBeInTheDocument();
    expect(within(screen.getByRole("article", { name: "Length" })).getByTestId("trait-figure")).toHaveTextContent("60–150 words");
    const composition = within(screen.getByRole("article", { name: "Composition" }));
    expect(composition.getByText("Square 1:1 format.")).toBeInTheDocument();
    expect(composition.getByText("A two- or three-line headline set in bold type across the top third")).toBeInTheDocument();
    for (const el of screen.getAllByRole("article")) for (const t of el.querySelectorAll("li, p")) expect(t.className).not.toMatch(/truncate|line-clamp/);
  });

  it("draws each Voice and topics section as one card with its title inside", async () => {
    who.auth = staff;
    open();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Voice and topics" }), { button: 0 });
    await screen.findByText("Opens with a number.");
    for (const [title, inside] of [["How Dana writes", "Opens with a number."], ["Topics", "Pin Product-led growth"], ["Cadence", "Auto-draft"], ["Graphic style", "Clean product shots"], ["Photo style", "Warm shots of the team's offices"]] as const) {
      const section = screen.getByRole("heading", { name: title }).closest("section")!;
      expect(section.className).toMatch(/\bglass\b/);
      expect(within(section).queryByText(inside) ?? within(section).queryByRole("button", { name: inside })).not.toBeNull();
      expect(section.querySelector(".glass")).toBeNull();
    }
  });

  // 6 Dec 2026: a style learned from one graphic (Neria Baruch's was a meme) is ignored by the images, so it is not shown either.
  it("shows no graphic style learned from a single graphic", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].look = { synthesis: { imagery_style: "Meme white", source_count: 1 }, reference_paths: ["x.png"] };
    open();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Voice and topics" }), { button: 0 });
    await screen.findByText("Opens with a number.");
    expect(screen.queryByRole("heading", { name: "Graphic style" })).toBeNull();
    expect(screen.queryByText("Meme white")).toBeNull();
  });

  it("opens a piece in its editor from its card", async () => {
    who.auth = staff;
    open();
    await screen.findByRole("region", { name: "Figures" });
    fireEvent.click(within(screen.getByRole("tabpanel", { name: "Plan" })).getByText("Why we stopped A/B testing onboarding").closest("button")!);
    expect(await screen.findByRole("article", { name: "LinkedIn preview" })).toBeInTheDocument();
    // The scroll area has no top padding of its own, so the sticky actions bar sits flush at its top (6 Dec 2026).
    const scroll = screen.getByTestId("piece-scroll");
    expect(scroll.className).toMatch(/overflow-y-auto/);
    expect(scroll.className).not.toMatch(/\b(py|pt)-/);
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

  it("has the three tabs and the week's plan, with no Drafts tab that repeats the plan", async () => {
    who.auth = staff;
    open();
    for (const tab of ["Plan", "Published", "Voice and topics"]) expect(await screen.findByRole("tab", { name: tab })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Drafts" })).toBeNull();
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

  // A company page is no one's account: it is never linked, so it is never posted to directly.
  it("shows a company page as one, and never offers to link it to an account", async () => {
    who.auth = { ...staff, isAdmin: true };
    Object.assign(who.db.tables.tl_people[0], { kind: "page", role: null, headline: null, user_id: null });
    open();
    const heading = await screen.findByRole("heading", { name: /Dana Levi/ });
    expect(within(heading).getByText("Company page")).toBeInTheDocument();
    const menu = await openMore();
    expect(within(menu).queryByRole("menuitem", { name: "Link to an account" })).toBeNull();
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

  // QA 2 Dec 2026, L5: the big figure of a "What performs" card says which way it goes.
  it("signs each What performs figure and tones a drop apart from a gain", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].performance = { statements: [
      { text: "Articles get about 87% less engagement than usual.", posts: 4 },
      { text: "Medium-length posts (300 to 1,200 characters) get about 40% more engagement than usual.", posts: 9 },
      { text: "Carousels get about 2.5 times the usual engagement.", posts: 6 },
      { text: "Link posts get about half the usual engagement.", posts: 5 },
    ] };
    open();
    const card = async (sub: string) => (await screen.findByText(sub)).closest("div")!.parentElement!;
    const big = async (sub: string) => (await card(sub)).querySelector("p.tabular-nums")!;
    expect((await big("Articles get about 87% less engagement than usual.")).textContent).toBe("-87%");
    expect((await big("Articles get about 87% less engagement than usual.")).innerHTML).toMatch(/text-destructive/);
    expect((await big("Medium-length posts (300 to 1,200 characters) get about 40% more engagement than usual.")).textContent).toBe("+40%");
    expect((await big("Medium-length posts (300 to 1,200 characters) get about 40% more engagement than usual.")).innerHTML).toMatch(/text-success/);
    expect((await big("Carousels get about 2.5 times the usual engagement.")).textContent).toBe("2.5x");
    expect((await big("Link posts get about half the usual engagement.")).textContent).toBe("0.5x");
    expect((await big("Link posts get about half the usual engagement.")).innerHTML).toMatch(/text-destructive/);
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
    who.db.tables.tl_pieces.push({ id: "pc5", person_id: "p1", client_id: "c1", kind: "post", status: "discarded", planned_for: inDays(3), hook: "A piece put aside", hashtags: [] });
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

  // 3 Dec 2026, Jonathan Wolf: the read took 6 minutes, the plan came 13 seconds after the person
  // turned ready, and the page kept "Nothing planned yet" until it was reloaded.
  it("shows the plan that follows a read without a reload, however long the read took", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    try {
      who.auth = staff;
      who.db.tables.tl_people[0].status = "reading";
      const plan = who.db.tables.tl_pieces.filter((x: any) => x.status !== "published");
      who.db.tables.tl_pieces = who.db.tables.tl_pieces.filter((x: any) => x.status === "published");
      open();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.getByText("Nothing planned yet")).toBeInTheDocument();
      // The read runs past the page's own watch.
      await act(async () => { await vi.advanceTimersByTimeAsync(STUCK_MS + 60_000); });
      // Learning ends: the person is ready and the plan job is queued (a new row, as the database returns).
      who.db.tables.tl_people[0] = { ...who.db.tables.tl_people[0], status: "ready" };
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      // The plan job writes the pieces a little later.
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      who.db.tables.tl_pieces.push(...plan);
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(screen.queryByText("Nothing planned yet")).toBeNull();
      expect(screen.getByText("Why we stopped A/B testing onboarding")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // Owner, 3 Dec 2026: "have it write the drafts not ideas". A new plan's ideas are each queued for a draft at
  // once (planJob.ts), so the page keeps looking while ideas are fresh, until the drafts take them.
  it("shows the drafts that follow a new plan without a reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    try {
      who.auth = staff;
      const fresh = new Date().toISOString();
      who.db.tables.tl_pieces = [{ id: "n1", person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: inDays(2), title: "A fresh idea", hook: null, hashtags: [], image_source: null, created_at: fresh }];
      open();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      const card = () => within(screen.getByRole("tabpanel", { name: "Plan" })).getByText("A fresh idea").closest("li")!;
      expect(within(card()).queryByText("Writing")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      who.db.tables.tl_pieces = [{ ...who.db.tables.tl_pieces[0], status: "drafting" }];
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(within(card()).getByText("Writing")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // Owner, 3 Dec 2026: "their logo should also be their real profile pic".
  it("shows the person's profile photo once a read kept it, and their initials until then", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].photo_path = "c1/people/p1/photo.jpg";
    open();
    const heading = await screen.findByRole("heading", { name: /Dana Levi/ });
    expect(heading.querySelector("img")).toHaveAttribute("src", "https://media.example/c1/people/p1/photo.jpg");
    cleanup();
    who.db.tables.tl_people[0].photo_path = null;
    open();
    const again = await screen.findByRole("heading", { name: /Dana Levi/ });
    expect(again.querySelector("img")).toBeNull();
    expect(within(again).getByText("DL")).toBeInTheDocument();
  });

  // 3 Dec 2026: a LinkedIn photo shown only to signed-in members cannot be read, so the photo can be set by hand.
  it("sets the person's photo from Change photo in the More menu, with no spend", async () => {
    who.auth = staff;
    open();
    const menu = await openMore();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Change photo" }));
    const file = new File([new Uint8Array([137, 80, 78, 71])], "me.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Photo to upload"), { target: { files: [file] } });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "person.update" && c.body.person_id === "p1" && String(c.body.photo).startsWith("data:image/png;base64,"))).toBe(true));
  });

  // 2 Dec 2026: "some of the buttons don't work". A press the server cannot act on in the page's
  // state (a full plan, a person still being read, work already asked for) is held, with its reason.
  describe("holds a press that could not do anything, and says why", () => {
    /** Every day of the next four weeks has a post, and every Wednesday an article: nothing left to plan. */
    const fullPlan = () => {
      const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
      return Array.from({ length: 29 }, (_, i) => new Date(today + i * 86_400_000).toISOString().slice(0, 10)).flatMap((d, i) => [
        { id: `full-${i}`, person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: d, date_passed: false, hook: `Planned ${d}`, hashtags: [] },
        ...(new Date(`${d}T00:00:00Z`).getUTCDay() === 3 ? [{ id: `full-a-${i}`, person_id: "p1", client_id: "c1", kind: "article", status: "idea", planned_for: d, date_passed: false, title: `Article ${d}`, hashtags: [] }] : []),
      ]);
    };

    it("says why Extend the plan is held while the person's posts are still being read", async () => {
      who.auth = staff;
      who.db.slow = new Set(["tl_person_posts"]);
      open();
      const extend = await screen.findByRole("button", { name: "Extend the plan" });
      expect(extend).toBeDisabled();
      expect(extend).toHaveAccessibleDescription("Checking what the plan holds.");
    });

    it("says why Extend the plan stays held when the posts could not be read", async () => {
      who.auth = staff;
      who.db.failing = new Set(["tl_person_posts"]);
      open();
      const extend = await screen.findByRole("button", { name: "Extend the plan" });
      await waitFor(() => expect(extend).toHaveAccessibleDescription("The plan could not be read. Reload the page to try again."));
      expect(extend).toBeDisabled();
    });

    it("holds Extend the plan when every date in the next four weeks is planned", async () => {
      who.auth = staff;
      who.db.tables.tl_pieces = fullPlan();
      open();
      await waitFor(() => expect(screen.getByRole("button", { name: "Extend the plan" })).toBeDisabled());
      const extend = screen.getByRole("button", { name: "Extend the plan" });
      expect(extend).toHaveAccessibleDescription("Every date in the next four weeks is planned.");
      fireEvent.click(extend);
      await new Promise((r) => setTimeout(r, 30));
      expect(who.db.invoked.some((c) => c.body.action === "plan.extend")).toBe(false);
    });

    it("holds Extend the plan for a short posting history once the next four weeks hold its 4 pieces, though dates are open", async () => {
      who.auth = staff;
      // Neria's shape: 3 posts. Posts with only spaces do not count, as in the plan job.
      who.db.tables.tl_person_posts = [...["One", "Two", "Three"], "   ", ""].map((text, i) => ({ id: `op${i}`, person_id: "p1", client_id: "c1", text }));
      who.db.tables.tl_pieces = [3, 6, 9, 12].map((n, i) => ({ id: `w${i}`, person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: inDays(n), date_passed: false, hook: `Piece ${i}`, hashtags: [] }));
      open();
      await waitFor(() => expect(screen.getByRole("button", { name: "Extend the plan" })).toBeDisabled());
      expect(screen.getByRole("button", { name: "Extend the plan" })).toHaveAccessibleDescription("The next four weeks hold the 4 pieces a short posting history allows.");
      fireEvent.click(screen.getByRole("button", { name: "Extend the plan" }));
      await new Promise((r) => setTimeout(r, 30));
      expect(who.db.invoked.some((c) => c.body.action === "plan.extend")).toBe(false);
      // One piece fewer in the window leaves room for one more.
      cleanup();
      who.db.tables.tl_pieces.pop();
      open();
      await waitFor(() => expect(screen.getByRole("button", { name: "Extend the plan" })).toBeEnabled());
    });

    it("keeps Extend the plan off until the person's posts are counted", async () => {
      who.auth = staff;
      who.db.slow = new Set(["tl_person_posts"]);
      open();
      await screen.findByRole("region", { name: "Figures" });
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.getByRole("button", { name: "Extend the plan" })).toBeDisabled();
    });

    it("holds Extend the plan, and shows where the person stands, while their posts are being read", async () => {
      who.auth = staff;
      who.db.tables.tl_people[0].status = "reading";
      open();
      await waitFor(() => expect(screen.getByRole("button", { name: "Extend the plan" })).toBeDisabled());
      expect(screen.getByRole("button", { name: "Extend the plan" })).toHaveAccessibleDescription("Plans are made once Dana's posts are read.");
      expect(screen.getByText("Reading posts")).toBeInTheDocument();
      const menu = await openMore();
      expect(within(menu).getByRole("menuitem", { name: "Reading posts now" })).toHaveAttribute("aria-disabled", "true");
      expect(within(menu).queryByRole("menuitem", { name: "Read posts again" })).toBeNull();
    });

    it("shows the press of Read posts again on the page: the person's state turns to Reading posts", async () => {
      who.auth = staff;
      who.db.answer = (body) => {
        if (body.action === "person.read") who.db.tables.tl_people[0].status = "reading";
        return { data: { queued: true }, error: null };
      };
      open();
      await screen.findByRole("button", { name: "Extend the plan" });
      expect(screen.queryByText("Reading posts")).toBeNull();
      const menu = await openMore();
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Read posts again" }));
      expect(await screen.findByText("Reading posts")).toBeInTheDocument();
    });

    it("tells a client user when the posts can be read again, a week after the last read, instead of offering a press the server refuses", async () => {
      who.auth = client;
      who.db.userId = "u-dana";
      who.db.tables.tl_people[0].last_good_read_at = new Date(Date.now() - 2 * 86_400_000).toISOString();
      open();
      const menu = await openMore();
      const item = within(menu).getByRole("menuitem", { name: /^Read posts again on / });
      expect(item).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(item);
      await new Promise((r) => setTimeout(r, 30));
      expect(who.db.invoked.some((c) => c.body.action === "person.read")).toBe(false);
    });

    it("holds Extend the plan once it is asked for, until the new pieces arrive", async () => {
      who.auth = staff;
      who.db.answer = () => ({ data: { queued: true }, error: null });
      open();
      fireEvent.click(await screen.findByRole("button", { name: "Extend the plan" }));
      const held = await screen.findByRole("button", { name: "Extending the plan" });
      expect(held).toBeDisabled();
      expect(who.db.invoked.filter((c) => c.body.action === "plan.extend")).toHaveLength(1);
    });

    it("returns to the people list once the person is archived", async () => {
      who.auth = staff;
      open();
      const menu = await openMore();
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Archive" }));
      fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
      await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "person.archive", person_id: "p1" } }));
      expect(await screen.findByText("People list")).toBeInTheDocument();
    });

    it("holds Add for a new topic once the person has the 30 topics the server allows", async () => {
      who.auth = staff;
      who.db.tables.tl_people[0].topics = Array.from({ length: 30 }, (_, i) => ({ name: `Topic ${i}`, state: "learned" }));
      open();
      const input = await screen.findByLabelText("A topic to add");
      fireEvent.change(input, { target: { value: "Something new" } });
      const add = () => within(input.parentElement!).getByRole("button", { name: "Add" });
      expect(add()).toBeDisabled();
      expect(add()).toHaveAccessibleDescription("A person can have at most 30 topics.");
      // A topic the person already has is only marked as added again.
      fireEvent.change(input, { target: { value: "topic 3" } });
      expect(add()).toBeEnabled();
    });
  });

  it("reads plainly: no dashes and nothing about the tool's own state", async () => {
    who.auth = staff;
    open();
    await screen.findByText("Opens with a number.");
    expect(pageText()).not.toMatch(/[—–]/);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});
