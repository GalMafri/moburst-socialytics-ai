/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// UI pass, 2 Dec 2026 (Lital: "walls of text and weird cut off text"). A
// calendar card showed three lines of copy and then an ellipsis mid-word, and
// cut its pillar to "Thought lea…"; the post panel showed the visual direction
// and the idea as grey slabs of one paragraph each. A card now shows the copy's
// opening in whole sentences and its pillar in full, and the panel shows a
// long visual or idea as a lead line and points.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostCard } from "@/components/reports/calendar/PostCard";
import { CopyEditor } from "@/components/reports/calendar/CopyEditor";
import { copyOpening } from "@/lib/postCopy";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) }; return q; },
} }));
afterEach(cleanup);

// A board card's copy is clamped to three lines on purpose (Dec 2026 design pass); nothing else may be cut.
const cuts = (root: Element) => Array.from(root.querySelectorAll("*")).filter((el) => !/^(post|story)-card-copy$/.test(el.getAttribute("data-testid") ?? "")).filter((el) => /\btruncate\b|\bline-clamp-\d/.test(el.getAttribute("class") ?? ""));

const LONG_PILLAR = "Thought leadership from the founders on measuring visibility in AI answers";
const SLAB = "Most teams still measure search the way they did in 2019. That misses where buyers now ask their questions first. We tracked 1,200 prompts across four assistants for a quarter. The brands that showed up were the ones cited by trade press, not the ones with the most pages. Here is what we changed in our own plan after reading the results.";

describe("a calendar card", () => {
  it("shows its pillar in full and cuts no text", () => {
    const { container } = render(<PostCard post={{ platform: "LinkedIn", format: "Single image", copy: "Short copy.", pillar: LONG_PILLAR, _reasons: [{ type: "trend", label: "A trend this week" }] } as any} iteration={null} status="draft" onOpen={() => {}} />);
    expect(screen.getByText(LONG_PILLAR)).toBeTruthy();
    expect(cuts(container)).toEqual([]);
  });

  it("shows the copy's opening paragraph whole, and a slab in whole sentences with no ellipsis", () => {
    const copy = `Measuring AI visibility is not like measuring SEO.\n\n${SLAB}`;
    const { container, unmount } = render(<PostCard post={{ platform: "LinkedIn", format: "Single image", copy }} iteration={null} status="draft" onOpen={() => {}} />);
    expect(screen.getByText("Measuring AI visibility is not like measuring SEO.")).toBeTruthy();
    expect(cuts(container)).toEqual([]);
    unmount();
    const opening = copyOpening(SLAB);
    expect(SLAB.startsWith(opening)).toBe(true);
    expect(opening).toMatch(/\.$/);
    expect(opening.length).toBeLessThan(SLAB.length);
    expect(opening.length).toBeGreaterThan(80);
    expect(opening).not.toMatch(/…|\.\.\.$/);
  });
});

describe("copyOpening", () => {
  it("keeps a short first paragraph as it is and never cuts inside a sentence", () => {
    expect(copyOpening("One line.\nTwo line.\n\nThree.")).toBe("One line.\nTwo line.");
    expect(copyOpening("  \n\nHook here.\n\nBody.")).toBe("Hook here.");
    const one = "A".repeat(400);
    expect(copyOpening(one)).toBe(one);
  });
});

describe("the post panel's visual and idea", () => {
  it("shows a long visual and idea as a lead line and points, in readable white text", () => {
    const post = { _calendarPostKey: "post:p1", platform: "Instagram", format: "Single image", copy: "Join us Friday.", visual_direction: SLAB, rationale: SLAB };
    render(<QueryClientProvider client={new QueryClient()}><CopyEditor post={post} clientId="c1" brand="Pay The Pyper" /></QueryClientProvider>);
    for (const name of ["Visual", "Idea"]) {
      const section = screen.getByRole("region", { name });
      // The first sentence leads; each one after it is a point of its own.
      const lead = Array.from(section.querySelectorAll("p")).find((p) => p.textContent === "Most teams still measure search the way they did in 2019.");
      expect(lead).toBeTruthy();
      expect(within(section).getAllByRole("listitem").length).toBeGreaterThanOrEqual(4);
      expect(section.querySelector(".text-muted-foreground")).toBeNull();
    }
  });
});

describe("the regenerate note box", () => {
  it("brings itself and its Regenerate button into view when it opens", () => {
    const seen = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = seen;
    try {
      render(<QueryClientProvider client={new QueryClient()}><CopyEditor post={{ _calendarPostKey: "post:p1", platform: "Instagram", copy: "Join us Friday." }} clientId="c1" brand="B" /></QueryClientProvider>);
      fireEvent.click(screen.getByRole("button", { name: "Regenerate copy" }));
      expect(seen).toHaveBeenCalled();
      expect(seen.mock.calls[0][0]).toMatchObject({ block: "nearest" });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
