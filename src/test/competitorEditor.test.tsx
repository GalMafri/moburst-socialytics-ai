/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CompetitorEditor } from "@/components/clients/CompetitorEditor";
import ClientSetup from "@/pages/ClientSetup";

// The competitor editor on Client setup: staff change the chosen three on
// the set reports use, in place; nothing moves while a report runs; client
// users never reach it.

const f = vi.hoisted(() => ({
  auth: { canManageClients: true, isAdmin: false } as any,
  sets: [] as any[], competitors: [] as any[], handles: [] as any[], reads: [] as any[],
  writes: [] as Array<{ table: string; verb: string; payload: any; filters: Array<[string, unknown]> }>,
  invokes: [] as Array<{ name: string; body: any }>,
  reads_from: [] as string[],
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => f.auth }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, actions }: any) => <main>{actions}{children}</main> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: "person-1" } } }) },
  rpc: async () => ({ data: [], error: null }),
  functions: { invoke: async (name: string, opts: any) => { f.invokes.push({ name, body: opts?.body }); return { data: { profiles: [] }, error: null }; } },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: "https://x/logo.png" } }) }) },
  from: (table: string) => {
    f.reads_from.push(table);
    const filters: Array<[string, unknown]> = [];
    let verb = "select"; let payload: any = null;
    const pick = (rows: any[]) => rows.filter((r) => filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v)));
    const answer = (single: boolean) => {
      if (verb !== "select") {
        f.writes.push({ table, verb, payload, filters: [...filters] });
        const data = verb === "insert" ? [].concat(payload).map((_: any, i: number) => ({ id: `new-${i + 1}` })) : [{ id: "ok" }];
        return { data: single ? data[0] : data, error: null };
      }
      const rows = table === "competitor_sets" ? f.sets : table === "competitors" ? f.competitors : table === "competitor_handles" ? f.handles : table === "social_profiles" ? f.reads : [];
      const out = ["competitor_sets", "competitors", "competitor_handles", "social_profiles"].includes(table) ? pick(rows) : [];
      return { data: single ? out[0] ?? null : out, error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, is: () => q,
      update: (p: any) => { verb = "update"; payload = p; return q; },
      insert: (p: any) => { verb = "insert"; payload = p; return q; },
      upsert: (p: any) => { verb = "upsert"; payload = p; return q; },
      delete: () => { verb = "delete"; return q; },
      in: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      maybeSingle: async () => answer(true),
      single: async () => answer(true),
      then: (resolve: any, reject: any) => Promise.resolve(answer(false)).then(resolve, reject),
    };
    return q;
  },
} }));

const comp = (id: string, name: string, over: any = {}) => ({ id, set_id: "s1", client_id: "c1", name, website_url: null, similarity_score: null, is_selected: false, selected_rank: null, source: "ai", profile_detection: { status: "found" }, ...over });

function mountEditor(canEdit = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><CompetitorEditor clientId="c1" clientName="Olo" canEdit={canEdit} /></QueryClientProvider>);
}

beforeEach(() => {
  f.auth = { canManageClients: true, isAdmin: false, isMoburstStaff: true };
  f.writes = []; f.invokes = []; f.reads_from = [];
  f.sets = [{ id: "s1", client_id: "c1", status: "complete", created_at: "2026-11-01T00:00:00Z", confirmed_at: "2026-11-01T00:00:00Z", confirmed_by: null }];
  f.competitors = [
    comp("c-square", "Square", { is_selected: true, selected_rank: 3, similarity_score: 0.7 }),
    comp("c-toast", "Toast", { is_selected: true, selected_rank: 1, similarity_score: 0.9 }),
    comp("c-chow", "ChowNow", { is_selected: true, selected_rank: 2, similarity_score: 0.8 }),
    comp("c-light", "Lightspeed", { similarity_score: 0.6 }),
    comp("c-clover", "Clover", { similarity_score: 0.75 }),
  ];
  f.handles = [
    { id: "h1", competitor_id: "c-toast", platform: "instagram", handle: "toasttab", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
    { id: "h2", competitor_id: "c-toast", platform: "tiktok", handle: "toast", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
  ];
  f.reads = [{ client_id: "c1", competitor_id: "c-toast", platform: "instagram", handle: "toasttab", active: true, confirmed: true, confirmed_reason: null, last_read_at: "2026-11-30T00:00:00Z", last_read_status: "done" }];
});
afterEach(() => cleanup());

const chosenNames = () => within(screen.getByRole("list", { name: "Chosen competitors" })).getAllByText(/^(Toast|ChowNow|Square|Clover|Lightspeed)$/).map((n) => n.textContent);

it("shows staff the chosen three in rank order, with each profile's state as a chip", async () => {
  mountEditor();
  await screen.findByText("Toast");
  expect(chosenNames()).toEqual(["Toast", "ChowNow", "Square"]);
  expect(await screen.findByRole("button", { name: "Toast on Instagram: @toasttab, read" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Toast on TikTok: @toast, waiting for its first read" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Toast on Facebook: not found" })).toBeEnabled();
  for (const name of ["Replace Toast", "Remove Toast", "Move Toast down", "Move ChowNow up"]) expect(screen.getByRole("button", { name })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Move Toast up" })).toBeDisabled();
  // No proposal is offered on a set reports use, and no notes about the tool.
  expect(screen.queryByRole("button", { name: /Pick automatically/ })).toBeNull();
  expect(document.body.textContent).not.toMatch(/—|running|not saved|could not|failed/i);
});

it("replaces a competitor from the set's other candidates, closest first, and saves on the same set as the person's", async () => {
  mountEditor();
  fireEvent.click(await screen.findByRole("button", { name: "Replace ChowNow" }));
  const panel = screen.getByRole("group", { name: "Replace ChowNow" });
  const offered = within(panel).getAllByRole("button").map((b) => b.textContent).filter((t) => /Clover|Lightspeed/.test(t ?? ""));
  expect(offered.map((t) => t!.replace(/\d+%$/, ""))).toEqual(["Clover", "Lightspeed"]);
  fireEvent.click(within(panel).getByRole("button", { name: /Clover/ }));
  expect(chosenNames()).toEqual(["Toast", "Clover", "Square"]);
  fireEvent.click(screen.getByRole("button", { name: "Save competitors" }));
  await waitFor(() => expect(f.writes.some((w) => w.table === "competitors" && w.payload?.selected_rank === 2)).toBe(true));
  expect(f.writes[0]).toMatchObject({ table: "competitor_sets", verb: "update", payload: { confirmed_by: "person-1" } });
  expect(f.writes[0].filters).toContainEqual(["id", "s1"]);
  expect(f.writes.some((w) => w.table === "competitor_sets" && w.verb === "insert")).toBe(false);
  expect(f.writes.find((w) => w.payload?.selected_rank === 2)?.filters).toContainEqual(["id", "c-clover"]);
});

it("adds a typed company when fewer than three are chosen, and looks up its profiles", async () => {
  mountEditor();
  fireEvent.click(await screen.findByRole("button", { name: "Remove Square" }));
  expect(chosenNames()).toEqual(["Toast", "ChowNow"]);
  // Reports compare three: two chosen is never saved.
  expect(screen.getByRole("button", { name: "Save competitors" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Olo Rival" } });
  fireEvent.change(screen.getByLabelText("Website"), { target: { value: "rival.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Use" }));
  fireEvent.click(screen.getByRole("button", { name: "Save competitors" }));
  await waitFor(() => expect(f.invokes).toContainEqual({ name: "detect-competitor-handles", body: { competitor_id: "new-1" } }));
  expect(f.writes.find((w) => w.verb === "insert")).toMatchObject({ table: "competitors", payload: [expect.objectContaining({ name: "Olo Rival", website_url: "https://rival.com", source: "manual", selected_rank: 3 })] });
});

// QA 1 Dec 2026 (D02): a typed company already among the three is that competitor, so the set keeps three.
it("takes a typed company already chosen as that competitor, swapping places, and saves three", async () => {
  mountEditor();
  fireEvent.click(await screen.findByRole("button", { name: "Replace Square" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "toast" } });
  fireEvent.click(screen.getByRole("button", { name: "Use" }));
  expect(chosenNames()).toEqual(["Square", "ChowNow", "Toast"]);
  fireEvent.click(screen.getByRole("button", { name: "Save competitors" }));
  await waitFor(() => expect(f.writes.some((w) => w.table === "competitors" && w.payload?.selected_rank === 3)).toBe(true));
  expect(f.writes.some((w) => w.verb === "insert")).toBe(false);
  expect(f.writes.find((w) => w.payload?.selected_rank === 3)?.filters).toContainEqual(["id", "c-toast"]);
  expect(f.writes.find((w) => w.payload?.selected_rank === 1)?.filters).toContainEqual(["id", "c-square"]);
});

it("saves a handle a person types as manual, after marking the set as theirs", async () => {
  mountEditor();
  fireEvent.click(await screen.findByRole("button", { name: "Toast on Facebook: not found" }));
  fireEvent.change(screen.getByLabelText("Facebook handle for Toast"), { target: { value: "@toasttab" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(f.writes.some((w) => w.table === "competitor_handles")).toBe(true));
  expect(f.writes[0]).toMatchObject({ table: "competitor_sets", payload: { confirmed_by: "person-1" } });
  expect(f.writes[1]).toMatchObject({ table: "competitor_handles", verb: "upsert", payload: { competitor_id: "c-toast", platform: "facebook", handle: "toasttab", source: "manual" } });
});

it("is read-only while a report runs on the set, and each held control says why", async () => {
  f.sets = [{ ...f.sets[0], status: "analyzing" }];
  mountEditor();
  await screen.findByRole("button", { name: "Toast on Instagram: @toasttab, read" });
  expect(chosenNames()).toEqual(["Toast", "ChowNow", "Square"]);
  for (const name of ["Replace Toast", "Remove Toast", "Move Toast down", "Toast on Instagram: @toasttab, read"]) expect(screen.getByRole("button", { name })).toBeDisabled();
  for (const name of ["Replace Toast", "Remove Toast", "Move Toast down"]) expect(screen.getByRole("button", { name })).toHaveAccessibleDescription("A competitive analysis is running on these competitors. They can be changed once it finishes.");
  expect(f.writes).toEqual([]);
});

it("offers the automatic pick or adding by hand when there is only a draft, or no set", async () => {
  f.sets = [{ ...f.sets[0], status: "draft", confirmed_at: null }];
  f.competitors = f.competitors.map((c) => ({ ...c, is_selected: false, selected_rank: null }));
  mountEditor();
  expect(await screen.findByRole("button", { name: /Pick automatically/ })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  cleanup();
  f.sets = [];
  mountEditor();
  expect(await screen.findByRole("button", { name: /Pick automatically/ })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
});

it("shows nothing and reads nothing for anyone who is not staff", async () => {
  const { container } = mountEditor(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(container.textContent).toBe("");
  expect(f.reads_from).not.toContain("competitor_sets");
});

it("keeps client users out of Client setup altogether: no Competitors tab, no controls", async () => {
  f.auth = { canManageClients: false, isAdmin: false, isMoburstStaff: false, isClient: true };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/c1/setup?tab=competitors"]}><Routes>
    <Route path="/clients/:id/setup" element={<ClientSetup />} />
    <Route path="/" element={<p>Home</p>} />
  </Routes></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("Home")).toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Competitors" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Replace|Remove|Pick automatically/ })).toBeNull();
});
