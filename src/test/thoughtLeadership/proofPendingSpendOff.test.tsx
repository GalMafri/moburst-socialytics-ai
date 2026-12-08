/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// A8-05: a link added while spend is off waits (nothing is queued, the sweep queues it when spend turns on). The card
// must not say it is being read, and the library must not be looked at again every 15 seconds meanwhile.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ db: null as unknown as FakeState }));
vi.mock("@/hooks/use-toast", () => ({ toast: () => undefined, useToast: () => ({ toast: () => undefined }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import { ProofLibrary } from "@/components/thought-leadership/ProofLibrary";
import { useTlProof } from "@/hooks/useThoughtLeadership";

const pending = [{ id: "pr1", client_id: "c1", url: "https://news.example.com/acme", title: "Acme case study", status: "pending", outside_domain: true, read_at: null }] as any[];

function Library() {
  const proof = useTlProof("c1");
  return <ProofLibrary clientId="c1" proof={proof.data ?? []} />;
}
function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><Library /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  who.db = fakeState();
  who.db.tables = { tl_proof: pending.map((p) => ({ ...p, removed_at: null })) };
});

describe("a proof page waiting while spend is off", () => {
  it("says it is waiting, not being read", async () => {
    who.db.spend = false;
    show();
    await screen.findByText("Acme case study");
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("Being read")).toBeNull();
    expect(screen.getByText("Waiting to be read")).toBeInTheDocument();
  });

  it("says it is being read while spend is on", async () => {
    who.db.spend = true;
    show();
    await screen.findByText("Acme case study");
    expect(await screen.findByText("Being read")).toBeInTheDocument();
  });
});
