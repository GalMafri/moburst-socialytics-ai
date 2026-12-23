/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// Every button on the thought leadership Performance page, for everyone and for one person: each press shows a person
// something within 300ms (the button audit of 6 Dec 2026).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, type Backend } from "./fakeBackend";
import { describePress, mountPage, probeOf, staffAuth, type Who } from "./harness";
import { pressEvery, silent } from "./pressEvery";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ auth: {} as any, b: null as unknown as Backend, toasts: [] as any[], href: "" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => who.auth }));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children, title, description, actions, meta, back }: any) => <main><div>{back}</div><h1>{title}</h1><div>{description}</div><div>{meta}</div><div>{actions}</div>{children}</main> }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeBackend");
  return { supabase: makeSupabase(new Proxy({} as Backend, { get: (_t, k) => (who.b as any)[k] })) };
});

import ThoughtLeadershipPerformance from "@/pages/ThoughtLeadershipPerformance";

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
beforeEach(() => {
  who.b = backend(); who.toasts = []; who.auth = staffAuth;
  who.b.tables.clients = [{ id: "c1", name: "Acme", hub_company_name: "Acme", thought_leadership_enabled: true, archived_at: null, demo_job_id: null }];
  who.b.tables.tl_people = [{ id: "p1", client_id: "c1", full_name: "Dana Levi", linkedin_slug: "dana", role: "CEO", status: "ready", archived_at: null, photo_path: null,
    performance: { enough: true, statements: [{ text: "Posts about Hiring get about twice the usual engagement.", posts: 6 }], built_at: daysAgo(1) } }];
  who.b.tables.tl_person_posts = Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, person_id: "p1", client_id: "c1", key: `o${i}`, published_at: daysAgo(10 + i * 5), reactions: 10 + ((i * 7) % 12), comments: 1, reposts: 0, format: "text", topic: "Hiring", text: `Post ${i}`, url: null, piece_id: null }));
  who.b.tables.tl_pieces = [];
});

describe("ThoughtLeadershipPerformance: every button shows it worked", () => {
  it.each([["everyone", ""], ["one person", "?person=p1"]])("shows something within 300ms of each press (%s)", async (_name, query) => {
    const mount = mountPage(who as Who, <ThoughtLeadershipPerformance />, "/thought-leadership/performance", `/thought-leadership/performance${query}`);
    const report = await pressEvery(mount, probeOf(who as Who), { depth: 1, mode: "hang" });
    if (process.env.HARNESS_DEBUG) console.log(describePress(report));
    expect(report.length).toBeGreaterThan(1);
    expect(silent(report).map((p) => p.path.join(" > "))).toEqual([]);
  }, 900_000);
});
