/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, R3: the Edit report dialog set its fields once from props, so a presentation link that
// arrived after the page opened was missing from the field, and Save wrote it away. It also sent every
// field each time and accepted a cleared or reversed period.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReportActions } from "@/components/reports/ReportActions";

const f = vi.hoisted(() => ({ updates: [] as any[] }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ canDelete: true }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn(), useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      update: (payload: any) => ({ eq: (_k: string, id: string) => { f.updates.push({ table, payload, id }); return Promise.resolve({ error: null }); } }),
    }),
  },
}));

type Report = { id: string; date_range_start: string | null; date_range_end: string | null; gamma_url: string | null };
const base: Report = { id: "r1", date_range_start: "2026-10-01", date_range_end: "2026-10-31", gamma_url: null };

let view: ReturnType<typeof render>;
const tree = (report: Report) => <QueryClientProvider client={new QueryClient()}><ReportActions report={report} /></QueryClientProvider>;
async function openEdit() {
  fireEvent.keyDown(screen.getByRole("button", { name: "Report actions" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: /Edit/ }));
  await screen.findByText("Edit report");
}
const save = () => screen.getByRole("button", { name: "Save" });
beforeEach(() => { f.updates = []; });
afterEach(cleanup);

describe("the Edit report dialog", () => {
  it("shows a presentation link that arrived after the page opened, and does not write it away", async () => {
    view = render(tree(base));
    view.rerender(tree({ ...base, gamma_url: "https://gamma.app/docs/abc" }));
    await openEdit();
    expect(screen.getByLabelText("Presentation link")).toHaveValue("https://gamma.app/docs/abc");
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-10-30" } });
    fireEvent.click(save());
    await waitFor(() => expect(f.updates).toHaveLength(1));
    expect(f.updates[0].payload).not.toHaveProperty("gamma_url");
  });

  it("sends only the fields the person changed", async () => {
    view = render(tree({ ...base, gamma_url: "https://gamma.app/docs/abc" }));
    await openEdit();
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-10-30" } });
    fireEvent.click(save());
    await waitFor(() => expect(f.updates).toHaveLength(1));
    expect(f.updates[0]).toMatchObject({ table: "reports", id: "r1", payload: { date_range_end: "2026-10-30" } });
    expect(Object.keys(f.updates[0].payload)).toEqual(["date_range_end"]);
  });

  it("holds Save and says why when nothing has changed", async () => {
    view = render(tree(base));
    await openEdit();
    expect(save()).toBeDisabled();
    expect(save()).toHaveAccessibleDescription("Nothing has changed yet.");
  });

  it("holds Save and says why when a date is cleared", async () => {
    view = render(tree(base));
    await openEdit();
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "" } });
    expect(save()).toBeDisabled();
    expect(save()).toHaveAccessibleDescription("Give both dates.");
  });

  it("holds Save and says why when the period ends before it starts", async () => {
    view = render(tree(base));
    await openEdit();
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-09-15" } });
    expect(save()).toBeDisabled();
    expect(save()).toHaveAccessibleDescription("The start date is after the end date.");
    expect(f.updates).toEqual([]);
  });

  it("lets a report that never had dates have its link edited", async () => {
    view = render(tree({ ...base, date_range_start: null, date_range_end: null }));
    await openEdit();
    fireEvent.change(screen.getByLabelText("Presentation link"), { target: { value: "https://gamma.app/docs/new" } });
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() => expect(f.updates).toHaveLength(1));
    expect(f.updates[0].payload).toEqual({ gamma_url: "https://gamma.app/docs/new" });
  });
});
