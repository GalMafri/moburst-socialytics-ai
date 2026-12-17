/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// The client's answers on approval links, on the calendar (Lital, 17 Dec 2026):
// a line on the post's card with the client's latest decision, a "Client
// feedback" list in the post's panel, and a note when the post changed after
// the client saw it.
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostCard } from "@/components/reports/calendar/PostCard";
import { ClientFeedbackProvider } from "@/components/reports/calendar/ClientFeedbackContext";
import { ClientFeedback } from "@/components/reports/calendar/ClientFeedback";
import { ClientFeedbackBar } from "@/components/reports/calendar/ClientFeedbackBar";
import { fireEvent } from "@testing-library/react";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false }) }));

const f = vi.hoisted(() => ({ feedback: [] as any[], links: [] as any[] }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: (table: string) => {
    const rows = () => (table === "calendar_approval_feedback" ? f.feedback : table === "calendar_approval_links" ? f.links : []);
    const q: any = {
      select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, range: () => q, limit: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: rows(), error: null }).then(ok, fail),
    };
    return q;
  },
  channel: () => ({ on: function () { return this; }, subscribe: function () { return this; } }),
  removeChannel: () => undefined,
} }));

const seen = (copy: string) => ({
  days: [{ date: "2026-12-21", label: "Monday, Dec 21", posts: [{ key: "k1", date: "2026-12-21", time: "", platform: "LinkedIn", platformKey: "linkedin", format: "Single image", isStory: false, textOnly: false, copy, hashtags: [], cta: "", media: [{ url: "https://x.test/a.png", kind: "image" }], stories: [] }] }],
  counts: { posts: 1, stories: 0 }, platforms: ["LinkedIn"],
});
const entry = (kind: string, created_at: string, over: any = {}) => ({ id: created_at, link_id: "l1", client_id: "c1", post_key: "k1", kind, comment: kind === "approve" ? null : "Make it shorter", author_name: "Dana", created_at, ...over });
const feed = { platform: "LinkedIn", format: "Single image", language: "en", posting_time: "09:00", copy: "Three things we changed.", _calendarPostKey: "k1" };
const designed = { id: "it-1", media_urls: ["https://x.test/a.png"], is_selected: true, is_approved: false };

beforeEach(() => { f.feedback = []; f.links = []; localStorage.clear(); });
afterEach(cleanup);

const inProvider = (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><ClientFeedbackProvider clientId="c1">{ui}</ClientFeedbackProvider></QueryClientProvider>);
};

describe("the client's answers on a calendar card", () => {
  it("says the client approved, with the day", async () => {
    f.feedback = [entry("approve", "2026-12-22T09:00:00Z")];
    inProvider(<PostCard post={feed as any} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(await screen.findByText(/Client approved, Dec 22/)).toBeInTheDocument();
  });

  it("goes by the newest answer", async () => {
    f.feedback = [entry("changes", "2026-12-23T09:00:00Z"), entry("approve", "2026-12-22T09:00:00Z")];
    inProvider(<PostCard post={feed as any} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(await screen.findByText(/Client asked for changes, Dec 23/)).toBeInTheDocument();
    expect(screen.queryByText(/Client approved/)).toBeNull();
  });

  it("shows a comment on the card when it is the newest answer", async () => {
    f.feedback = [entry("approve", "2026-12-22T09:00:00Z"), entry("comment", "2026-12-23T09:00:00Z", { comment: "Could the headline be bigger" })];
    inProvider(<PostCard post={feed as any} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(await screen.findByText(/Client comment: Could the headline be bigger/)).toBeInTheDocument();
    expect(screen.queryByText(/Client approved/)).toBeNull();
  });

  it("counts the comments when a post has several", async () => {
    f.feedback = [entry("comment", "2026-12-22T09:00:00Z", { comment: "One" }), entry("comment", "2026-12-23T09:00:00Z", { comment: "Two" })];
    inProvider(<PostCard post={feed as any} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(await screen.findByText(/Client comment: Two \(2 comments\)/)).toBeInTheDocument();
  });

  it("says when the post changed after the client saw it", async () => {
    f.feedback = [entry("approve", "2026-12-22T09:00:00Z")];
    f.links = [{ id: "l1", created_at: "2026-12-20T00:00:00Z", snapshot: seen("The copy the client saw.") }];
    inProvider(<PostCard post={feed as any} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(await screen.findByText(/Changed since the client saw it/)).toBeInTheDocument();
  });

  it("draws a card outside the calendar's provider as before", () => {
    render(<PostCard post={feed as any} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(screen.queryByText(/^Client /)).toBeNull();
  });
});

describe("the Client feedback list in a post's panel", () => {
  it("lists every answer, newest first, with who, when, what and the comment", async () => {
    f.feedback = [entry("approve", "2026-12-24T09:00:00Z", { author_name: "Lee" }), entry("changes", "2026-12-22T09:00:00Z"), entry("comment", "2026-12-23T09:00:00Z", { comment: "Love the photo" })];
    inProvider(<ClientFeedback postKey="k1" copy="Three things we changed." media={["https://x.test/a.png"]} />);
    const list = await screen.findByRole("list", { name: "Client feedback" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatch(/Lee.*Approved/);
    expect(items[1]).toMatch(/Dana.*Comment.*Love the photo/);
    expect(items[2]).toMatch(/Dana.*Asked for changes.*Make it shorter/);
  });

  it("shows nothing for a post with no answers", async () => {
    const { container } = inProvider(<ClientFeedback postKey="k1" copy="x" media={[]} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
  });

  it("sits in the post's panel", () => {
    const panel = readFileSync(join(process.cwd(), "src/components/reports/calendar/PostPanel.tsx"), "utf8");
    expect(panel).toMatch(/<ClientFeedback\b/);
    const tab = readFileSync(join(process.cwd(), "src/components/reports/calendar/ContentIdeasTab.tsx"), "utf8");
    expect(tab).toMatch(/<ClientFeedbackProvider\b/);
  });
});


describe("the Client feedback bar at the top of the calendar", () => {
  const posts = [
    { id: "p1", post_key: "k1", post_date: "2026-12-21", platform: "linkedin" },
    { id: "p2", post_key: "k2", post_date: "2026-12-22", platform: "instagram" },
    { id: "p3", post_key: "st2", post_date: "2026-12-22", platform: "instagram", story_of: "k2" },
  ];
  const bar = (onOpen: (post: { id: string; post_date: string }) => void = () => {}) => inProvider(<ClientFeedbackBar clientId="c1" posts={posts} onOpen={onOpen} />);

  it("lists the answers newer than the last look, newest first, with date, kind and who", async () => {
    f.feedback = [
      entry("approve", "2026-12-22T09:00:00Z", { author_name: "Lee" }),
      entry("comment", "2026-12-24T09:00:00Z", { post_key: "k2", comment: "Love the photo", author_name: "Dana" }),
    ];
    localStorage.setItem("client-feedback-seen:c1", "2026-12-01T00:00:00Z");
    bar();
    const items = (await screen.findAllByRole("listitem")).map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatch(/Dec 22.*Instagram.*Commented by Dana.*Love the photo/);
    expect(items[1]).toMatch(/Dec 21.*LinkedIn.*Approved by Lee/);
    expect(screen.getByText("2 new answers from the client")).toBeInTheDocument();
  });

  it("leaves out answers the person already saw", async () => {
    f.feedback = [entry("approve", "2026-12-22T09:00:00Z"), entry("changes", "2026-12-26T09:00:00Z", { post_key: "k2" })];
    localStorage.setItem("client-feedback-seen:c1", "2026-12-23T00:00:00Z");
    bar();
    expect(await screen.findAllByRole("listitem")).toHaveLength(1);
  });

  it("opens the post when an answer is pressed, and a Story's answer opens its post", async () => {
    f.feedback = [entry("changes", "2026-12-24T09:00:00Z", { post_key: "st2", comment: "Bigger text" })];
    localStorage.setItem("client-feedback-seen:c1", "2026-12-01T00:00:00Z");
    const opened: string[] = [];
    bar((p: any) => opened.push(p.id));
    fireEvent.click(await screen.findByRole("button", { name: /Asked for changes by Dana/ }));
    expect(opened).toEqual(["p2"]);
  });

  it("clears on Mark as seen and stays clear until the client answers again", async () => {
    f.feedback = [entry("approve", "2026-12-22T09:00:00Z")];
    localStorage.setItem("client-feedback-seen:c1", "2026-12-01T00:00:00Z");
    const { container } = bar();
    fireEvent.click(await screen.findByRole("button", { name: "Mark as seen" }));
    expect(container.textContent).toBe("");
    expect(new Date(localStorage.getItem("client-feedback-seen:c1")!).getTime()).toBeGreaterThanOrEqual(new Date("2026-12-22T09:00:00Z").getTime());
  });

  it("shows nothing when there is nothing new", async () => {
    const { container } = bar();
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
  });
});
