/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, type FakeState } from "./fakeDb";

const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import { ThoughtLeadershipGate } from "@/components/thought-leadership/ThoughtLeadershipGate";

const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: false, user: { name: "N" } };
const client = { ...staff, isMoburstStaff: false, isClient: true };

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
function at(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<p>Dashboard</p>} />
        <Route path="/thought-leadership" element={<ThoughtLeadershipGate><p>Section</p></ThoughtLeadershipGate>} />
        <Route path="/clients/:id/thought-leadership" element={<ThoughtLeadershipGate><p>Section</p></ThoughtLeadershipGate>} />
      </Routes>
      <Where />
    </MemoryRouter></QueryClientProvider>,
  );
}

beforeEach(() => {
  who.db = fakeState();
  who.db.tables.clients = [
    { id: "c-on", name: "On Co", thought_leadership_enabled: true, archived_at: null },
    { id: "c-off", name: "Off Co", thought_leadership_enabled: false, archived_at: null },
  ];
});

describe("ThoughtLeadershipGate", () => {
  it("sends a client user on a client that has it off to their dashboard, with no message", async () => {
    who.auth = client;
    at("/clients/c-off/thought-leadership");
    expect(await screen.findByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
    expect(pageText().replace("Dashboard", "").replace("/", "").trim()).toBe("");
  });

  it("lets a client user in when the client has it on", async () => {
    who.auth = client;
    at("/clients/c-on/thought-leadership");
    expect(await screen.findByText("Section")).toBeInTheDocument();
  });

  it("always lets staff in", async () => {
    who.auth = staff;
    at("/clients/c-off/thought-leadership");
    expect(await screen.findByText("Section")).toBeInTheDocument();
  });

  it("sends a client user with no client that has it on away from the section's first page", async () => {
    who.auth = client;
    who.db.tables.clients = who.db.tables.clients.filter((c) => c.id === "c-off");
    at("/thought-leadership");
    expect(await screen.findByText("Dashboard")).toBeInTheDocument();
  });
});
