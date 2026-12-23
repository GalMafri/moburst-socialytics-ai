/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions }: any) => <main><h1>{title}</h1><div>{description}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import ClientThoughtLeadership from "@/pages/ClientThoughtLeadership";
import ThoughtLeadershipIndex from "@/pages/ThoughtLeadershipIndex";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" }, isGosSession: false };
const client = { ...staff, isMoburstStaff: false, isClient: true, user: { name: "Dana", company: null }, isGosSession: true };

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
function at(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/thought-leadership" element={<ThoughtLeadershipIndex />} />
        <Route path="/clients/:id/thought-leadership" element={<ClientThoughtLeadership />} />
        <Route path="/clients/:id/thought-leadership/:personId" element={<p>Person page</p>} />
      </Routes>
      <Where />
    </MemoryRouter></QueryClientProvider>,
  );
}

beforeEach(() => {
  who.db = fakeState();
  who.toasts = [];
  who.db.tables = {
    clients: [
      { id: "c1", name: "Acme", thought_leadership_enabled: true, archived_at: null, hub_company_name: null },
      { id: "c2", name: "Bader Law", thought_leadership_enabled: false, archived_at: null, hub_company_name: null },
    ],
    tl_people: [
      { id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", status: "ready", archived_at: null, user_id: null },
      { id: "p2", client_id: "c1", full_name: "Omer Katz", role: "CTO", status: "reading", archived_at: null, user_id: null },
    ],
    tl_pieces: [],
    tl_proof: [
      { id: "pr1", client_id: "c1", url: "https://acme.example.com/case", title: "Acme case", outside_domain: false, status: "read", removed_at: null, facts: [{}] },
      { id: "pr2", client_id: "c1", url: "https://news.example.com/acme", title: "News piece", outside_domain: true, status: "read", removed_at: null, facts: [] },
    ],
  };
});

describe("a client's Thought leadership page", () => {
  it("lists the people with where each stands, and opens a person", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    expect(await screen.findByText("Dana Levi")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("Reading posts")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: /Dana Levi/ }));
    expect(await screen.findByText("Person page")).toBeInTheDocument();
  });

  it("shows each person as a card with an avatar, a coloured state and the pieces this month", async () => {
    who.auth = staff;
    const month = new Date().toISOString().slice(0, 8);
    who.db.tables.tl_pieces = [
      { id: "x1", person_id: "p1", client_id: "c1", status: "draft", planned_for: `${month}02` },
      { id: "x2", person_id: "p1", client_id: "c1", status: "idea", planned_for: `${month}03` },
      { id: "x3", person_id: "p1", client_id: "c1", status: "discarded", planned_for: `${month}04` },
    ];
    at("/clients/c1/thought-leadership");
    const dana = (await screen.findByRole("link", { name: /Dana Levi/ }));
    expect(within(dana).getByText("DL")).toBeInTheDocument();
    expect(within(dana).getByText("Ready").className).toMatch(/text-success/);
    expect(dana.textContent).toMatch(/2this month/);
    const omer = screen.getByRole("link", { name: /Omer Katz/ });
    expect(within(omer).getByText("Reading posts").className).toMatch(/text-info/);
    expect(omer.textContent).toMatch(/0this month/);
  });

  it("says on each card what works for the person, and opens their performance", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].performance = { enough: true, statements: [{ text: "Carousels get about twice the usual engagement.", posts: 6 }] };
    at("/clients/c1/thought-leadership");
    const link = await screen.findByRole("link", { name: /Performance\s*Carousels/ });
    expect(link).toHaveAttribute("href", "/thought-leadership/performance?person=p1");
    // The page's own link, then the card of someone still being read, which sums nothing up.
    expect(screen.getAllByRole("link", { name: "Performance" }).map((a) => a.getAttribute("href"))).toEqual(["/thought-leadership/performance?client=c1", "/thought-leadership/performance?person=p2"]);
  });

  // 3 Dec 2026: a finished read queues the person's plan, which lands a minute or so after they turn ready.
  it("counts the plan that follows a person's read without a reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    try {
      who.auth = staff;
      const month = new Date().toISOString().slice(0, 8);
      at("/clients/c1/thought-leadership");
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      const omer = () => screen.getByRole("link", { name: /Omer Katz/ });
      expect(omer().textContent).toMatch(/0this month/);
      // Learning ends (a new row, as the database returns), then the plan job writes the pieces.
      who.db.tables.tl_people[1] = { ...who.db.tables.tl_people[1], status: "ready" };
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
      expect(within(omer()).getByText("Ready")).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      who.db.tables.tl_pieces = ["02", "05", "09"].map((d, i) => ({ id: `n${i}`, person_id: "p2", client_id: "c1", status: "idea", planned_for: `${month}${d}` }));
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
      expect(omer().textContent).toMatch(/3this month/);
    } finally {
      vi.useRealTimers();
    }
  });

  // Owner, 3 Dec 2026: "their logo should also be their real profile pic".
  it("shows each person's profile photo when a read kept one, and initials otherwise", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].photo_path = "c1/people/p1/photo.jpg";
    at("/clients/c1/thought-leadership");
    const dana = await screen.findByRole("link", { name: /Dana Levi/ });
    expect(dana.querySelector("img")).toHaveAttribute("src", "https://media.example/c1/people/p1/photo.jpg");
    const omer = screen.getByRole("link", { name: /Omer Katz/ });
    expect(omer.querySelector("img")).toBeNull();
    expect(within(omer).getByText("OK")).toBeInTheDocument();
  });

  it("draws People and the Proof library each as one card with its title inside, and shows names and page titles whole", async () => {
    who.auth = staff;
    who.db.tables.tl_people[0].role = "Founder and CEO, responsible for growth marketing across every region the company sells in";
    who.db.tables.tl_proof[0].title = "How Acme cut onboarding churn by 18% in 2026 with a pricing change nobody expected to work";
    at("/clients/c1/thought-leadership");
    await screen.findByRole("link", { name: /Dana Levi/ });
    for (const [title, inside] of [["People", "Dana Levi"], ["Proof library", "News piece"]] as const) {
      const section = screen.getByRole("heading", { name: title }).closest("section")!;
      expect(section.className).toMatch(/\bglass\b/);
      expect(within(section).getByText(inside)).toBeInTheDocument();
      expect(section.querySelector(".glass")).toBeNull();
    }
    expect(screen.getByText(/Founder and CEO, responsible for growth/).className).not.toMatch(/truncate/);
    expect(screen.getByText(/How Acme cut onboarding churn/).className).not.toMatch(/line-clamp|truncate/);
  });

  // QA 6 Dec 2026: the title and the site ran together ("...Your Ad Accountmoburst.com").
  it("puts a proof page's title and its site on separate lines", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    const list = await screen.findByRole("list", { name: "Proof pages" });
    const card = within(list).getAllByRole("listitem")[0];
    const title = within(card).getByRole("link", { name: "Acme case" });
    const site = within(card).getByTestId("proof-site");
    expect(title.className).toMatch(/\bblock\b/);
    expect(site.tagName).toBe("DIV");
    expect(title.parentElement).toBe(site.parentElement);
    expect(title.contains(site)).toBe(false);
    expect(site.textContent).toBe("acme.example.com");
  });

  // Design pass 6 Dec 2026: the people grid follows the count, so it fills the width.
  it("lays the people out by count: two halves, four two by two, the rest three across", async () => {
    who.auth = staff;
    const person = (i: number) => ({ id: `q${i}`, client_id: "c1", full_name: `Person ${i}`, role: null, status: "ready", archived_at: null, user_id: null });
    at("/clients/c1/thought-leadership");
    expect((await screen.findByRole("list", { name: "People" })).className).toMatch(/sm:grid-cols-2/);
    expect(screen.getByRole("list", { name: "People" }).className).not.toMatch(/lg:grid-cols-3/);
    cleanup();
    who.db.tables.tl_people = [1, 2, 3, 4].map(person);
    at("/clients/c1/thought-leadership");
    expect((await screen.findByRole("list", { name: "People" })).className).toMatch(/2xl:grid-cols-4/);
    cleanup();
    who.db.tables.tl_people = [1, 2, 3, 5, 6].map(person);
    at("/clients/c1/thought-leadership");
    expect((await screen.findByRole("list", { name: "People" })).className).toMatch(/lg:grid-cols-3/);
  });

  it("shows proof pages as cards with the site's icon and a coloured state", async () => {
    who.auth = staff;
    who.db.tables.tl_proof[1].status = "failed";
    at("/clients/c1/thought-leadership");
    const list = await screen.findByRole("list", { name: "Proof pages" });
    const cards = within(list).getAllByRole("listitem");
    expect(cards[0].querySelector("img")).toHaveAttribute("src", "https://www.google.com/s2/favicons?domain=acme.example.com&sz=32");
    expect(within(cards[0]).getByText("Read").className).toMatch(/text-success/);
    expect(within(cards[1]).getByText("Not read").className).toMatch(/text-warning/);
    expect(within(cards[1]).getByText("news.example.com")).toBeInTheDocument();
  });

  it("adds a person by their LinkedIn profile address", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    fireEvent.click(await screen.findByRole("button", { name: "Add a person" }));
    fireEvent.change(screen.getByLabelText(/^LinkedIn profile/), { target: { value: "https://www.linkedin.com/in/dana-levi" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(who.db.invoked.find((c) => c.body.action === "person.add")?.body).toMatchObject({ client_id: "c1", linkedin_url: "https://www.linkedin.com/in/dana-levi" }));
  });

  // Frank, 2 Dec 2026: Wendover wants its company page written too. A company page is added by its address, with no role.
  it("adds a company page by its LinkedIn address for a company with thought leadership alone, asking for its name and no role", async () => {
    who.auth = staff;
    who.db.tables.clients[0].tl_only = true;
    at("/clients/c1/thought-leadership");
    fireEvent.click(await screen.findByRole("button", { name: "Add a person" }));
    expect(screen.getByLabelText("Role")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^LinkedIn profile/), { target: { value: "https://www.linkedin.com/company/acme-housing/" } });
    expect(screen.getByLabelText("Company name")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(who.db.invoked.find((c) => c.body.action === "person.add")?.body).toMatchObject({ client_id: "c1", linkedin_url: "https://www.linkedin.com/company/acme-housing/" }));
  });

  // Lital, 8 Dec 2026: a company with a content calendar has its LinkedIn page planned there, never here too.
  it("holds Add for a company page when the company has a content calendar, saying where its page is planned", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    fireEvent.click(await screen.findByRole("button", { name: "Add a person" }));
    expect(screen.getByLabelText("LinkedIn profile address")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("LinkedIn profile address"), { target: { value: "https://www.linkedin.com/company/acme-housing" } });
    const add = screen.getByRole("button", { name: /^Add/ , description: /content calendar/ });
    expect(add).toBeDisabled();
  });

  it("shows a company page as a Company page", async () => {
    who.auth = staff;
    who.db.tables.tl_people.push({ id: "pg", client_id: "c1", kind: "page", full_name: "Acme Housing", role: null, status: "ready", archived_at: null, user_id: null });
    at("/clients/c1/thought-leadership");
    const page = await screen.findByRole("link", { name: /Acme Housing/ });
    expect(within(page).getByText("Company page")).toBeInTheDocument();
  });

  it("labels outside sources in the proof library", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    expect(await screen.findByText("News piece")).toBeInTheDocument();
    expect(screen.getAllByText("outside source")).toHaveLength(1);
  });

  it("offers Read the site again while spend is on, and hides it quietly while spend is off", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    expect(await screen.findByRole("button", { name: "Read the site again" })).toBeInTheDocument();
    cleanup();
    who.db.spend = false;
    at("/clients/c1/thought-leadership");
    await screen.findByText("News piece");
    await waitFor(() => expect(who.db.invoked.filter((c) => c.body.action === "client.sweep").length).toBeGreaterThanOrEqual(2));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Read the site again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(pageText()).not.toMatch(TOOL_STATE);
  });

  // 2 Dec 2026: "some of the buttons don't work". The site is read in the background, so nothing
  // in the library changed after the press; the press now shows at once and is not taken twice.
  it("shows Read the site again as under way once it is asked for, and takes no second press", async () => {
    who.auth = staff;
    who.db.answer = () => ({ data: { queued: true }, error: null });
    at("/clients/c1/thought-leadership");
    fireEvent.click(await screen.findByRole("button", { name: "Read the site again" }));
    const held = await screen.findByRole("button", { name: "Reading the site" });
    expect(held).toBeDisabled();
    fireEvent.click(held);
    expect(who.db.invoked.filter((c) => c.body.action === "proof.refresh")).toHaveLength(1);
  });

  // QA 2 Dec 2026, T1-04: a press the server did not take is not shown as under way.
  it("keeps Read the site again offered when the read was not taken", async () => {
    who.auth = staff;
    who.db.answer = (body: Record<string, unknown>) => (body.action === "proof.refresh" ? { data: { queued: false }, error: null } : { data: { ok: true }, error: null });
    at("/clients/c1/thought-leadership");
    fireEvent.click(await screen.findByRole("button", { name: "Read the site again" }));
    await waitFor(() => expect(who.db.invoked.filter((c) => c.body.action === "proof.refresh")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Reading the site" })).toBeNull();
    expect(screen.getByRole("button", { name: "Read the site again" })).toBeEnabled();
  });

  // QA 2 Dec 2026, T1-05: the server takes at most 10 active people a company.
  it("holds Add a person with its reason once the company has 10 active people", async () => {
    who.auth = staff;
    who.db.tables.tl_people = Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, client_id: "c1", full_name: `Person ${i}`, role: null, status: "ready", archived_at: null, user_id: null }));
    at("/clients/c1/thought-leadership");
    await screen.findByText("Person 9");
    expect(screen.getByRole("button", { name: /Add a person/ })).toBeDisabled();
    expect(pageText()).toContain("A company can have at most 10 active people. Archive someone first.");
    cleanup();
    who.db.tables.tl_people = who.db.tables.tl_people.slice(0, 9);
    at("/clients/c1/thought-leadership");
    await screen.findByText("Person 8");
    expect(screen.getByRole("button", { name: /Add a person/ })).toBeEnabled();
  });

  it("reads plainly: no dashes and nothing about the tool's own state", async () => {
    who.auth = staff;
    at("/clients/c1/thought-leadership");
    await screen.findByText("Dana Levi");
    expect(pageText()).not.toMatch(/[—–]/);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});

describe("the section's first page", () => {
  it("offers staff every active client", async () => {
    who.auth = staff;
    at("/thought-leadership");
    expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
    // A client with nobody is a row of the compact list, with the one way to add a person.
    expect(await screen.findByRole("link", { name: /Add a person for Bader Law/ })).toBeInTheDocument();
  });

  // Design pass 6 Dec 2026: clients with people first as tiles, the rest as one compact list, demos left out.
  it("shows clients with people as tiles, clients with nobody as a compact list, and leaves demo clients out", async () => {
    who.auth = staff;
    who.db.tables.clients.push({ id: "c3", name: "Prospect Demo", thought_leadership_enabled: true, archived_at: null, hub_company_name: null, demo_job_id: "job-1" });
    who.db.tables.tl_people.push({ id: "p9", client_id: "c3", full_name: "Demo Person", role: "CEO", status: "ready", archived_at: null, user_id: null });
    at("/thought-leadership");
    const tiles = await screen.findByRole("list", { name: "Clients with people" });
    expect(within(tiles).getByRole("button", { name: /Acme/ })).toBeInTheDocument();
    expect(within(tiles).queryByText(/Bader Law/)).toBeNull();
    const rest = await screen.findByRole("list", { name: "Clients with no people yet" });
    const row = within(rest).getByRole("link", { name: /Bader Law/ });
    expect(row).toHaveAttribute("href", "/clients/c2/thought-leadership");
    expect(within(row).getByText("Add a person")).toBeInTheDocument();
    expect(within(rest).queryByText(/Acme/)).toBeNull();
    expect(screen.queryByText(/Prospect Demo/)).toBeNull();
  });

  it("offers a client user's compact rows as Open, with no add affordance", async () => {
    who.auth = { ...client, isGosSession: true };
    who.db.tables.clients[1].thought_leadership_enabled = true;
    at("/thought-leadership");
    const rest = await screen.findByRole("list", { name: "Clients with no people yet" });
    expect(within(rest).queryByText("Add a person")).toBeNull();
    expect(within(rest).getByRole("link", { name: /Open thought leadership for Bader Law/ })).toBeInTheDocument();
  });

  it("shows each client's logo and its people, pieces this month and waiting pieces", async () => {
    who.auth = staff;
    const month = new Date().toISOString().slice(0, 8);
    who.db.tables.clients[0].logo_url = "https://acme.example.com/logo.png";
    who.db.tables.tl_pieces = [
      { id: "x1", person_id: "p1", client_id: "c1", status: "waiting_approval", planned_for: `${month}02` },
      { id: "x2", person_id: "p2", client_id: "c1", status: "idea", planned_for: `${month}03` },
      { id: "x3", person_id: "p2", client_id: "c1", status: "discarded", planned_for: `${month}04` },
    ];
    at("/thought-leadership");
    const acme = await screen.findByRole("button", { name: /Acme/ });
    expect(acme.querySelector("img")).toHaveAttribute("src", "https://acme.example.com/logo.png");
    const chips = await within(acme).findByTestId("tl-overview-c1");
    expect(chips.textContent).toBe("2people2this month1waiting");
  });

  it("takes a client user with one client that has it on straight there", async () => {
    who.auth = client;
    at("/thought-leadership");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/clients/c1/thought-leadership"));
  });
});
