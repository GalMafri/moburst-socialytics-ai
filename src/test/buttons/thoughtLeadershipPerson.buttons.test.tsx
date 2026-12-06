/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on a thought leadership person page, pressed with a backend
// that never answers (a paid or slow action in flight): each press must show a
// person something within 300ms (QA 6 Dec 2026, button audit).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, type FakeState } from "../thoughtLeadership/fakeDb";
import { pressEvery, silent, unannounced, unsaid } from "./pressEvery";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, db: null as unknown as FakeState, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta }: any) => <main><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("../thoughtLeadership/fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});

import ThoughtLeadershipPerson from "@/pages/ThoughtLeadershipPerson";

/** Reads the page makes for itself (the sweep, the LinkedIn status, the accounts list): not what a press sent. */
const READS = new Set(["client.sweep", "linkedin.status", "person.linkable_users"]);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const staff = { isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: true, user: { name: "Neria" } };

function Where() { who.href = useLocation().pathname; return null; }
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={["/clients/c1/thought-leadership/p1"]}>
      <Where />
      <Routes>
        <Route path="/clients/:id/thought-leadership/:personId" element={<ThoughtLeadershipPerson />} />
        <Route path="/clients/:id/thought-leadership" element={<p>People list</p>} />
      </Routes>
    </MemoryRouter></QueryClientProvider>,
  );
}

beforeEach(() => {
  who.db = fakeState();
  who.db.hang = true;
  who.toasts = [];
  who.auth = staff;
  who.db.tables = {
    clients: [{ id: "c1", name: "Acme", thought_leadership_enabled: true, archived_at: null }],
    tl_people: [{
      id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", headline: "CEO at Acme", user_id: "u-dana", status: "ready", archived_at: null, auto_draft: true,
      cadence: { posts_per_week: 2, articles_per_month: 1 }, topics: [{ name: "Product-led growth", state: "learned" }, { name: "Pricing", state: "pinned" }],
      voice: { platforms: { linkedin: { summary: "Direct and warm.", opening: "Opens with a number.", length: "Short posts.", structure: "One idea." } }, corrections: ["No emojis."] },
      performance: { statements: [{ text: "Text-only posts do well", posts: 20 }] },
      look: { synthesis: { imagery_style: "Clean product shots" }, reference_paths: [] },
    }],
    tl_pieces: [
      { id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: inDays(2), hook: "Why we stopped A/B testing onboarding", body: "Body", hashtags: [], current_version_id: "v1", approved_version_id: null, image_source: "none" },
      { id: "pc3", person_id: "p1", client_id: "c1", kind: "article", status: "idea", planned_for: inDays(8), title: "The case against vanity retention metrics", angle: "Vanity", hashtags: [], image_source: null },
      { id: "pc4", person_id: "p1", client_id: "c1", kind: "post", status: "published", planned_for: "2026-11-20", hook: "An older post", published_url: "https://www.linkedin.com/feed/update/1", published_at: "2026-11-20T10:00:00Z", hashtags: [] },
    ],
    tl_proof: [],
    tl_person_posts: Array.from({ length: 8 }, (_, i) => ({ id: `op${i}`, person_id: "p1", client_id: "c1", text: `Post ${i}` })),
  };
});

describe("the thought leadership person page: every button shows it worked", () => {
  it.each(["hang", "fail"] as const)("shows a person something within 300ms of each press, and says so when it is refused (backend: %s)", async (mode) => {
    who.db.hang = mode === "hang";
    if (mode === "fail") who.db.answer = () => ({ data: null, error: { message: "refused", context: { status: 403 } } });
    const report = await pressEvery(mount, { requests: () => who.db.invoked.filter((c) => !READS.has(String(c.body.action))).length, href: () => who.href, toasts: () => who.toasts.length }, { depth: 2, mode });
    if (process.env.HARNESS_DEBUG) console.log(report.map((p) => `${p.path.join(" > ")}  changed=${p.changed} req=${p.requested} started=${p.started} said=${p.said}`).join("\n"));
    expect(report.length).toBeGreaterThan(5);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
    expect((mode === "hang" ? unannounced(report) : unsaid(report)).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
