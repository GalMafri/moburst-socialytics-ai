/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// The post panel's Schedule tab and the send dialog opened from it say the same state for one post's send
// (sendStateOf decides it once for both).
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostPanel } from "@/components/reports/calendar/PostPanel";
import { SEND_RUN_LIMIT_MS } from "../../../supabase/functions/schedule-sprout-post/sendWindow";

const f = vi.hoisted(() => ({ rows: [] as any[] }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("Unexpected outbound request"))));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, canRunAnalysis: true, canDelete: false, user: { _id: "u", name: "Staff", company: null } }) }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    functions: { invoke: async (name: string) => (name === "sprout-profiles" ? { data: { profiles: [{ id: 1, name: "Brand", network_type: "linkedin_company" }] }, error: null } : { data: {}, error: null }) },
    from: (table: string) => {
      const q: any = {
        select: () => q, is: () => q, range: () => q, eq: () => q, neq: () => q, order: () => q, limit: () => q, in: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok: any, bad: any) => Promise.resolve({ data: table === "scheduled_posts" ? f.rows : table === "sprout_profiles" ? [{ sprout_profile_id: 1, network_type: "linkedin_company" }] : [], error: null }).then(ok, bad),
      };
      return q;
    },
  },
}));

const post = { _calendarPostKey: "post:abc", copy: "A post.", platform: "LinkedIn", format: "Single Image", posting_time: "3:00 PM UTC" };
const mount = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    <MemoryRouter><PostPanel open onOpenChange={() => {}} post={post} postIterations={[]} clientId="c1" reportId="r1" clientTimezone="UTC" /></MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(() => { f.rows = []; });
afterEach(cleanup);

describe("one post's send state on the Schedule tab and in the dialog", () => {
  it("says unconfirmed in both for an asked row whose send can no longer be running", async () => {
    f.rows = [{ id: "row-9", status: "asked", created_at: new Date(Date.now() - SEND_RUN_LIMIT_MS - 60_000).toISOString(), calendar_post_key: "post:abc", scheduled_time: "2030-09-21T15:00:00Z" }];
    mount();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Schedule" }));
    fireEvent.click(screen.getByRole("tab", { name: "Schedule" }));
    expect(await screen.findByText("Sprout did not confirm this post. Send it again to be sure it is there.")).toBeTruthy();
    expect(screen.queryByText(/Sent to Sprout as a draft/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send to Sprout" }));
    const dialog = await screen.findByRole("dialog", { name: /Send to Sprout/ });
    expect(await within(dialog).findByText("Sprout did not confirm this post. Send it again to be sure it is there.")).toBeTruthy();
  });

  it("says in the dialog that sending a sent post again adds a second draft (P61-02)", async () => {
    f.rows = [{ id: "row-9", status: "scheduled", created_at: new Date().toISOString(), calendar_post_key: "post:abc", scheduled_time: "2030-09-21T15:00:00Z", sprout_post_id: "sp-1" }];
    mount();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Schedule" }));
    fireEvent.click(screen.getByRole("tab", { name: "Schedule" }));
    fireEvent.click(await screen.findByRole("button", { name: /Send to Sprout|Send again/ }));
    const dialog = await screen.findByRole("dialog", { name: /Send to Sprout/ });
    expect(await within(dialog).findByText(/Sending again makes a second draft in Sprout/)).toBeTruthy();
  });

  it("says being sent in both while that send can still be running", async () => {
    f.rows = [{ id: "row-9", status: "asked", created_at: new Date().toISOString(), calendar_post_key: "post:abc", scheduled_time: "2030-09-21T15:00:00Z" }];
    mount();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Schedule" }));
    fireEvent.click(screen.getByRole("tab", { name: "Schedule" }));
    expect(await screen.findByText("This post is being sent to Sprout.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send to Sprout" }));
    const dialog = await screen.findByRole("dialog", { name: /Send to Sprout/ });
    expect(await within(dialog).findByText("This post is being sent to Sprout.")).toBeTruthy();
  });

  it("shows a summary card of the post above Send to Sprout: its platform, format, date and time", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <MemoryRouter><PostPanel open onOpenChange={() => {}} post={{ ...post, date_label: "2026-12-02" }} postIterations={[{ id: "it-1", media_urls: ["https://x.test/d.png"], is_selected: true, variant_angle: "Design option 1" } as any]} clientId="c1" reportId="r1" clientTimezone="UTC" /></MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Schedule" }));
    fireEvent.click(screen.getByRole("tab", { name: "Schedule" }));
    const card = await screen.findByTestId("schedule-summary");
    expect(within(card).getByText("LinkedIn Single image")).toBeTruthy();
    expect(within(card).getByText("Dec 2")).toBeTruthy();
    expect(within(card).getByText("3:00 PM UTC")).toBeTruthy();
    expect(card.querySelector("img")?.getAttribute("src")).toBe("https://x.test/d.png");
    // The summary comes before the send button.
    expect(card.compareDocumentPosition(screen.getByRole("button", { name: "Send to Sprout" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts the design in use at the top of the Copy tab, one press from the Design tab", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <MemoryRouter><PostPanel open onOpenChange={() => {}} post={post} postIterations={[{ id: "it-1", media_urls: ["https://x.test/d.png"], is_selected: true, variant_angle: "Design option 1" } as any]} clientId="c1" reportId="r1" clientTimezone="UTC" /></MemoryRouter>
      </QueryClientProvider>,
    );
    const open = await screen.findByRole("button", { name: "Open the design" });
    expect(open.querySelector("img")?.getAttribute("src")).toBe("https://x.test/d.png");
    fireEvent.click(open);
    expect(await screen.findByRole("tab", { name: "Design", selected: true })).toBeTruthy();
  });
});
