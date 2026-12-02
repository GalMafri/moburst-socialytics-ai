// The Competitors page (src/pages/CompetitorReview.tsx): findings of the QA
// bug hunt of 22 Nov 2026 (P20-1 to P20-4).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { db, resetDb, fakeSupabase, mountAt, comp, handle } from "./competitorReviewFake";

vi.mock("@/integrations/supabase/client", () => ({ supabase: fakeSupabase }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ canRunAnalysis: true }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn() }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import CompetitorReview from "@/pages/CompetitorReview";

afterEach(cleanup);

// P20-1: opened from the run page's "Open this selection" (?set=<confirmed>),
// Re-identify made a new draft the page never showed.
describe("Re-identify on a page opened on a set", () => {
  const setUp = () => {
    resetDb({
      clients: [{ id: "client", name: "Client" }],
      competitor_sets: [{ id: "old", client_id: "client", status: "confirmed", created_at: "2026-10-01", confirmed_at: "2026-10-01" }],
      competitors: ["a", "b", "c"].map((id, i) => comp(id, "old", { is_selected: true, selected_rank: i + 1 })),
      competitor_handles: ["a", "b", "c"].map(handle),
    });
    db.invoke = async (name) => {
      if (name === "identify-competitors") {
        db.tables.competitor_sets.unshift({ id: "new", client_id: "client", status: "draft", created_at: "2026-11-22" });
        const fresh = ["x", "y", "z"].map((id) => comp(id, "new", { profile_detection: null }));
        db.tables.competitors.push(...fresh);
        return { data: { set_id: "new", competitors: fresh }, error: null };
      }
      return { data: { results: [{ status: "not_found", detected: [] }] }, error: null };
    };
  };

  it("shows the new draft", async () => {
    setUp();
    mountAt(CompetitorReview, "/clients/client/competitive?set=old");
    fireEvent.click(await screen.findByRole("button", { name: "Re-identify (new draft)" }));
    fireEvent.click(screen.getByRole("button", { name: "Propose competitors" }));
    expect(await screen.findByText("Company x")).toBeInTheDocument();
    expect(screen.queryByText("Company a")).toBeNull();
  });

  it("shows the new draft without ?set too", async () => {
    setUp();
    mountAt(CompetitorReview, "/clients/client/competitive");
    fireEvent.click(await screen.findByRole("button", { name: "Re-identify (new draft)" }));
    fireEvent.click(screen.getByRole("button", { name: "Propose competitors" }));
    expect(await screen.findByText("Company x")).toBeInTheDocument();
  });
});

// P20-2: a second Select pressed before the list re-read got the same rank,
// and Confirm was then refused with no change on screen.
describe("Select and Confirm top 3", () => {
  const base = (selected: Array<number | null>) => ({
    clients: [{ id: "client", name: "Client" }],
    competitor_sets: [{ id: "draft", client_id: "client", status: "draft", created_at: "2026-11-01" }],
    competitors: ["a", "b", "c"].map((id, i) => comp(id, "draft", selected[i] ? { is_selected: true, selected_rank: selected[i] } : {})),
    competitor_handles: ["a", "b", "c"].map(handle),
  });

  it("gives the second Select pressed before the list re-reads rank 2, not rank 1 again", async () => {
    resetDb(base([null, null, null]));
    mountAt(CompetitorReview, "/clients/client/competitive");
    const [a, b] = await screen.findAllByRole("button", { name: "Select" });
    let open: () => void = () => {};
    db.gate = (t) => (t === "competitors" ? new Promise<void>((r) => (open = r)) : null); // the re-read is slow
    fireEvent.click(a);
    await waitFor(() => expect(db.writes).toHaveLength(1));
    await waitFor(() => expect(b).toBeEnabled());
    fireEvent.click(b);
    await waitFor(() => expect(db.writes).toHaveLength(2));
    open();
    expect(db.writes.map((w) => w.value.selected_rank)).toEqual([1, 2]);
  });

  it("says the selection is not confirmed yet when confirm-competitor-set refuses it", async () => {
    resetDb(base([1, 1, 2]));
    db.invoke = async (name) => name === "confirm-competitor-set"
      ? { data: null, error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: { status: 422 } } }
      : { data: null, error: null };
    mountAt(CompetitorReview, "/clients/client/competitive");
    const confirm = await screen.findByRole("button", { name: /Confirm top 3/ });
    fireEvent.click(confirm);
    await waitFor(() => expect(db.calls.filter((c) => c.name === "confirm-competitor-set")).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /Confirm top 3/ })).toBeEnabled());
    expect(screen.queryAllByRole("status").some((s) => /confirm/i.test(s.textContent || ""))).toBe(true);
  });
});

// P20-3: a refused import was reported only behind the still-open dialog.
// P20-4: a failed saved-profiles read said "Loading saved profiles…" for good.
describe("a saved-profiles read that failed", () => {
  it("does not keep saying 'Loading saved profiles…', and reads again", async () => {
    resetDb({
      clients: [{ id: "client", name: "Client" }],
      competitor_sets: [{ id: "d", client_id: "client", status: "draft", created_at: "2026-11-01" }],
      competitors: ["a", "b", "c"].map((id) => comp(id, "d", { profile_detection: null })),
      competitor_handles: [],
    });
    db.fail = { competitor_handles: { code: "PGRST002", message: "Could not query the database" } };
    mountAt(CompetitorReview, "/clients/client/competitive");
    await screen.findByText("Company a");
    await new Promise((r) => setTimeout(r, 300));
    expect(db.calls).toHaveLength(0); // no lookup on a read that did not answer
    expect(screen.queryAllByText("Loading saved profiles…")).toHaveLength(0);
  });
});

describe("the candidate cards", () => {
  it("show a confirmed set's figures, and each reason in full, wrapped, never cut off (UI pass, 2 Dec 2026)", async () => {
    const why = "A data-driven growth marketing agency serving startups to enterprise clients with similar full-funnel app and digital growth services";
    resetDb({
      clients: [{ id: "client", name: "Client" }],
      competitor_sets: [{ id: "old", client_id: "client", status: "confirmed", created_at: "2026-10-01", confirmed_at: "2026-10-01" }],
      competitors: ["a", "b", "c", "d"].map((id, i) => comp(id, "old", i < 3 ? { is_selected: true, selected_rank: i + 1, rationale: why } : { rationale: why })),
      competitor_handles: ["a", "b", "c"].map(handle),
    });
    mountAt(CompetitorReview, "/clients/client/competitive");
    const confirmed = (await screen.findByText("Confirmed")).closest("div")!.parentElement!;
    expect(confirmed.textContent).toBe("Confirmed3of 3");
    expect(screen.getByText("Proposed").closest("div")!.parentElement!.textContent).toBe("Proposed4");
    const reasons = screen.getAllByText(why);
    expect(reasons).toHaveLength(4);
    for (const r of reasons) expect(r.className).not.toMatch(/truncate|line-clamp/);
    const card = screen.getAllByText("Company a").map((e) => e.closest(".glass-inner")).find((c) => c?.querySelector("img"))!;
    expect(within(card as HTMLElement).getByText(why)).toBeInTheDocument();
    expect(card.querySelector("img")).toHaveAttribute("src", "https://www.google.com/s2/favicons?domain=a.example&sz=32");
  });
});

// QA 2 Dec 2026, K1-05: Remove deleted the competitor row, and with it (on
// delete cascade) every read profile, stored post, snapshot and read history,
// while the dialog spoke only of handles; a refused delete said nothing. A
// competitor Socialytics has read leaves the three and stays in the set as a
// candidate, as in Client setup's editor (competitorEdit.ts); only one never
// read is deleted.
describe("Remove competitor", () => {
  const reopened = () => ({
    clients: [{ id: "client", name: "Client" }],
    // A confirmed, read set reopened for edits: a draft again.
    competitor_sets: [{ id: "set", client_id: "client", status: "draft", created_at: "2026-11-01" }],
    competitors: [
      ...["a", "b", "c"].map((id, i) => comp(id, "set", { is_selected: true, selected_rank: i + 1 })),
      comp("d", "set"),
      comp("e", "set"),
    ],
    competitor_handles: ["a", "b", "c", "d", "e"].map(handle),
    social_profiles: ["a", "b", "c", "e"].map((id) => ({ id: `p-${id}`, client_id: "client", competitor_id: id, platform: "instagram", handle: id, active: true })),
  });
  const removeButton = (name: string) => screen.findByRole("button", { name: `Remove ${name}` });

  it("keeps a read competitor and its history: it leaves the three and stays a candidate", async () => {
    resetDb(reopened());
    mountAt(CompetitorReview, "/clients/client/competitive");
    fireEvent.click(await removeButton("Company a"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/posts already read for it are kept/i);
    expect(dialog.textContent).not.toMatch(/deleted/i);
    fireEvent.click(within(dialog).getByRole("button", { name: "Take out of the three" }));
    await waitFor(() => expect(db.tables.competitors.find((r) => r.id === "a")).toMatchObject({ is_selected: false, selected_rank: null }));
    expect(db.writes.some((w) => w.deleted)).toBe(false);
    expect(db.tables.competitor_handles.some((h) => h.competitor_id === "a")).toBe(true);
    // Still listed, and can be selected again.
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Select" }).length).toBe(3));
    expect(screen.getAllByText("Company a").length).toBeGreaterThan(0);
  });

  it("leaves the confirm rule working: a candidate takes the freed rank and the three confirm", async () => {
    resetDb(reopened());
    mountAt(CompetitorReview, "/clients/client/competitive");
    fireEvent.click(await removeButton("Company b"));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Take out of the three" }));
    await waitFor(() => expect(db.tables.competitors.find((r) => r.id === "b")).toMatchObject({ is_selected: false, selected_rank: null }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Select" }).length).toBe(3));
    const d = screen.getAllByText("Company d").map((e) => e.closest(".glass-inner")).find((c) => c && within(c as HTMLElement).queryByRole("button", { name: "Select" }))!;
    fireEvent.click(within(d as HTMLElement).getByRole("button", { name: "Select" }));
    await waitFor(() => expect(db.tables.competitors.find((r) => r.id === "d")).toMatchObject({ is_selected: true, selected_rank: 2 }));
    const ranks = db.tables.competitors.filter((r) => r.is_selected).map((r) => r.selected_rank).sort();
    expect(ranks).toEqual([1, 2, 3]);
    await waitFor(() => expect(screen.getByRole("button", { name: /Confirm top 3/ })).toBeEnabled());
  });

  it("offers no Remove on a read candidate already outside the three: there is nothing to take out", async () => {
    resetDb(reopened());
    mountAt(CompetitorReview, "/clients/client/competitive");
    await removeButton("Company d");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove Company e" })).toBeNull());
  });

  it("deletes a candidate Socialytics never read, and says so", async () => {
    resetDb(reopened());
    mountAt(CompetitorReview, "/clients/client/competitive");
    fireEvent.click(await removeButton("Company d"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/deleted from this set/i);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove competitor" }));
    await waitFor(() => expect(db.tables.competitors.some((r) => r.id === "d")).toBe(false));
  });

  it("says 'Not removed yet.' when the change is refused", async () => {
    resetDb(reopened());
    db.failWrites = { competitors: { code: "42501", message: "permission denied" } };
    mountAt(CompetitorReview, "/clients/client/competitive");
    fireEvent.click(await removeButton("Company a"));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Take out of the three" }));
    await waitFor(() => expect(screen.queryAllByRole("status").some((s) => s.textContent === "Not removed yet.")).toBe(true));
    expect(db.tables.competitors.find((r) => r.id === "a")).toMatchObject({ is_selected: true, selected_rank: 1 });
  });
});
