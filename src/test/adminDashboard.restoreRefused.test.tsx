/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// Restoring an archived client can be refused by the database: its brand is an
// active client again (20261202100000_clients_one_per_brand.sql), or another
// client now uses one of its Sprout accounts (20261206090000_sprout_profile_one_client.sql,
// QA 2 Dec 2026, F1-10). Nothing fails silently: the client's card says it is not
// restored, with the database's plain reason. A restore that does not get through
// still says it is not restored yet, and one that goes through says nothing.
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AdminDashboard } from "@/components/dashboard/AdminDashboard";

const f = vi.hoisted(() => ({ answer: { data: null, error: null } as any, updates: [] as any[] }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/dashboard/ClientOverview", () => ({ ClientOverview: () => null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ canManageClients: true, canRunAnalysis: true, canDelete: true }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
  removeChannel: vi.fn(),
  from: () => ({
    select: () => ({ order: async () => ({ data: [{ id: "z", name: "Old Co", reports: [], archived_at: "2026-01-01", primary_platforms: [] }], error: null }) }),
    update: (patch: any) => ({ eq: async () => { f.updates.push(patch); return f.answer; } }),
  }),
  functions: { invoke: async () => ({ data: null, error: null }) },
  rpc: async () => ({ data: null, error: null }),
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }) }) },
} }));
beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { cleanup(); f.answer = { data: null, error: null }; f.updates = []; });

async function restore() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/"]}><AdminDashboard /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Show archived" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "More actions" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: /Restore/ }));
  await waitFor(() => expect(f.updates).toEqual([{ archived_at: null }]));
}

it("says why a restore was refused when another client now uses one of its Sprout accounts", async () => {
  f.answer = { data: null, error: { code: "23505", message: 'The Sprout account "Old Co IG" is already used by New Co.' } };
  await restore();
  expect(await screen.findByText('Not restored. The Sprout account "Old Co IG" is already used by New Co.')).toHaveAttribute("role", "status");
  expect(screen.queryByText("Not restored yet.")).toBeNull();
});

it("says why a restore was refused when its brand is an active client again", async () => {
  f.answer = { data: null, error: { code: "23505", message: "Old Co is already a client." } };
  await restore();
  expect(await screen.findByText("Not restored. Old Co is already a client.")).toBeInTheDocument();
});

it("still says a restore that did not get through is not restored yet", async () => {
  f.answer = { data: null, error: { code: "42501", message: "permission denied for table clients" } };
  await restore();
  expect(await screen.findByText("Not restored yet.")).toBeInTheDocument();
  expect(screen.queryByText(/permission denied/)).toBeNull();
});

it("says nothing on the card when the restore goes through", async () => {
  await restore();
  await waitFor(() => expect(screen.queryByText("Restoring the client…")).toBeNull());
  expect(screen.queryByText(/Not restored/)).toBeNull();
});
