/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const who = vi.hoisted(() => ({ db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));

import { PieceEditor } from "@/components/thought-leadership/PieceEditor";

const person = { id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", headline: "CEO at Acme", user_id: "u-dana" } as any;
const piece = {
  id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: "2026-12-08",
  topic: "Product-led growth", angle: "Retention is a pricing problem", hook: "We stopped A/B testing onboarding.", body: "Here is why.\n\nIt changed everything.",
  hashtags: ["growth"], image_path: "c1/tl/pc1-1.png", image_source: "generated", current_version_id: "v2", approved_version_id: null,
  proof_kind: "proof", proof_id: "pr1", proof_snapshot: { kind: "proof", id: "pr1", title: "Acme case study", url: "https://news.example.com/acme", facts: [{ claim: "Churn fell", quote: "Acme cut churn 18% in 2026" }] },
  sections: null, title: null, seo_title: null, seo_description: null,
} as any;
const proof = { id: "pr1", url: "https://news.example.com/acme", title: "Acme case study", outside_domain: true } as any;

function show(props: Partial<{ piece: any; person: any; proof: any; viewer: { id: string | null; staff: boolean } }> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter>
      <PieceEditor piece={props.piece ?? piece} person={props.person ?? person} proof={props.proof === undefined ? proof : props.proof} viewer={props.viewer ?? { id: "u-staff", staff: true }} />
    </MemoryRouter></QueryClientProvider>,
  );
}

beforeEach(() => { who.db = fakeState(); who.toasts = []; });

/** Opens the piece's More menu and returns it. */
async function openMore() {
  fireEvent.keyDown(await screen.findByRole("button", { name: "More actions for this piece" }), { key: "Enter" });
  return screen.findByRole("menu");
}

describe("the piece editor", () => {
  it("offers Approve only to the linked person", () => {
    show({ viewer: { id: "u-dana", staff: false } });
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send to/ })).toBeNull();
  });

  it("offers everyone else Send to the person's first name, and never Approve", () => {
    show({ piece: { ...piece, status: "draft" }, viewer: { id: "u-staff", staff: true } });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send to Dana" })).toBeInTheDocument();
  });

  it("approves the piece through the function", async () => {
    show({ viewer: { id: "u-dana", staff: false } });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.approve", piece_id: "pc1" } }));
  });

  it("labels proof from outside the company's own site", () => {
    show();
    expect(screen.getByText("outside source")).toBeInTheDocument();
    expect(screen.getByText(/Acme cut churn 18% in 2026/)).toBeInTheDocument();
  });

  it("has no outside source label for the company's own proof", () => {
    show({ proof: { ...proof, outside_domain: false } });
    expect(screen.queryByText("outside source")).toBeNull();
  });

  it("lets staff mark an unlinked person's piece as posted, and not a linked person's unapproved one", () => {
    show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeInTheDocument();
    show({ piece: { ...piece, status: "waiting_approval" } });
    expect(screen.getAllByRole("button", { name: "Mark as posted" })).toHaveLength(1);
  });

  it("lets the linked person mark their own approved piece as posted", () => {
    show({ viewer: { id: "u-dana", staff: false }, piece: { ...piece, status: "approved", approved_version_id: "v2" } });
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeInTheDocument();
  });

  it("shows the server's plain words when an action is refused for a limit", async () => {
    who.db.answer = () => ({
      data: null,
      error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: { status: 429, clone: () => ({ json: async () => ({ error: "New copy can be asked for 5 times a day for each piece. Try again tomorrow." }) }) } },
    });
    show({ piece: { ...piece, status: "draft" } });
    await openMore();
    fireEvent.click(await screen.findByRole("menuitem", { name: "New copy" }));
    fireEvent.click(await screen.findByRole("button", { name: "Write new copy" }));
    await waitFor(() => expect(who.toasts.map((t) => t.title)).toContain("New copy can be asked for 5 times a day for each piece. Try again tomorrow."));
    expect(who.toasts.every((t) => t.variant !== "destructive")).toBe(true);
    expect(who.db.invoked.filter((c) => c.body.action === "piece.new_copy")).toHaveLength(1);
  });

  it("offers Discard on ideas and drafts, and discards after a confirm", async () => {
    show({ piece: { ...piece, status: "idea", hook: null, body: null } });
    await openMore();
    expect(screen.getByRole("menuitem", { name: "Discard" })).toBeInTheDocument();
    cleanup();
    show({ piece: { ...piece, status: "draft" } });
    await openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Discard" }));
    expect(who.db.invoked.some((c) => c.body.action === "piece.discard")).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "Discard the piece" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.discard", piece_id: "pc1" } }));
  });

  it("offers New copy and New image while spend is on", async () => {
    show({ piece: { ...piece, status: "draft" } });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    await openMore();
    expect(screen.getByRole("menuitem", { name: "New copy" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "New image" })).toBeInTheDocument();
  });

  it("hides the paid buttons quietly while spend is off, and keeps the rest", async () => {
    who.db.spend = false;
    show({ piece: { ...piece, status: "draft" } });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole("button", { name: "Send to Dana" })).toBeInTheDocument();
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "New copy" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "New image" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Upload image" })).toBeInTheDocument();
    expect(pageText()).not.toMatch(TOOL_STATE);
    cleanup();
    show({ piece: { ...piece, status: "idea", hook: null, body: null } });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: "Write the draft" })).toBeNull();
    await openMore();
    expect(screen.getByRole("menuitem", { name: "Discard" })).toBeInTheDocument();
  });

  it("offers Write the draft on an idea while spend is on", async () => {
    show({ piece: { ...piece, status: "idea", hook: null, body: null } });
    expect(await screen.findByRole("button", { name: "Write the draft" })).toBeInTheDocument();
  });

  it("has no Send to the person when they are not linked to an account", () => {
    show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
    expect(screen.queryByRole("button", { name: /Send to/ })).toBeNull();
  });

  it("holds Approve while the new image is being made", () => {
    show({ viewer: { id: "u-dana", staff: false }, piece: { ...piece, image_source: "pending" } });
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("has no Discard on a posted piece", () => {
    show({ piece: { ...piece, status: "published", published_url: "https://www.linkedin.com/feed/update/1" } });
    expect(screen.queryByRole("button", { name: "More actions for this piece" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Discard" })).toBeNull();
  });

  it("leads with one action and keeps the rest in the More menu, Discard styled as destructive", async () => {
    show({ piece: { ...piece, status: "draft" } });
    expect(screen.getByRole("button", { name: "Send to Dana" })).toBeInTheDocument();
    for (const name of ["New copy", "New image", "Upload image", "Discard"]) expect(screen.queryByRole("button", { name })).toBeNull();
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    const menu = await openMore();
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["New copy", "New image", "Upload image", "Discard"]);
    expect(within(menu).getByRole("menuitem", { name: "Discard" }).className).toMatch(/text-destructive/);
  });

  it("leads with Mark as posted when nothing else does", async () => {
    show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeInTheDocument();
    cleanup();
    show({ viewer: { id: "u-dana", staff: false }, person: { ...person }, piece: { ...piece, status: "approved", approved_version_id: "v2" } });
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeInTheDocument();
  });

  it("shows the image above the copy, with the person's avatar", () => {
    show();
    const preview = screen.getByRole("article", { name: "LinkedIn preview" });
    const img = within(preview).getByRole("img", { name: "Image for Dana Levi's post" });
    expect(img).toHaveAttribute("src", "https://media.example/c1/tl/pc1-1.png");
    const hook = within(preview).getByText("We stopped A/B testing onboarding.");
    expect(img.compareDocumentPosition(hook) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(preview).getByText("DL")).toBeInTheDocument();
  });

  it("folds a long body behind Show more", () => {
    show({ piece: { ...piece, body: "A line that goes on. ".repeat(30) } });
    const body = screen.getByText(/A line that goes on\./);
    expect(body.className).toMatch(/line-clamp-6/);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(body.className).not.toMatch(/line-clamp/);
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  });

  it("shows the angle and why now on one line each, with the full text kept", () => {
    show({ piece: { ...piece, why_now: "The Q4 planning season starts and budgets are set for the year ahead" } });
    expect(screen.getByText("Retention is a pricing problem").className).toMatch(/truncate/);
    expect(screen.getByText(/The Q4 planning season starts/).className).toMatch(/truncate/);
  });

  it("reads plainly: no dashes and nothing about the tool's own state", () => {
    show();
    expect(pageText()).not.toMatch(/[—–]/);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});
