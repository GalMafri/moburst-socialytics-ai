/* eslint-disable @typescript-eslint/no-explicit-any -- Partial design request doubles. */
// QA 2 Dec 2026 (live, Bader Law, week of 7 Dec): a calendar card without a design shows nothing where its design
// goes, as the thought leadership cards do since #98. While a design is being made it shows only a small spinner;
// a designed card shows its design. Where the post stands (queued, not made, filmed) stays a short line on the card.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const f = vi.hoisted(() => ({ request: null as any, weekState: null as any }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false }) }));
vi.mock("@/components/reports/calendar/DesignRequestsContext", () => ({
  useDesignRequestForPost: () => f.request,
  useWeekStateForPost: () => f.weekState,
}));

import { PostCard } from "@/components/reports/calendar/PostCard";

afterEach(() => { cleanup(); f.request = null; f.weekState = null; });

const feed = { _calendarPostKey: "post:1", platform: "Instagram", format: "Single image", posting_time: "10:00", copy: "A post about estate planning." };
const story = { _calendarPostKey: "post:2", platform: "Instagram", format: "Story", posting_time: "09:00", copy: "A message for the Story." };
const designed = { id: "it-1", media_urls: ["https://x.test/a.png"], is_selected: true, is_approved: false };
const preparing = { id: "r1", client_id: "c1", calendar_post_key: "post:1", status: "preparing", stage: "designing", kind: "single", options_wanted: 1, options_ready: 0, created_at: "2026-12-02T10:00:00Z", updated_at: "2026-12-02T10:00:00Z" };

describe("a feed post card", () => {
  it("shows nothing where the design goes when it has none", () => {
    render(<PostCard post={feed} iteration={null} status="draft" onOpen={() => {}} />);
    expect(screen.queryByText("No design yet")).toBeNull();
    expect(screen.queryByTestId("post-card-media")).toBeNull();
    expect(screen.queryByTestId("post-card-making")).toBeNull();
  });

  it("shows only a small spinner while its design is being made", () => {
    f.request = preparing;
    render(<PostCard post={feed} iteration={null} status="draft" onOpen={() => {}} />);
    const making = screen.getByTestId("post-card-making");
    expect(making.querySelector(".animate-spin")).not.toBeNull();
    expect(making.className).toContain("h-12");
    expect(screen.queryByText("No design yet")).toBeNull();
    expect(screen.queryByTestId("post-card-media")).toBeNull();
  });

  it("shows its design when it has one", () => {
    const { container } = render(<PostCard post={feed} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(screen.getByTestId("post-card-media")).toBeTruthy();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://x.test/a.png");
  });

  it("says in a short line that a post waits in the week's design queue", () => {
    f.weekState = "queued";
    render(<PostCard post={feed} iteration={null} status="draft" onOpen={() => {}} />);
    expect(screen.getByText("Queued for design")).toBeTruthy();
    expect(screen.queryByTestId("post-card-media")).toBeNull();
  });
});

describe("a Story card", () => {
  it("shows no empty frame when the Story has no design", () => {
    const { container } = render(<PostCard post={story} iteration={null} status="draft" onOpen={() => {}} />);
    expect(container.querySelector("[data-story-thumb]")).toBeNull();
  });

  it("shows its design when it has one", () => {
    const { container } = render(<PostCard post={story} iteration={designed} status="designed" onOpen={() => {}} />);
    expect(container.querySelector("[data-story-thumb] img")?.getAttribute("src")).toBe("https://x.test/a.png");
  });

  it("plays an uploaded video in its frame", () => {
    const { container } = render(<PostCard post={story} iteration={{ ...designed, media_urls: ["https://x.test/a.mp4"] }} status="designed" onOpen={() => {}} />);
    expect(container.querySelector("[data-story-thumb] video")?.getAttribute("src")).toBe("https://x.test/a.mp4");
    expect(container.querySelector("[data-story-thumb] img")).toBeNull();
  });

  it("shows only a small spinner while its design is being made", () => {
    f.request = { ...preparing, calendar_post_key: "post:2" };
    const { container } = render(<PostCard post={story} iteration={null} status="draft" onOpen={() => {}} />);
    expect(container.querySelector("[data-story-making] .animate-spin")).not.toBeNull();
    expect(container.querySelector("[data-story-thumb]")).toBeNull();
  });
});
