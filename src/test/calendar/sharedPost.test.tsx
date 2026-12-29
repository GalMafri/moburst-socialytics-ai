/* eslint-disable @typescript-eslint/no-explicit-any -- Board posts and Supabase doubles are loosely typed. */
// One post for Facebook and Instagram on the calendar (spec: docs/superpowers/specs/
// 2026-12-29-shared-post-and-reference-choice-design.md, part B): one card on both platforms, a button that shares a
// post or takes that back until it is sent, and one choice in New post.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { visibleBoard } from "@/components/reports/calendar/CalendarKanban";
import { SharePost } from "@/components/reports/calendar/SharePost";
import { statusLabel } from "@/components/reports/calendar/postStatus";
import { boardPost, postedPlatforms, type CalendarPostRow } from "@/lib/calendarPosts";
import { buildCalendarExport, exportPlatforms } from "@/lib/calendarExport";
import { BOTH_PAGES, onePostPlatforms, platformChoices, platformOnFormat, savedPlatforms } from "@/lib/newPostChoices";

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: f.rpc, from: () => ({}), functions: { invoke: vi.fn() } } }));

const row = (over: Partial<CalendarPostRow>): CalendarPostRow => ({
  id: "p1", client_id: "c1", report_id: null, post_date: "2027-01-04", posting_time: "10:00", platform: "Instagram", format: "Carousel", pillar: null,
  copy: "One post for both pages.", hashtags: [], cta: null, visual_direction: null, rationale: null, language: null, reasons: [], source: "ad_hoc",
  plan_id: null, post_key: "post:p1", story_of: null, raw: {}, created_at: "2026-12-29T00:00:00Z", ...over,
});
const shared = row({ also_on: "Facebook" });
const linkedin = row({ id: "p2", post_key: "post:p2", platform: "LinkedIn" });
const ALL = { day: "all", platform: "all", status: "all", language: "all" };
const board = (platform: string, sent: any[] = []) =>
  visibleBoard([{ day: "Monday", date_label: "Jan 4", posts: [boardPost(shared), boardPost(linkedin)] }] as any, [], sent, { ...ALL, platform } as any);

beforeEach(() => { f.rpc.mockReset(); });
afterEach(cleanup);

describe("a shared post on the calendar", () => {
  it("is one card, found under either platform", () => {
    expect(board("all").shown).toBe(2);
    for (const p of ["Instagram", "Facebook"]) expect(board(p).days.flatMap((d) => d.posts).map((c) => c.post._calendarPostKey)).toEqual(["post:p1"]);
    expect(board("LinkedIn").days.flatMap((d) => d.posts).map((c) => c.post._calendarPostKey)).toEqual(["post:p2"]);
    expect(postedPlatforms([shared, linkedin])).toEqual(["Instagram", "Facebook", "LinkedIn"]);
  });

  it("says when only one of its pages is in Sprout", () => {
    const ig = { id: "s1", status: "scheduled", platform: "Instagram", calendar_post_key: "post:p1", sprout_post_id: "1", created_at: "2026-12-29T00:00:00Z" };
    const card = (sent: any[]) => board("Instagram", sent).days[0].posts[0];
    expect(card([ig])).toMatchObject({ status: "scheduled", sendState: "partial" });
    expect(card([ig, { ...ig, id: "s2", platform: "Facebook" }])).toMatchObject({ status: "scheduled", sendState: "sent" });
    expect(card([]).status).toBe("draft");
    expect(statusLabel("scheduled", true, "partial")).toBe("Draft in Sprout, 1 of 2");
    expect(statusLabel("scheduled", false, "partial")).toBe("Sent for scheduling, 1 of 2");
    expect(statusLabel("scheduled", true, "sent")).toBe("Draft in Sprout");
  });

  it("is in the PDF for either platform, named with both, and left out only when neither is wanted", () => {
    const make = (platforms: string[] | null, notNow: string[] = []) =>
      buildCalendarExport({ rows: [shared], iterations: [], from: "2027-01-04", to: "2027-01-10", platforms, notNow: new Set(notNow) });
    expect(exportPlatforms([shared], "2027-01-04", "2027-01-10", new Set()).map((p) => p.name)).toEqual(["Instagram", "Facebook"]);
    expect(make(["facebook"]).counts.posts).toBe(1);
    expect(make(null, ["instagram"]).counts.posts).toBe(1);
    expect(make(null, ["instagram", "facebook"]).counts.posts).toBe(0);
    expect(make(null).platforms).toEqual(["Instagram", "Facebook"]);
    expect(make(null).days[0].posts[0]).toMatchObject({ platform: "Instagram", alsoOn: "Facebook" });
    expect(buildCalendarExport({ rows: [linkedin], iterations: [], from: "2027-01-04", to: "2027-01-10", platforms: null, notNow: new Set() }).days[0].posts[0]).not.toHaveProperty("alsoOn");
  });
});

describe("Also post to", () => {
  const draw = (r: CalendarPostRow, sentThere = false) => render(<QueryClientProvider client={new QueryClient()}><SharePost post={boardPost(r) as any} clientId="c1" sentThere={sentThere} /></QueryClientProvider>);

  it("shares an Instagram post with Facebook", async () => {
    f.rpc.mockResolvedValue({ data: "Facebook", error: null });
    draw(row({}));
    fireEvent.click(screen.getByRole("button", { name: "Also post to Facebook" }));
    await waitFor(() => expect(f.rpc).toHaveBeenCalledWith("calendar_post_share", { p_post: "p1", p_on: true }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("takes it back, and holds that once the other page is in Sprout, saying why", async () => {
    f.rpc.mockResolvedValue({ data: null, error: null });
    draw(shared);
    fireEvent.click(screen.getByRole("button", { name: "Take off Facebook" }));
    await waitFor(() => expect(f.rpc).toHaveBeenCalledWith("calendar_post_share", { p_post: "p1", p_on: false }));
    cleanup();
    draw(shared, true);
    expect(screen.getByRole("button", { name: /Take off Facebook/ })).toBeDisabled();
    expect(screen.getByText("It's already in Sprout for Facebook.")).toBeInTheDocument();
  });

  it("says so in the app's own words when the server refuses", async () => {
    f.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "You cannot change this post." } });
    draw(row({ platform: "Facebook" }));
    fireEvent.click(screen.getByRole("button", { name: "Also post to Instagram" }));
    expect(await screen.findByText("Not on Instagram yet.")).toBeInTheDocument();
    expect(screen.queryByText(/cannot change/)).toBeNull();
  });

  it("is not offered for a Story, another platform, or a report's own board", () => {
    draw(row({ format: "Story" })); draw(linkedin); draw(row({ id: "" }));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("New post", () => {
  it("offers both as one choice when the client has both, never for a Story or several posts", () => {
    const own = ["Instagram", "LinkedIn", "Facebook"];
    expect(onePostPlatforms(own, "auto")).toEqual([...own, BOTH_PAGES]);
    expect(onePostPlatforms(own, "Story")).toEqual(["Instagram", "Facebook"]);
    expect(onePostPlatforms(["Instagram", "LinkedIn"], "auto")).toEqual(["Instagram", "LinkedIn"]);
    expect(platformChoices(own, "auto")).toEqual(own);
    expect(platformOnFormat(BOTH_PAGES, "Carousel", own)).toBe(BOTH_PAGES);
    expect(platformOnFormat(BOTH_PAGES, "Story", own)).toBe("");
  });

  it("saves it as an Instagram post that is also on Facebook", () => {
    expect(savedPlatforms(BOTH_PAGES)).toEqual({ platform: "Instagram", also_on: "Facebook" });
    expect(savedPlatforms("LinkedIn")).toEqual({ platform: "LinkedIn", also_on: null });
  });
});
