/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/clientOverview.render.test.tsx. */
// QA 2 Dec 2026, F2-02: the Dashboard's items say who can act on them, by the same rule the calendar uses to show
// the control (canAct, src/lib/whoActs.ts). A client's Dashboard listed "N posts going out in the next three days
// are not approved yet" as a warning linking to the calendar, where approving is Moburst's (the approve chip is
// staff-only). A viewer who cannot act now reads the fact as a calm status line; one who can keeps the to-do.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { actionItems, contentWeek, type ContentWeek, type WeekPost } from "@/lib/clientOverview";
import { canAct } from "@/lib/whoActs";
import { thisWeek } from "@/lib/weekWindow";

const f = vi.hoisted(() => ({ isClient: true, designsReady: false }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isClient: f.isClient, isMoburstStaff: !f.isClient }) }));
vi.mock("@/lib/openTopics", () => ({ fetchOpenTopics: async () => [] }));
vi.mock("@/lib/nextRun", () => ({ fetchNextRun: async () => null }));
vi.mock("../../supabase/functions/_shared/reports/shownFields", () => ({ readShownInsights: async () => null }));
vi.mock("@/components/competitive/CompetitiveSnapshot", () => ({ buildCompetitiveContext: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const q: any = {};
      for (const m of ["select", "eq", "is", "not", "gte", "lte", "in", "order", "limit", "range"]) q[m] = () => q;
      q.maybeSingle = async () => ({
        data: table === "clients" ? { id: "c", name: "Alpha", timezone: "UTC" }
          : table === "design_brand_settings" && f.designsReady ? { confirmed_at: "2026-11-01T00:00:00Z" }
          : null,
        error: null,
      });
      q.then = (ok: any, no: any) => Promise.resolve({
        data: table === "calendar_posts" ? [
          { id: "1", post_key: "k1", post_date: "2026-12-03", platform: "LinkedIn", source: "plan", copy: "today" },
          { id: "2", post_key: "k2", post_date: "2026-12-04", platform: "Instagram", source: "plan", copy: "tomorrow" },
        ] : [],
        error: null,
      }).then(ok, no);
      return q;
    },
  },
}));
import { ClientOverview } from "@/components/dashboard/ClientOverview";

const CLIENT = { isClient: true };
const STAFF = { isClient: false };
const week = thisWeek("UTC", new Date("2026-12-03T09:00:00Z"));
const posts: WeekPost[] = [
  { id: "1", post_key: "k1", post_date: "2026-12-03", platform: "LinkedIn", source: "plan", copy: "today" },
  { id: "2", post_key: "k2", post_date: "2026-12-04", platform: "Instagram", source: "plan", copy: "tomorrow" },
  { id: "3", post_key: "k3", post_date: "2026-12-05", platform: "X", source: "plan", copy: "Saturday" },
];
const content: ContentWeek = contentWeek(posts, [], week);
const items = (viewer: { isClient: boolean }, more: Partial<Parameters<typeof actionItems>[0]> = {}) =>
  actionItems({ clientId: "c", viewer, week, content, openTopics: 4, endorsedTests: 2, ...more });

beforeEach(() => { f.isClient = true; f.designsReady = false; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("F2-02 who can act on the Dashboard's items", () => {
  it("does not ask a client for approvals or design choices the calendar gives them no control for", () => {
    const list = items(CLIENT);
    expect(list.filter((i) => i.tone === "attention").map((i) => i.key)).toEqual([]);
    expect(list.every((i) => !i.canAct && !i.href && i.tone === "info")).toBe(true);
    expect(list.find((i) => i.key === "approve")!.text).toBe("3 posts go out in the next three days; Moburst is finishing their approval.");
    expect(list.find((i) => i.key === "design")!.text).toBe("Moburst is finishing the designs for 3 posts still to go this week.");
    expect(list.find((i) => i.key === "topics")!.text).toBe("Moburst is reviewing 4 topics competitors are posting about.");
    expect(list.find((i) => i.key === "tests")!.text).toBe("Moburst has added 2 suggested tests from the competitive analysis to the content plan.");
    // Said for one too.
    const one = actionItems({ clientId: "c", viewer: CLIENT, week, content: contentWeek(posts.slice(1, 2), [], week), openTopics: 1, endorsedTests: 1 });
    expect(one.map((i) => i.text)).toEqual([
      "1 post goes out in the next three days; Moburst is finishing its approval.",
      "Moburst is finishing the design for 1 post still to go this week.",
      "Moburst is reviewing 1 topic competitors are posting about.",
      "Moburst has added 1 suggested test from the competitive analysis to the content plan.",
    ]);
  });

  it("keeps the design to-do for a client once their designs are set up, as the calendar lets them make and choose one", () => {
    const list = items(CLIENT, { designsReady: true });
    expect(list.find((i) => i.key === "design")).toMatchObject({ canAct: true, tone: "attention", text: "3 posts still to go this week have no design chosen yet." });
    expect(list.find((i) => i.key === "design")!.href).toBe(`/clients/c/calendar?week=${week.start}`);
    // Approving stays Moburst's.
    expect(list.find((i) => i.key === "approve")).toMatchObject({ canAct: false, tone: "info" });
  });

  it("gives staff the to-dos, linked to where they are done", () => {
    const list = items(STAFF);
    expect(list.map((i) => [i.key, i.tone, i.canAct])).toEqual([
      ["approve", "attention", true], ["design", "attention", true], ["topics", "info", true], ["tests", "info", true],
    ]);
    expect(list.map((i) => i.href)).toEqual([
      "/clients/c/calendar?week=2026-11-30", "/clients/c/calendar?week=2026-11-30", "/clients/c/competitive/feed", "/clients/c/competitive/reports",
    ]);
    expect(list[0].text).toBe("3 posts going out in the next three days are not approved yet.");
  });

  it("decides each item by the one rule the calendar's controls use", () => {
    for (const viewer of [CLIENT, STAFF]) {
      for (const designsReady of [false, true]) {
        const list = items(viewer, { designsReady });
        for (const item of list) expect(item.canAct).toBe(canAct(item.key, viewer, { designsReady }));
      }
    }
    // The rule itself: approving, topics and tests are Moburst's; designs are the client's too once set up.
    expect(["approve", "design", "topics", "tests"].map((w) => canAct(w as any, CLIENT))).toEqual([false, false, false, false]);
    expect(canAct("design", CLIENT, { designsReady: true })).toBe(true);
    expect(["approve", "design", "topics", "tests"].map((w) => canAct(w as any, STAFF))).toEqual([true, true, true, true]);
  });

  it("shows a client (and staff previewing as one, who then hold the client role) a status line with no warning or link", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T09:00:00Z"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ClientOverview clientId="c" /></MemoryRouter></QueryClientProvider>);
    const line = await screen.findByText("2 posts go out in the next three days; Moburst is finishing their approval.");
    expect(line.closest("a")).toBeNull();
    expect(screen.queryByText(/not approved yet/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no design chosen yet/)).not.toBeInTheDocument();
    expect(screen.getByText("Moburst is finishing the designs for 2 posts still to go this week.").closest("a")).toBeNull();
    // No warning icon anywhere in the list.
    const list = line.closest("ul")!;
    expect(within(list).queryAllByRole("link")).toEqual([]);
    expect(list.querySelector(".text-warning")).toBeNull();
  });

  it("shows staff the same posts as to-dos linked to the calendar", async () => {
    f.isClient = false;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T09:00:00Z"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ClientOverview clientId="c" /></MemoryRouter></QueryClientProvider>);
    const todo = await screen.findByText("2 posts going out in the next three days are not approved yet.");
    expect(todo.closest("a")).toHaveAttribute("href", "/clients/c/calendar?week=2026-11-30");
    expect(screen.getByText("2 posts still to go this week have no design chosen yet.").closest("a")).not.toBeNull();
  });
});
