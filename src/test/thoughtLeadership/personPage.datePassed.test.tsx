// QA 6 Dec 2026, TLS-02: a piece whose date passed never leads the Next step or counts as planned, and can be given a new date.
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
const old = { id: "i0", person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: inDays(-26), date_passed: true, title: "Stale set-aside idea", angle: "Stale set-aside idea", hook: null, body: null, hashtags: [], image_path: null, image_source: null };
const live = { id: "i1", person_id: "p1", client_id: "c1", kind: "post", status: "idea", planned_for: inDays(9), date_passed: false, title: "Live upcoming idea", angle: "Live upcoming idea", hook: null, body: null, hashtags: [], image_path: null, image_source: null };
const lateDraft = { id: "d0", person_id: "p1", client_id: "c1", kind: "article", status: "draft", planned_for: inDays(-2), date_passed: false, title: "Late article", hook: "Late article", body: "Body", hashtags: [], image_path: null, image_source: null, current_version_id: "v1" };
const figure = (label: string) => within(screen.getByRole("region", { name: "Figures" })).getByText(label).closest("div")!.parentElement!.textContent!.replace(/\D/g, "");
beforeEach(() => seed({ ...base, user_id: "u-g" }, [old, live]));
describe("TLS-02", () => {
  it("never leads with a piece whose date passed and was set aside", async () => {
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).not.toMatch(/Stale set-aside idea/);
    expect(next.textContent).toMatch(/Live upcoming idea/);
  });

  it("does not lead with a draft dated before today, though the plan job has not set it aside yet", async () => {
    seed({ ...base, user_id: "u-g" }, [lateDraft, live]);
    page();
    const next = await screen.findByRole("region", { name: "Next step" });
    expect(next.textContent).not.toMatch(/Late article/);
    expect(next.textContent).toMatch(/Live upcoming idea/);
  });

  it("counts only pieces still ahead as Planned, and shows the others under Date passed with a plain status", async () => {
    seed({ ...base, user_id: "u-g" }, [old, lateDraft, live]);
    page();
    await screen.findByRole("region", { name: "Figures" });
    expect(figure("Planned")).toBe("1");
    const late = screen.getByRole("region", { name: "Date passed" });
    // 16 Dec 2026: a piece the plan job set aside (a week after its date) is out of the plan (spec 8.5), not here.
    expect(within(late).queryByRole("button", { name: /Open Stale set-aside idea/ })).toBeNull();
    expect(within(late).getByRole("button", { name: /Open Late article/ })).toBeTruthy();
    expect(within(late).getAllByText("Date passed").length).toBe(2); // the heading and the card's status pill
    // New date sits at the row's end beside its one pill, outside the open button (6 Dec 2026: rows, no cards).
    const card = within(late).getByRole("button", { name: /Open Late article/ }).closest("li")!;
    const newDate = within(card).getByRole("button", { name: /Give a new date to Late article/ });
    expect(card.contains(newDate)).toBe(true);
    expect(newDate.closest("button[aria-label^='Open']")).toBeNull();
    expect(within(card).getAllByText("Date passed").length).toBe(1);
    expect(card.querySelector("button[aria-label^='Open'] button")).toBeNull();
    const week = screen.getByRole("region", { name: /^Week of/ });
    expect(within(week).queryByText(/Stale set-aside idea|Late article/)).toBeNull();
    // What is coming leads the plan; pieces whose day went by follow it (Lital, 23 Dec 2026: "shows old posts").
    expect(week.compareDocumentPosition(late) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // 16 Dec 2026, owner: "stale dates remaining". Pieces set aside weeks ago led every person's plan.
  it("moves pieces the plan job set aside out of the plan, into a closed Set aside list at the end", async () => {
    seed({ ...base, user_id: "u-g" }, [old, lateDraft, live]);
    page();
    const aside = await screen.findByRole("region", { name: "Set aside" });
    expect(aside.textContent).toMatch(/1 piece/);
    expect(within(aside).queryByRole("button", { name: /Open Stale set-aside idea/ })).toBeNull();
    fireEvent.click(within(aside).getByRole("button", { name: /Show the set-aside pieces/ }));
    expect(within(aside).getByRole("button", { name: /Open Stale set-aside idea/ })).toBeTruthy();
    expect(within(aside).getByRole("button", { name: /Give a new date to Stale set-aside idea/ })).toBeTruthy();
    // It comes after every week of the plan.
    const weeks = screen.getAllByRole("region", { name: /^Week of/ });
    expect(weeks[weeks.length - 1].compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves set-aside pieces out of the filter counts and the Drafts figure", async () => {
    seed({ ...base, user_id: "u-g" }, [{ ...lateDraft, id: "d9", title: "Old draft", hook: "Old draft", planned_for: inDays(-20), date_passed: true }, live]);
    page();
    await screen.findByRole("region", { name: "Figures" });
    expect(figure("Drafts")).toBe("0");
    expect(screen.getByRole("button", { name: /^Drafts/ }).textContent).toMatch(/0$/);
  });

  // Only ideas and drafts are set aside, and only a new date clears the mark: a set-aside piece someone took further
  // (written, sent for approval) is back on the board under Date passed, never hidden in the closed list.
  it("puts a set-aside piece back on the board once it moved past a draft", async () => {
    seed({ ...base, user_id: "u-g" }, [{ ...old, status: "waiting_approval", title: "Sent for approval", angle: "Sent for approval" }, live]);
    page();
    const late = await screen.findByRole("region", { name: "Date passed" });
    expect(within(late).getByRole("button", { name: /Open Sent for approval/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Set aside" })).toBeNull();
  });

  it("keeps the toggle out of the list's heading and says what it opens", async () => {
    seed({ ...base, user_id: "u-g" }, [old, { ...old, id: "i9", title: "Second old idea", angle: "Second old idea" }, live]);
    page();
    const aside = await screen.findByRole("region", { name: "Set aside" });
    expect(aside.textContent).toMatch(/2 pieces/);
    const toggle = within(aside).getByRole("button", { name: /Show the set-aside pieces/ });
    expect(toggle.closest("h3")).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBeTruthy();
  });

  it("shows no set-aside list when nothing was set aside", async () => {
    seed({ ...base, user_id: "u-g" }, [lateDraft, live]);
    page();
    await screen.findByRole("region", { name: "Date passed" });
    expect(screen.queryByRole("region", { name: "Set aside" })).toBeNull();
  });

  it("lets staff give a late piece a new date, after today", async () => {
    seed({ ...base, user_id: "u-g" }, [lateDraft, live]);
    page();
    fireEvent.click(await screen.findByRole("button", { name: /Give a new date to Late article/ }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText("New date") as HTMLInputElement;
    const save = within(dialog).getByRole("button", { name: "Save the date" });
    fireEvent.change(input, { target: { value: inDays(0) } });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: inDays(5) } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "piece.redate" && c.body.piece_id === "d0" && c.body.planned_for === inDays(5))).toBe(true));
  });

  it("offers no new date to a client user", async () => {
    who.auth = { ...staff, isMoburstStaff: false, isClient: true };
    seed({ ...base, user_id: "u-g" }, [lateDraft, live]);
    who.auth = { ...staff, isMoburstStaff: false, isClient: true };
    page();
    await screen.findByRole("region", { name: "Date passed" });
    expect(screen.queryByRole("button", { name: /Give a new date/ })).toBeNull();
  });

  it("shows a client user the Set aside list without New date", async () => {
    seed({ ...base, user_id: "u-g" }, [old, live]);
    who.auth = { ...staff, isMoburstStaff: false, isClient: true };
    page();
    const aside = await screen.findByRole("region", { name: "Set aside" });
    fireEvent.click(within(aside).getByRole("button", { name: /Show the set-aside pieces/ }));
    expect(within(aside).getByRole("button", { name: /Open Stale set-aside idea/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Give a new date/ })).toBeNull();
  });
});
