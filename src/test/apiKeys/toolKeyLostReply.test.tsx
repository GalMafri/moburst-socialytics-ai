/* eslint-disable @typescript-eslint/no-explicit-any -- Partial fetch and auth doubles. */
// A tool key whose reply did not come back (QA 2 Dec 2026, A1-02). The server
// may have made the key, and every send makes a new one, so the create is
// never sent again after no reply; after no reply or a gateway's reply (502)
// the list is read again and the screen says the key is not confirmed yet,
// as for a personal key. Harness modelled on apiKeys.test.tsx.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TokensCard } from "@/components/api/TokensCard";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isLoading: false, isAuthenticated: true, isAdmin: true, isMoburstStaff: true, isClient: false, user: { name: "Ada", email: "ada@moburst.com" }, isGosSession: false }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: "jwt" } } }) },
    from: () => ({ select: () => ({ is: () => ({ order: async () => ({ data: [{ company_slug: "calm" }], error: null }) }) }) }),
  },
}));
vi.mock("@/lib/quietSend", async (original) => {
  const actual = await original<typeof import("@/lib/quietSend")>();
  return { ...actual, sendQuietly: vi.fn((send: any, opts: any = {}) => actual.sendQuietly(send, { ...opts, wait: async () => {} })) };
});

const calls: Array<{ method: string; url: string }> = [];
let made = 0;
function respond(lost: "network" | { status: number; body: unknown }) {
  globalThis.fetch = vi.fn(async (input: any, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    if (method === "POST" && url.endsWith("/admin/keys")) {
      made++; // the server makes the key; only its reply is lost
      if (lost === "network") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(lost.body), { status: lost.status, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ data: [], next_cursor: null }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
}

let qc: QueryClient;
beforeEach(() => { calls.length = 0; made = 0; qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); });
afterEach(() => { cleanup(); qc.clear(); });

const UNCONFIRMED = "The new key is not confirmed yet. Check your keys below before making another.";
const adminReads = () => calls.filter((c) => c.method === "GET" && c.url.endsWith("/admin/keys")).length;

/** Fills in a tool key and sends it; returns how often the admin list had been read just before the send. */
async function makeToolKey(): Promise<number> {
  render(<QueryClientProvider client={qc}><MemoryRouter><TokensCard /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Create token" }));
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Portal costs" } });
  fireEvent.click(screen.getByLabelText("Tool key (not tied to a person)"));
  await waitFor(() => expect(adminReads()).toBeGreaterThan(0));
  const before = adminReads();
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  return before;
}

describe("tool key whose reply was lost", () => {
  it("is never sent again after no reply (each send makes a live key)", async () => {
    respond("network");
    await makeToolKey();
    // The send has ended once the page says where the key stands.
    expect(await screen.findByText(UNCONFIRMED)).toBeInTheDocument();
    // Sent once: a resend could leave live tool keys nobody ever saw.
    expect(made).toBe(1);
  });

  it("after a gateway reply, reads the list again instead of saying no key was made", async () => {
    respond({ status: 502, body: { message: "Bad gateway" } });
    const before = await makeToolKey();
    expect(await screen.findByText(UNCONFIRMED)).toBeInTheDocument();
    // Never "No key yet": the list is read again, as the key may exist.
    expect(screen.queryByText("No key yet. The name you typed is kept.")).toBeNull();
    await waitFor(() => expect(adminReads()).toBeGreaterThan(before));
  });
});
