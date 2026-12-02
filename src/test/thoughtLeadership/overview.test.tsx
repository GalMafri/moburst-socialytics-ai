/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// The section's first page counts, for each client, only the pieces of active
// people: an archived person's pieces are not in the client page's list, so
// they are not in "this month" or "waiting" either (as useTlWaiting skips them).
// QA 2 Dec 2026, T1-03.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, type FakeState } from "./fakeDb";

const who = vi.hoisted(() => ({ db: null as unknown as FakeState }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import { useTlOverview } from "@/hooks/useThoughtLeadership";

describe("useTlOverview", () => {
  it("counts only active people's pieces: an archived person's waiting and planned pieces are left out", async () => {
    who.db = fakeState();
    who.db.tables = {
      tl_people: [
        { id: "p-active", client_id: "c1", archived_at: null },
        { id: "p-gone", client_id: "c1", archived_at: "2026-11-30T10:00:00Z" },
      ],
      tl_pieces: [
        { id: "a1", client_id: "c1", person_id: "p-active", status: "draft", planned_for: "2026-12-08" },
        { id: "g1", client_id: "c1", person_id: "p-gone", status: "waiting_approval", planned_for: "2026-12-09" },
        { id: "g2", client_id: "c1", person_id: "p-gone", status: "idea", planned_for: "2026-12-16" },
      ],
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useTlOverview("2026-12-01", "2026-12-31"), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    // What the client page shows: one active person, one piece this month, nothing waiting.
    expect(result.current.data!.get("c1")).toEqual({ people: 1, month: 1, waiting: 0 });
  });
});
