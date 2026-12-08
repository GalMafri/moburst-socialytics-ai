/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// A8-03: useClientSweep (hooks/useThoughtLeadership.ts) reads "is paid work on for this client" from the client.sweep
// answer, with retry:false and staleTime: Infinity. One failed answer (a 500 from the sweep's own database read, a 504
// on a cold start) makes spend false for the whole visit: Write the draft, New image, Extend the plan, Read posts
// again and Read the site again are all hidden with no word, and nothing asks again (a second observer, as when
// another piece opens, reuses the cached "false").
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const calls = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    functions: {
      invoke: async () => {
        calls.n += 1;
        if (calls.n === 1) return { data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status: 500, json: async () => ({ error: "Something went wrong. Try again." }) } } };
        return { data: { pieces: 0, people: 0, images: 0, spend: true }, error: null };
      },
    },
  },
}));

import { useClientSweep } from "@/hooks/useThoughtLeadership";

describe("A8-03 a failed sweep hides paid buttons for the visit", () => {
  it("asks again for whether spend is on once the server answers, e.g. when another piece's actions mount", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: 60_000 } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const first = renderHook(() => useClientSweep("c1"), { wrapper });
    await waitFor(() => expect(calls.n).toBe(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(first.result.current.spend).toBe(false);
    // The server is fine now; the person opens a piece, so PieceActions mounts its own useClientSweep for the same client.
    const second = renderHook(() => useClientSweep("c1"), { wrapper });
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(calls.n, "the second observer asked the server again").toBeGreaterThan(1);
    expect(second.result.current.spend).toBe(true);
  });
});
