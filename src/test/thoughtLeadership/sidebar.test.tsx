/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/utils/gosAuth", () => ({ portalUrl: () => "https://portal.example" }));
vi.mock("@/components/preview/PreviewAsClient", () => ({ PreviewAsClient: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import { AppSidebar } from "@/components/layout/AppSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import { activeNavigationSection } from "@/lib/navigationSection";

const staff = { isLoading: false, isAuthenticated: true, isAdmin: false, isMoburstStaff: true, isClient: false, user: { name: "Neria", email: "n@moburst.com" }, isGosSession: false };
const client = { ...staff, isMoburstStaff: false, isClient: true, user: { name: "Dana", email: "dana@acme.com" } };

function sidebar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><SidebarProvider><AppSidebar /></SidebarProvider></MemoryRouter></QueryClientProvider>);
}
const labels = () => screen.getAllByRole("link").map((a) => a.textContent?.trim()).filter(Boolean) as string[];

beforeEach(() => {
  who.db = fakeState();
  who.db.tables.clients = [{ id: "c1", name: "Acme", thought_leadership_enabled: false, archived_at: null }];
});

describe("the Thought leadership entry in the sidebar", () => {
  it("is there for staff, right after Calendar, whatever the switches say", async () => {
    who.auth = staff;
    sidebar();
    const link = await screen.findByRole("link", { name: /Thought leadership/ });
    expect(link).toHaveAttribute("href", "/thought-leadership");
    const all = labels();
    expect(all.findIndex((l) => l.startsWith("Thought leadership"))).toBe(all.indexOf("Calendar") + 1);
  });

  // Lital, 23 Dec 2026: "make it easier to reach": performance is one click away, right under its section.
  it("has Performance right under it, for the same people", async () => {
    who.auth = staff;
    sidebar();
    expect(await screen.findByRole("link", { name: "Performance, thought leadership" })).toHaveAttribute("href", "/thought-leadership/performance");
    const all = labels();
    expect(all.indexOf("Performance")).toBe(all.findIndex((l) => l.startsWith("Thought leadership")) + 1);
  });

  it("is there for a client user when one of their clients has it on", async () => {
    who.auth = client;
    who.db.userId = "u-dana";
    who.db.tables.clients[0].thought_leadership_enabled = true;
    sidebar();
    expect(await screen.findByRole("link", { name: /Thought leadership/ })).toHaveAttribute("href", "/thought-leadership");
  });

  it("is not there for a client user when it is off", async () => {
    who.auth = client;
    who.db.userId = "u-dana";
    sidebar();
    await screen.findByRole("link", { name: "Calendar" });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("link", { name: /thought leadership/i })).toBeNull();
  });

  it("shows how many pieces wait for the signed-in person's approval", async () => {
    who.auth = client;
    who.db.userId = "u-dana";
    who.db.tables.clients[0].thought_leadership_enabled = true;
    who.db.tables.tl_people = [
      { id: "p1", client_id: "c1", user_id: "u-dana", archived_at: null },
      { id: "p2", client_id: "c1", user_id: "u-omer", archived_at: null },
    ];
    who.db.tables.tl_pieces = [
      { id: "a", person_id: "p1", status: "waiting_approval" },
      { id: "b", person_id: "p1", status: "waiting_approval" },
      { id: "c", person_id: "p1", status: "draft" },
      { id: "d", person_id: "p2", status: "waiting_approval" },
    ];
    sidebar();
    const link = await screen.findByRole("link", { name: /Thought leadership/ });
    expect(await within(link).findByLabelText("2 waiting for your approval")).toHaveTextContent("2");
  });

  it("marks the section active on its pages", () => {
    expect(activeNavigationSection("/thought-leadership")).toBe("/thought-leadership");
    expect(activeNavigationSection("/clients/c1/thought-leadership")).toBe("/thought-leadership");
    expect(activeNavigationSection("/clients/c1/thought-leadership/p1")).toBe("/thought-leadership");
    expect(activeNavigationSection("/thought-leadership/performance")).toBe("/thought-leadership/performance");
  });
});
