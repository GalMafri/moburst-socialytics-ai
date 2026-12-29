/* eslint-disable @typescript-eslint/no-explicit-any -- Partial Supabase doubles model heterogeneous response shapes. */
// One post for Facebook and Instagram, sent to Sprout (spec: docs/superpowers/specs/
// 2026-12-29-shared-post-and-reference-choice-design.md, part B): one press makes a draft for each page; a page
// that did not go through is named and sent again alone, and a page already sent is never sent twice.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { pageSends, postSendState, SchedulePostModal } from "@/components/reports/SchedulePostModal";

const f = vi.hoisted(() => ({ sends: [] as any[], rows: [] as any[], profiles: [] as any[], refuse: null as null | string, refuseCode: "post_not_made", meanwhile: null as null | (() => void), success: vi.fn() }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: f.success, error: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  functions: { invoke: async (name: string, args: any) => {
    if (name !== "schedule-sprout-post") return { data: { profiles: [] }, error: null };
    const b = args.body;
    f.sends.push(b);
    f.meanwhile?.();
    if (f.refuse === b.platform) return { data: { error: "Sprout did not make the post.", code: f.refuseCode }, error: null };
    f.rows = [...f.rows, { id: `row-${f.rows.length + 1}`, status: "scheduled", platform: b.platform, calendar_post_key: b.calendar_post_key, scheduled_time: b.scheduled_time, sprout_post_id: `s${f.rows.length + 1}`, created_at: new Date().toISOString() }];
    return { data: { success: true, recorded: true, status: "scheduled", scheduled_time: b.scheduled_time }, error: null };
  } },
  from: (table: string) => {
    const q: any = { select: () => q, eq: () => q, neq: () => q, then: (ok: any) => Promise.resolve({ data: table === "sprout_profiles" ? f.profiles : f.rows, error: null }).then(ok) };
    return q;
  },
} }));

const IG = { id: "p-ig", client_id: "c1", sprout_profile_id: 11, network_type: "fb_instagram_account", profile_name: "brand.ig", is_active: true };
const FB = { id: "p-fb", client_id: "c1", sprout_profile_id: 22, network_type: "facebook", profile_name: "Brand page", is_active: true };
const LI = { id: "p-li", client_id: "c1", sprout_profile_id: 33, network_type: "linkedin_company", profile_name: "Brand LinkedIn", is_active: true };
const post = { _calendarPostKey: "post:abc", platform: "Instagram", _alsoOn: "Facebook", format: "Single image", copy: "One post for both pages.", hashtags: [], date_label: "2030-09-20", posting_time: "11:00" };
const IMAGE = ["https://fixture.test/design.png"];

beforeEach(() => { f.sends = []; f.rows = []; f.profiles = [IG, FB, LI]; f.refuse = null; f.refuseCode = "post_not_made"; f.meanwhile = null; f.success.mockClear(); });
afterEach(cleanup);

const closed = vi.fn();
function mount(over: Record<string, unknown> = {}, media: string[] = IMAGE) {
  closed.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SchedulePostModal open onOpenChange={closed} post={{ ...post, ...over }} clientId="c1" generatedMediaUrls={media} clientTimezone="America/New_York" />
    </QueryClientProvider>,
  );
}
const button = async (name: string) => { const b = await screen.findByRole("button", { name }); await waitFor(() => expect(b).toBeEnabled()); return b; };

describe("sending a shared post", () => {
  it("makes one draft for each page in one press", async () => {
    mount();
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(f.sends).toHaveLength(2));
    expect(f.sends.map((s) => [s.platform, s.sprout_profile_id])).toEqual([["Instagram", 11], ["Facebook", 22]]);
    for (const s of f.sends) expect(s).toMatchObject({ calendar_post_key: "post:abc", post_content: post.copy, media_urls: IMAGE, shared_page: true });
    expect(f.sends[0].scheduled_time).toBe(f.sends[1].scheduled_time);
    await waitFor(() => expect(f.success).toHaveBeenCalledWith("Two drafts sent to Sprout, one for Instagram and one for Facebook."));
    expect(closed).toHaveBeenCalledWith(false);
  });

  it("names the page that did not go through, and sends only that one again", async () => {
    f.refuse = "Facebook";
    mount();
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(f.sends).toHaveLength(2));
    expect(await screen.findByText("The draft for Facebook did not go through. Everything above is kept as it is.")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Instagram" })).getByText(/^Sent to Sprout as a draft for/)).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Facebook" })).getByText("Not sent to Sprout yet.")).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
    f.refuse = null;
    fireEvent.click(await button("Send to Facebook"));
    await waitFor(() => expect(f.sends).toHaveLength(3));
    expect(f.sends[2].platform).toBe("Facebook");
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
  });

  it("sends only the second page of a post shared after its first page was sent", async () => {
    f.rows = [{ id: "r1", status: "scheduled", platform: "Instagram", calendar_post_key: "post:abc", scheduled_time: "2030-09-20T15:00:00Z", sprout_post_id: "s1", created_at: "2030-09-01T00:00:00Z" }];
    mount();
    fireEvent.click(await button("Send to Facebook"));
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
    expect(f.sends.map((s) => s.platform)).toEqual(["Facebook"]);
  });

  it("closes only the unconfirmed send of the page it sends again", async () => {
    f.rows = [
      { id: "ig", status: "scheduled", platform: "Instagram", calendar_post_key: "post:abc", scheduled_time: "2030-09-20T15:00:00Z", sprout_post_id: "s1", created_at: "2030-09-01T00:00:00Z" },
      { id: "fb", status: "unconfirmed", platform: "Facebook", calendar_post_key: "post:abc", scheduled_time: "2030-09-20T15:00:00Z", sprout_post_id: null, created_at: "2030-09-01T00:00:00Z" },
    ];
    mount();
    fireEvent.click(await button("Send to Facebook"));
    await waitFor(() => expect(f.sends).toHaveLength(1));
    expect(f.sends[0]).toMatchObject({ platform: "Facebook", supersede: "fb" });
  });

  it("leaves out a page someone else sent while the first one was going", async () => {
    f.meanwhile = () => { f.rows = [...f.rows, { id: "theirs", status: "scheduled", platform: "Facebook", calendar_post_key: "post:abc", scheduled_time: "2030-09-21T09:00:00Z", sprout_post_id: "s9", created_at: new Date().toISOString() }]; };
    mount();
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
    expect(f.sends.map((s) => s.platform)).toEqual(["Instagram"]);
  });

  it("sends again only the page that failed when both already had a draft", async () => {
    f.rows = ["Instagram", "Facebook"].map((platform, i) => ({ id: platform, status: "scheduled", platform, calendar_post_key: "post:abc", scheduled_time: "2030-09-20T15:00:00Z", sprout_post_id: `s${i}`, created_at: "2030-09-01T00:00:00Z" }));
    f.refuse = "Facebook";
    mount();
    fireEvent.click(await button("Send again"));
    await waitFor(() => expect(f.sends).toHaveLength(2));
    f.refuse = null;
    fireEvent.click(await button("Send to Facebook"));
    await waitFor(() => expect(f.sends).toHaveLength(3));
    expect(f.sends[2].platform).toBe("Facebook");
  });

  it("goes to the page the client has when it has no account on the other, and says so", async () => {
    f.profiles = [IG];
    mount();
    expect(await screen.findByText("This client has no Facebook account in Sprout.")).toBeInTheDocument();
    fireEvent.click(await button("Send to Instagram"));
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
    expect(f.sends.map((s) => s.platform)).toEqual(["Instagram"]);
  });

  it("waits for an image, which Instagram needs", async () => {
    mount({}, []);
    expect(await screen.findByText("Instagram posts need an image or a video.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("leaves a post for one platform as it was: one page, one send", async () => {
    mount({ _alsoOn: undefined });
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(f.sends).toHaveLength(1));
    expect(f.sends[0].platform).toBe("Instagram");
    expect(f.sends[0]).not.toHaveProperty("shared_page");
    expect(screen.queryByRole("group", { name: "Facebook" })).toBeNull();
  });
});

describe("where a shared post stands", () => {
  const row = (platform: string, status: string) => ({ id: platform, platform, status, calendar_post_key: "post:abc", sprout_post_id: status === "scheduled" ? "1" : null, created_at: "2026-01-01T00:00:00Z" });
  const state = (...rows: any[]) => postSendState(pageSends(rows, post));

  it("is in Sprout only once both pages are", () => {
    expect(state()).toBe("none");
    expect(state(row("Instagram", "scheduled"))).toBe("partial");
    expect(state(row("Instagram", "scheduled"), row("Facebook", "failed"))).toBe("partial");
    expect(state(row("Instagram", "scheduled"), row("Facebook", "unconfirmed"))).toBe("unconfirmed");
    expect(state(row("Instagram", "scheduled"), row("Facebook", "scheduled"))).toBe("sent");
  });

  it("reads a post for one platform by its one row, as before", () => {
    expect(postSendState(pageSends([row("Instagram", "scheduled")] as any, { ...post, _alsoOn: undefined }))).toBe("sent");
  });

  it("never reads a Facebook draft as an Instagram post's own", () => {
    expect(postSendState(pageSends([row("Facebook", "scheduled")] as any, { ...post, _alsoOn: undefined }))).toBe("none");
  });

  it("says not confirmed before it says one of two", () => {
    expect(state(row("Instagram", "unconfirmed"))).toBe("unconfirmed");
  });
});
