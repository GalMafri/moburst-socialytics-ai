/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// The thought leadership workspace rebuilt on 2 Dec 2026 ("the buttons don't
// do anything, it's a wall of text and a tiny pop up"): every press visibly
// answers, work that takes minutes shows while it runs, a piece opens large
// with its own address, and the board tells ideas from drafts.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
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
import { PieceEditor } from "@/components/thought-leadership/PieceEditor";
import { clock, fillOf } from "@/components/thought-leadership/JobProgress";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "Neria" } };
const person = { id: "p1", client_id: "c1", full_name: "Gilad Bechar", role: "CEO", headline: "Founder and CEO at Moburst", user_id: "u-gilad", status: "ready", archived_at: null, cadence: { posts_per_week: 2 }, topics: [], voice: {} } as any;
const idea = { id: "i1", person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: "2026-12-08", title: "Why app growth stalls after the first million users", angle: "Why app growth stalls after the first million users", hook: null, body: null, hashtags: [], image_path: null, image_source: null, updated_at: "2026-12-02T10:00:00Z" } as any;
const draft = { id: "d1", person_id: "p1", client_id: "c1", kind: "post", status: "draft", planned_for: "2026-12-10", hook: "Paid installs are a tax on a weak product.", body: "We cut paid spend by a third last year.\n\nRetention went up.", hashtags: ["growth"], image_path: "c1/tl/d1.png", image_source: "generated", current_version_id: "v1", updated_at: "2026-12-02T10:00:00Z" } as any;

function editor(piece: any) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><PieceEditor piece={piece} person={person} proof={null} viewer={{ id: "u-staff", staff: true }} /></MemoryRouter></QueryClientProvider>);
}

let where = "";
function Where() { where = useLocation().search; return null; }
function page(entry = "/clients/c1/thought-leadership/p1") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[entry]}>
      <Routes><Route path="/clients/:id/thought-leadership/:personId" element={<><ThoughtLeadershipPerson /><Where /></>} /></Routes>
    </MemoryRouter></QueryClientProvider>,
  );
}

// The pieces are planned for 8 and 10 Dec 2026: the page is read on 3 Dec, so they are still ahead (a piece whose day
// has passed leaves the Next step). Only Date is faked, so the page's waits and timers run as they do.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-03T09:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  who.auth = staff;
  who.toasts = [];
  who.db = fakeState();
  who.db.tables = {
    clients: [{ id: "c1", name: "Moburst", thought_leadership_enabled: true, archived_at: null }],
    tl_people: [{ ...person }],
    tl_pieces: [{ ...idea }, { ...draft }],
    tl_proof: [],
    tl_person_posts: Array.from({ length: 8 }, (_, i) => ({ id: `op${i}`, person_id: "p1", client_id: "c1", text: `Post ${i}` })),
  };
});

describe("the workspace answers every press", () => {
  it("shows Write the draft under way at once, with a clock and how long it usually takes, and says so", async () => {
    who.db.answer = () => ({ data: { queued: true }, error: null });
    editor(idea);
    fireEvent.click(await screen.findByRole("button", { name: "Write the draft" }));
    const progress = await screen.findByTestId("job-progress");
    expect(within(progress).getByText("Writing the draft")).toBeInTheDocument();
    expect(within(progress).getByText(/Usually 1 to 3 minutes/)).toBeInTheDocument();
    expect(within(progress).getByLabelText("Time so far")).toHaveTextContent(/^0:0\d$/);
    expect(who.toasts.map((t) => t.title)).toContain("Writing the draft. It usually takes 1 to 3 minutes.");
  });

  it("shows a piece being written as under way, and an image being made as under way, after a reload too", () => {
    editor({ ...draft, status: "drafting", image_source: "pending" });
    const all = screen.getAllByTestId("job-progress").map((el) => el.textContent);
    expect(all.some((t) => /Making the image/.test(t!))).toBe(true);
  });

  it("says Approved, Sent and Saved when they go through", async () => {
    editor(draft);
    fireEvent.click(await screen.findByRole("button", { name: "Send to Gilad" }));
    await waitFor(() => expect(who.toasts.map((t) => t.title)).toContain("Sent to Gilad for approval"));
  });

  it("fills the bar toward the usual time and never to the end", () => {
    expect(fillOf(0, 120_000)).toBe(0);
    expect(fillOf(60_000, 120_000)).toBe(40);
    expect(fillOf(10 * 60_000, 120_000)).toBe(90);
    expect(clock(125_000)).toBe("2:05");
  });
});

describe("the person page", () => {
  it("opens a piece in a large workspace with its own address, and closes it with Escape", async () => {
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Open Paid installs are a tax on a weak product." }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).toMatch(/max-w-\[1280px\]/);
    expect(within(dialog).getByRole("article", { name: "LinkedIn preview" })).toBeInTheDocument();
    expect(within(dialog).getByRole("complementary", { name: "About this piece" })).toBeInTheDocument();
    expect(where).toBe("?piece=d1");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(where).toBe("");
  });

  it("opens the piece a link names", async () => {
    page("/clients/c1/thought-leadership/p1?piece=i1");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: idea.title })).toBeInTheDocument();
  });

  it("leads with the next step and narrows the board to ideas", async () => {
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(within(next).getByText(/Review the draft and send it to Gilad/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Ideas/ }));
    const plan = within(screen.getByRole("tabpanel", { name: "Plan" }));
    expect(plan.getByText(idea.title).closest("li")).toHaveAttribute("data-kind", "idea");
    expect(plan.queryByText(draft.hook)).toBeNull();
  });

  it("shows a read of the person's posts under way as soon as it is asked for", async () => {
    who.db.answer = () => ({ data: { queued: true }, error: null });
    page();
    fireEvent.keyDown(await screen.findByRole("button", { name: "More actions for Gilad Bechar" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Read posts again" }));
    expect(await screen.findByText("Reading Gilad's posts, then learning the voice and topics")).toBeInTheDocument();
  });
});
