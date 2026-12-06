// The week board (Dec 2026 design pass): an empty day is a slim row, cards clamp their copy
// to three lines, the time stays in the chip row, and a day's cards sit in one even grid.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { CalendarKanban } from "@/components/reports/calendar/CalendarKanban";
import { PostCard } from "@/components/reports/calendar/PostCard";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false }) }));

const long = "First sentence of a long post. ".repeat(30);
const week = [
  { day: "Monday", date_label: "Dec 7", posts: [
    { platform: "LinkedIn", format: "Single image", posting_time: "09:00", copy: long, _calendarPostKey: "a" },
    { platform: "Instagram", format: "Story", posting_time: "10:00", copy: "A Story.", _calendarPostKey: "b" },
  ] },
  { day: "Tuesday", date_label: "Dec 8", posts: [] },
];
const ALL = { platform: "all", status: "all", language: "all", day: "all" } as never;

afterEach(cleanup);

describe("the week board", () => {
  it("draws an empty day as a slim row, not a glass card, and a day with posts as a rail beside an even grid", () => {
    render(<CalendarKanban contentCalendar={week} postIterations={[]} scheduledPosts={[]} filters={ALL} onCardClick={() => {}} onToggleApproved={() => {}} />);
    const tuesday = screen.getByRole("region", { name: "Tuesday" });
    expect(within(tuesday).getByText("No posts")).toBeTruthy();
    expect(tuesday.className).not.toMatch(/(^|\s)glass(\s|$)/);
    expect(tuesday.querySelector("button")).toBeNull();
    const monday = screen.getByRole("region", { name: "Monday" });
    expect(monday.className).toContain("md:grid-cols-[132px_minmax(0,1fr)]");
    // Both cards are cells of one stretching grid.
    const cards = monday.querySelectorAll("button[aria-label^='Open']");
    expect(cards.length).toBe(2);
    // Cards are at least 300px wide and at most three to a row.
    const gridClass = cards[0].closest(".items-stretch")!.className;
    expect(gridClass).toContain("300px");
    expect(gridClass).toContain("/3)");
    const grid = cards[0].closest(".items-stretch")!;
    expect(grid).toBe(cards[1].closest(".items-stretch"));
  });

  it("clamps a post's copy to three lines and keeps the time in the chip row", () => {
    render(<PostCard post={week[0].posts[0]} iteration={null} status="draft" onOpen={() => {}} />);
    const copy = screen.getByTestId("post-card-copy");
    expect(copy.className).toContain("line-clamp-3");
    const time = screen.getByText("09:00");
    const chips = time.closest("div")!;
    expect(chips.textContent).toContain("LinkedIn");
    const cluster = time.closest(".shrink-0")!;
    expect(cluster.className).toContain("whitespace-nowrap");
  });

  it("clamps a Story's message the same way", () => {
    const { container } = render(<PostCard post={week[0].posts[1]} iteration={null} status="draft" onOpen={() => {}} />);
    expect(container.querySelector("[data-story-card] p.line-clamp-3")).not.toBeNull();
  });
});
