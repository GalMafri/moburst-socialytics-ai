/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// F8 repro: on the Competitors page, "Reopen for edits" on a confirmed set. When the database refuses the
// write, the page must say so in a "Not ... yet" line (CLAUDE.md, Buttons). reopenSet has no onError.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { backend, type Backend } from "@/test/buttons/fakeBackend";
import { mountPage, staffAuth, type Who } from "@/test/buttons/harness";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("sonner", () => ({ toast: Object.assign((t: any) => who.toasts.push(t), { success: (t: any) => who.toasts.push(t), error: (t: any) => who.toasts.push(t), warning: (t: any) => who.toasts.push(t), info: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta, back }: any) => <main><div>{back}</div><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("@/test/buttons/fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});
vi.mock("@/lib/telemetry", () => ({ track: vi.fn() }));

import CompetitorReview from "@/pages/CompetitorReview";

beforeEach(() => {
  cleanup();
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.hang = false; who.b.fail = false;
  const comp = (id: string, extra: any = {}) => ({ id, set_id: "s1", client_id: "c1", name: `Company ${id}`, website_url: `https://${id}.example`, rationale: "Same buyers", similarity_score: 0.9, source: "ai", is_selected: false, selected_rank: null, profile_detection: { status: "found", discovery_version: 2, checked_at: new Date().toISOString() }, ...extra });
  who.b.tables.clients = [{ id: "c1", name: "Client" }];
  who.b.tables.competitor_sets = [{ id: "s1", client_id: "c1", status: "confirmed", created_at: "2026-12-01" }];
  who.b.tables.competitors = [comp("a", { is_selected: true, selected_rank: 1 }), comp("b", { is_selected: true, selected_rank: 2 }), comp("c", { is_selected: true, selected_rank: 3 }), comp("d")];
  who.b.tables.competitor_handles = ["a", "b", "c", "d"].map((id) => ({ id: `h-${id}`, competitor_id: id, platform: "instagram", handle: id, profile_url: null, is_active: true, source: "auto" }));
});

describe("F8 Reopen for edits refused", () => {
  it("says it is not reopened yet when the database refuses", async () => {
    mountPage(who as Who, <CompetitorReview />, "/clients/:id/competitive", "/clients/c1/competitive")();
    const button = await screen.findByRole("button", { name: /Reopen for edits/i });
    who.b.fail = true;
    const before = who.b.calls.length;
    fireEvent.click(button);
    await new Promise((r) => setTimeout(r, 600));
    // The press must have reached the backend (otherwise the test proves nothing).
    expect(who.b.calls.slice(before).some((c) => /competitor_sets/.test(c.name)), "Reopen did not send the write").toBe(true);
    const said = /\bnot\b[^.]{0,40}\byet\b/i.test(document.body.textContent ?? "") || who.toasts.length > 0 || !!document.querySelector("[role='alert']");
    expect(said, "no 'Not ... yet' line, alert or toast after the refused Reopen").toBe(true);
  });
});
