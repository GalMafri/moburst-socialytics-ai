/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// QA 15 Dec 2026 (TL5): a thought leadership control (cadence select, Auto-draft, Pin, Drop) was free again the
// moment the server answered, while the person's row was still being read again. For that moment the control showed
// the old value and could be pressed on it. It now stays busy until the read lands.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ invoked: 0, refuse: false }));
vi.mock("@/hooks/use-toast", () => ({ toast: () => undefined }));
vi.mock("@/lib/quietSend", async (orig) => ({ ...(await orig<any>()), sendQuietly: (send: any) => Promise.resolve(send()) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: async () => { f.invoked++; return f.refuse ? { data: null, error: { name: "FunctionsHttpError", message: "refused", context: { status: 403 } } } : { data: { ok: true }, error: null }; } }, auth: { getSession: async () => ({ data: { session: null } }) } } }));
import { useTlAction } from "@/hooks/useThoughtLeadership";
afterEach(() => { f.invoked = 0; f.refuse = false; });

/** Runs one action while the read that follows it is held; returns what `busy` shows once the server has answered. */
async function busyAfterAnswer(action: any) {
  const gate = new Promise<void>((r) => { release = r; });
  let reads = 0;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => {
    const row = useQuery({ queryKey: ["tl", "person", "p1"], queryFn: async () => { reads++; if (reads > 1) await gate; return reads; } });
    return { ...useTlAction(), row };
  }, { wrapper });
  await waitFor(() => expect(result.current.row.data).toBe(1));
  let done = false;
  act(() => { void result.current.run(action, { person_id: "p1" }).then(() => { done = true; }); });
  await waitFor(() => expect(f.invoked).toBe(1));
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  return { result, reads: () => reads, done: () => done };
}
let release: () => void = () => undefined;

describe("TL5 a control stays busy until the row has been read again", () => {
  it("is busy while the read that follows the action is still going, and free once it lands", async () => {
    const run = await busyAfterAnswer("person.update");
    // The server has answered; the person's row is still being read again.
    expect(run.reads()).toBe(2);
    expect(run.result.current.busy).toBe("person.update");
    expect(run.done()).toBe(false);
    await act(async () => { release(); });
    await waitFor(() => expect(run.result.current.busy).toBeNull());
    expect(run.done()).toBe(true);
  });

  it("is free at once when the server refused: nothing changed, so there is nothing to wait for", async () => {
    f.refuse = true;
    const run = await busyAfterAnswer("person.update");
    expect(run.result.current.busy).toBeNull();
    expect(run.done()).toBe(true);
    await act(async () => { release(); });
  });

  it.each(["person.linkable_users", "linkedin.status", "linkedin.connect", "company.find"] as const)("is free at once after %s, which only reads", async (action) => {
    const run = await busyAfterAnswer(action);
    expect(run.result.current.busy).toBeNull();
    expect(run.done()).toBe(true);
    await act(async () => { release(); });
  });
});
