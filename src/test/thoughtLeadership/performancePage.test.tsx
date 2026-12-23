/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Thought leadership performance, its own page: everyone side by side, one person opened in place, and only the
// people of a client user's own companies. Lital, 23 Dec 2026.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, back }: any) => <main><div>{back}</div><h1>{title}</h1><div>{description}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import ThoughtLeadershipPerformance from "@/pages/ThoughtLeadershipPerformance";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: true, user: { name: "Neria" }, isGosSession: false };
const client = { ...staff, isMoburstStaff: false, isAdmin: false, isClient: true, user: { name: "Dana", company: "Acme" } };
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const inDays = (n: number) => daysAgo(-n).slice(0, 10);
const TWICE = "Posts about Hiring get about twice the usual engagement.";

function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
function at(path = "/thought-leadership/performance") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/thought-leadership/performance" element={<ThoughtLeadershipPerformance />} /><Route path="*" element={<p>Somewhere else</p>} /></Routes>
      <Where />
    </MemoryRouter></QueryClientProvider>,
  );
}
const post = (id: string, person_id: string, client_id: string, ago: number, reactions: number, over: Record<string, unknown> = {}) =>
  ({ id, person_id, client_id, key: id, published_at: daysAgo(ago), reactions, comments: 2, reposts: 1, format: "text", topic: "Sales", text: `Words of ${id}`, url: `https://www.linkedin.com/posts/${id}`, ...over });

beforeEach(() => {
  who.auth = staff;
  who.db = fakeState();
  who.db.tables = {
    clients: [
      { id: "c1", name: "Acme", hub_company_name: "Acme", thought_leadership_enabled: true, archived_at: null, demo_job_id: null },
      { id: "c2", name: "Bolt", hub_company_name: "Bolt", thought_leadership_enabled: true, archived_at: null, demo_job_id: null },
    ],
    tl_people: [
      { id: "p1", client_id: "c1", full_name: "Dana Levi", linkedin_slug: "dana", role: "CEO", status: "ready", archived_at: null, photo_path: null, performance: { enough: true, statements: [{ text: TWICE, posts: 6 }], built_at: "2026-12-21T04:40:00.000Z", changed: { at: "x", added: [TWICE], dropped: ["Articles get about 80% less engagement than usual."] } } },
      { id: "p2", client_id: "c2", full_name: "Omer Katz", linkedin_slug: "omer", role: "CTO", status: "ready", archived_at: null, photo_path: null, performance: null },
      { id: "p3", client_id: "c1", full_name: "Gone Person", linkedin_slug: "gone", status: "ready", archived_at: "2026-12-01T00:00:00Z", performance: null },
    ],
    tl_person_posts: [
      post("a", "p1", "c1", 20, 40, { topic: "Hiring", piece_id: "d0" }), post("b", "p1", "c1", 30, 50), post("c", "p1", "c1", 40, 60),
      post("d", "p1", "c1", 100, 20), post("e", "p1", "c1", 110, 25), post("f", "p1", "c1", 120, 30),
      post("g", "p2", "c2", 30, 5),
    ],
    tl_pieces: [
      { id: "d1", person_id: "p1", client_id: "c1", kind: "post", status: "draft", topic: "Hiring", body: "x", planned_for: inDays(3), date_passed: false },
      { id: "d2", person_id: "p1", client_id: "c1", kind: "post", status: "idea", topic: "Sales", body: null, planned_for: inDays(6), date_passed: false },
    ],
  };
});

const rowOf = async (name: string) => (await screen.findByRole("link", { name })).closest("tr")!;

describe("the Performance page: everyone", () => {
  it("shows each active person's posts, typical post, change and what works", async () => {
    at();
    const dana = await rowOf("Dana Levi");
    expect(dana.textContent).toMatch(/Acme.*3.*50 reactions.*\+100%.*Posts about Hiring/);
    const omer = await rowOf("Omer Katz");
    expect(omer.textContent).toMatch(/Bolt.*Too few posts.*Too few posts yet/);
    expect(screen.queryByText("Gone Person")).toBeNull();
    expect(pageText()).not.toMatch(TOOL_STATE);
  });

  it("keeps to one client when its page opened it", async () => {
    at("/thought-leadership/performance?client=c2");
    await rowOf("Omer Katz");
    expect(screen.queryByText("Dana Levi")).toBeNull();
  });

  it("shows a client user only their own company's people", async () => {
    who.auth = client;
    at();
    await rowOf("Dana Levi");
    expect(screen.queryByText("Omer Katz")).toBeNull();
    expect(screen.queryByText("Bolt")).toBeNull();
  });

  it("changes the period", async () => {
    at();
    await rowOf("Dana Levi");
    fireEvent.click(screen.getByRole("button", { name: "Last 6 months" }));
    expect(screen.getByTestId("where")).toHaveTextContent("range=180d");
    expect((await rowOf("Dana Levi")).textContent).toMatch(/35 reactions/);
  });
});

describe("the Performance page: a person", () => {
  it("opens in place, and goes back to everyone", async () => {
    at();
    fireEvent.click(await rowOf("Dana Levi"));
    expect(await screen.findByRole("heading", { name: "What works" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/thought-leadership/performance?person=p1");
    expect(screen.getByRole("link", { name: "Plan" })).toHaveAttribute("href", "/clients/c1/thought-leadership/p1");
    fireEvent.click(screen.getByRole("link", { name: "Everyone" }));
    expect(await rowOf("Omer Katz")).toBeInTheDocument();
  });

  it("says what works, that it is new, what the next posts do with it, and shows the posts behind it", async () => {
    at("/thought-leadership/performance?person=p1");
    const works = await screen.findByRole("list", { name: "What works" });
    expect(within(works).getByText(TWICE)).toBeInTheDocument();
    expect(within(works).getByText("New")).toBeInTheDocument();
    expect(within(works).getByText("1 of the 2 next posts does this")).toBeInTheDocument();
    fireEvent.click(within(works).getByRole("button", { name: "See the post" }));
    expect(within(works).getByText("Words of a")).toBeInTheDocument();
    expect(screen.getByText("Articles get about 80% less engagement than usual.")).toBeInTheDocument();
  });

  // Lital, 23 Dec 2026: "What works" held only what does badly.
  it("keeps what does badly out of What works, and names what does best", async () => {
    const WORSE = "Articles get about 87% less engagement than usual.";
    who.db.tables.tl_people[0].performance = { enough: true, statements: [{ text: WORSE, posts: 5 }], best: [{ label: "Text-only posts", posts: 9 }], built_at: "2026-12-21T04:40:00.000Z" };
    at("/thought-leadership/performance?person=p1");
    const works = await screen.findByRole("list", { name: "What works" });
    expect(within(works).getByText("Text-only posts do best of all their formats.")).toBeInTheDocument();
    expect(within(works).queryByText(WORSE)).toBeNull();
    expect(within(screen.getByRole("list", { name: "What to avoid" })).getByText(WORSE)).toBeInTheDocument();
  });

  it("says nothing stands out when only what does badly is known", async () => {
    const WORSE = "Articles get about 87% less engagement than usual.";
    who.db.tables.tl_people[0].performance = { enough: true, statements: [{ text: WORSE, posts: 5 }], built_at: "2026-12-21T04:40:00.000Z" };
    at("/thought-leadership/performance?person=p1");
    expect(await screen.findByText("No clear pattern yet")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "What works" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "What to avoid" })).getByText(WORSE)).toBeInTheDocument();
  });

  it("lists the period's posts with their counts and links, and marks the ones written here", async () => {
    at("/thought-leadership/performance?person=p1");
    const list = await screen.findByRole("list", { name: "Posts" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector("p")!.textContent)).toEqual(["Words of a", "Words of b", "Words of c"]);
    expect(within(rows[0]).getByText("Written in Socialytics")).toBeInTheDocument();
    expect(within(rows[0]).getByRole("link", { name: /on LinkedIn/ })).toHaveAttribute("href", "https://www.linkedin.com/posts/a");
    fireEvent.click(screen.getByRole("button", { name: "Best" }));
    expect(within(list).getAllByRole("listitem")[0].textContent).toMatch(/Words of c/);
  });

  // The site is live before the database change is: no post has a piece yet, and the page still opens.
  it("opens with no piece on any post, and says none was written here", async () => {
    who.db.tables.tl_person_posts = who.db.tables.tl_person_posts.map(({ piece_id: _none, ...p }) => p);
    at("/thought-leadership/performance?person=p1");
    expect(await screen.findByText("None written in Socialytics in this period")).toBeInTheDocument();
  });

  it("stands with too few posts, and with none in the period", async () => {
    who.db.tables.tl_person_posts = [post("z", "p2", "c2", 300, 5)];
    at("/thought-leadership/performance?person=p2");
    expect(await screen.findByText("Too few posts yet")).toBeInTheDocument();
    expect(screen.getByText("No posts in this period")).toBeInTheDocument();
  });

  it("says a person's posts are not read yet, never that they are too few", async () => {
    who.db.tables.tl_people[1].status = "read_failed";
    at("/thought-leadership/performance?person=p2");
    expect(await screen.findByText("Posts not read yet")).toBeInTheDocument();
    expect(screen.queryByText("Too few posts yet")).toBeNull();
  });

  it("does not open a person of another company for a client user", async () => {
    who.auth = client;
    at("/thought-leadership/performance?person=p2");
    expect(await screen.findByText("This person is not in the list")).toBeInTheDocument();
    expect(pageText()).not.toMatch(/Omer/);
  });
});
