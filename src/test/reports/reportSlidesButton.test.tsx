/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// A report's Google Slides deck: the button asks for one of this report and says it is being made; a finished deck opens
// and a new one can always be made; while Google is not connected there is no button, and an earlier deck still opens.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ connected: true, decks: [] as any[], asked: [] as any[], filters: [] as any[], refuse: false }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: async () => ({ data: { ready: true, connected: f.connected }, error: null }) },
    rpc: async (name: string, args: any) => {
      f.asked.push([name, args]);
      if (f.refuse) return { data: null, error: { code: "42501", message: "Only Moburst staff can make a report deck." } };
      f.decks = [{ id: "d9", status: "queued", url: null, made_at: null, created_at: "2026-12-29T10:00:00Z" }, ...f.decks];
      return { data: {}, error: null };
    },
    from: (table: string) => {
      const q: any = { select: () => q, eq: (c: string, v: string) => { f.filters.push([table, c, v]); return q; }, order: () => q, limit: async () => ({ data: f.decks, error: null }) };
      return q;
    },
  },
}));
import { ReportSlidesButton } from "@/components/reports/ReportSlidesButton";

const show = (kind: "social" | "competitive" = "social") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReportSlidesButton reportId="r1" kind={kind} /></QueryClientProvider>);
const done = { id: "d1", status: "done", url: "https://docs.google.com/presentation/d/x/edit", made_at: "2026-12-20T10:00:00Z", created_at: "2026-12-20T09:58:00Z" };
beforeEach(() => { Object.assign(f, { connected: true, decks: [], asked: [], filters: [], refuse: false }); });

describe("ReportSlidesButton", () => {
  it.each([["social", "reports", "report_id"], ["competitive", "competitive_reports", "competitive_report_id"]] as const)("asks for a deck of a %s report and says it is being made", async (kind, table, column) => {
    show(kind);
    fireEvent.click(await screen.findByRole("button", { name: "Google Slides deck" }));
    expect((await screen.findByRole("button", { name: /Making the deck/ })).hasAttribute("disabled")).toBe(true);
    await waitFor(() => expect(f.asked).toEqual([["report_slides_request", { p_table: table, p_report: "r1" }]]));
    expect(f.filters[0]).toEqual(["report_slides", column, "r1"]);
  });

  it("opens a finished deck, with a new one a press away", async () => {
    f.decks = [{ ...done, id: "d2", status: "failed", url: null }, done];
    show();
    expect((await screen.findByRole("link", { name: /Open the Google Slides deck/ })).getAttribute("href")).toBe(done.url);
    expect(await screen.findByRole("button", { name: "Make a new deck" })).toBeTruthy();
  });

  it("has no button to make one while Google is not connected, and an earlier deck still opens", async () => {
    f.connected = false; f.decks = [done];
    show();
    expect(await screen.findByRole("link", { name: /Open the Google Slides deck/ })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is ready for another press when the request is refused, with no note on the page", async () => {
    f.refuse = true;
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Google Slides deck" }));
    await waitFor(() => expect(f.asked).toHaveLength(1));
    expect(await screen.findByRole("button", { name: "Google Slides deck" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
