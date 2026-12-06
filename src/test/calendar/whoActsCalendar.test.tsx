/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after postPanelTabs.test.tsx. */
// QA 2 Dec 2026, F2-02: the calendar shows its approve and choose-a-design controls by the same rule the
// Dashboard words its items with (canAct, src/lib/whoActs.ts), so the two never disagree about who can act.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostStatusChip } from "@/components/reports/calendar/PostStatusChip";
import { PostPanel } from "@/components/reports/calendar/PostPanel";
import { DesignRequestsProvider } from "@/components/reports/calendar/DesignRequestsContext";
import { canAct } from "@/lib/whoActs";

const f = vi.hoisted(() => ({ isClient: false, settings: true }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/telemetry", () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: !f.isClient, isClient: f.isClient }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: "me" } } } }), getUser: async () => ({ data: { user: { id: "me" } } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === "design_brand_settings" && f.settings ? { confirmed_at: "2026-10-20T10:00:00Z" } : null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.isClient = false; f.settings = true; });

const post = { _calendarPostKey: "post:p1", _calendarPostId: "p1", platform: "Instagram", format: "Single image", copy: "Join us Friday!", date_label: "2026-12-04" };
function panel(iterations: any[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post as any} postIterations={iterations} clientId="c1" clientContext={{ client_name: "Pay The Pyper" } as any} clientTimezone="UTC" initialTab="design" />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}
const designOption = { id: "d1", created_at: "2026-12-01T10:00:00Z", variant_group_id: "g", variant_angle: "Design option 1", media_urls: ["https://x/d1.png"], is_selected: false };
const olderDesign = { id: "o1", created_at: "2026-11-01T10:00:00Z", variant_group_id: "g0", variant_angle: "Bold", media_urls: ["https://x/o1.png"], is_selected: false };

describe("F2-02 the calendar's controls follow the shared rule", () => {
  for (const isClient of [false, true]) {
    const viewer = { isClient };
    const who = isClient ? "a client" : "staff";

    it(`offers ${who} the approve chip exactly when the rule says they can approve`, () => {
      f.isClient = isClient;
      render(<PostStatusChip status="designed" onToggleApproved={() => {}} />);
      expect(!!screen.queryByRole("button", { name: "Mark as approved" })).toBe(canAct("approve", viewer));
    });

    it(`offers ${who} "Use this design" exactly when the rule says they can choose a design (designs set up)`, async () => {
      f.isClient = isClient;
      panel([designOption]);
      await screen.findByText("Design");
      expect(!!(await screen.findByRole("button", { name: "Use this design" }).catch(() => null))).toBe(canAct("design", viewer, { designsReady: true }));
    });

    it(`offers ${who} an older design's "Use" exactly when the rule says they can choose one (designs not set up)`, async () => {
      f.isClient = isClient;
      f.settings = false;
      panel([olderDesign]);
      await screen.findByText("1 design");
      expect(!!screen.queryByRole("button", { name: "Use for this post" })).toBe(canAct("design", viewer, { designsReady: false }));
    });
  }
});
