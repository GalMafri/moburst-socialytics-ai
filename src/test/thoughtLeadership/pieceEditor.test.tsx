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

const person = { id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", headline: "CEO at Acme", user_id: "u-dana", status: "ready" } as any;
const piece = {
  id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "waiting_approval", planned_for: "2026-12-08",
  topic: "Product-led growth", angle: "Retention is a pricing problem", hook: "We stopped A/B testing onboarding.", body: "Here is why.\n\nIt changed everything.",
  hashtags: ["growth"], image_path: "c1/tl/pc1-1.png", image_source: "generated", current_version_id: "v2", approved_version_id: null,
  proof_kind: "proof", proof_id: "pr1", proof_snapshot: { kind: "proof", id: "pr1", title: "Acme case study", url: "https://news.example.com/acme", facts: [{ claim: "Churn fell", quote: "Acme cut churn 18% in 2026" }] },
  sections: null, title: null, seo_title: null, seo_description: null,
} as any;
const proof = { id: "pr1", url: "https://news.example.com/acme", title: "Acme case study", outside_domain: true } as any;

function show(props: Partial<{ piece: any; person: any; proof: any; ownPost: any; viewer: { id: string | null; staff: boolean } }> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter>
      <PieceEditor piece={props.piece ?? piece} person={props.person ?? person} proof={props.proof === undefined ? proof : props.proof} ownPost={props.ownPost ?? null} viewer={props.viewer ?? { id: "u-staff", staff: true }} />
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
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.approve", piece_id: "pc1", version_id: "v2" } }));
  });

  it("saves against the version the editor opened on, even after the piece moved on", async () => {
    const view = show({ viewer: { id: "u-staff", staff: true } });
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    const qc = new QueryClient();
    view.rerender(
      <QueryClientProvider client={qc}><MemoryRouter>
        <PieceEditor piece={{ ...piece, current_version_id: "v3", body: "Someone else's newer words." }} person={person} proof={proof} ownPost={null} viewer={{ id: "u-staff", staff: true }} />
      </MemoryRouter></QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(who.db.invoked.find((c) => c.body.action === "piece.edit")?.body).toMatchObject({ piece_id: "pc1", version_id: "v2" }));
  });

  // QA 15 Dec 2026, TL1: an image upload or an image job gives the piece a new version with the same words. Save then
  // named the old version and the server refused every try. The words are unchanged, so the editor follows the piece.
  it("keeps saving after only the image changed under the open editor", async () => {
    const view = show({ viewer: { id: "u-staff", staff: true } });
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "My new body." } });
    const qc = new QueryClient();
    view.rerender(
      <QueryClientProvider client={qc}><MemoryRouter>
        <PieceEditor piece={{ ...piece, current_version_id: "v3", image_path: "c1/tl/pc1-2.png" }} person={person} proof={proof} ownPost={null} viewer={{ id: "u-staff", staff: true }} />
      </MemoryRouter></QueryClientProvider>,
    );
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("My new body.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(who.db.invoked.find((c) => c.body.action === "piece.edit")?.body).toMatchObject({ piece_id: "pc1", version_id: "v3", body: "My new body." }));
  });

  it("says so when someone else changed the words while the editor was open", () => {
    const view = show({ viewer: { id: "u-staff", staff: true } });
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.queryByText(/changed this piece while you were editing/i)).toBeNull();
    const qc = new QueryClient();
    view.rerender(
      <QueryClientProvider client={qc}><MemoryRouter>
        <PieceEditor piece={{ ...piece, current_version_id: "v3", body: "Someone else's newer words." }} person={person} proof={proof} ownPost={null} viewer={{ id: "u-staff", staff: true }} />
      </MemoryRouter></QueryClientProvider>,
    );
    expect(screen.getByText(/changed this piece while you were editing/i)).toHaveAttribute("role", "status");
  });

  it("tells its page when there are typed words that are not saved, and when there are not", () => {
    const seen: boolean[] = [];
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}><MemoryRouter>
        <PieceEditor piece={piece} person={person} proof={proof} ownPost={null} viewer={{ id: "u-staff", staff: true }} onUnsaved={(u: boolean) => seen.push(u)} />
      </MemoryRouter></QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    expect(seen.at(-1)).toBe(false);
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Typed but not saved." } });
    expect(seen.at(-1)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(seen.at(-1)).toBe(false);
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

  it("keeps its pop-ups inside the window, scrolling within themselves on a short screen", async () => {
    show({ piece: { ...piece, status: "draft" } });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    await openMore();
    fireEvent.click(await screen.findByRole("menuitem", { name: "New copy" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).toMatch(/max-h-\[calc\(100dvh-2rem\)\]/);
    expect(dialog.className).toMatch(/overflow-y-auto/);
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
    expect(within(screen.getByRole("group", { name: "Image" })).getByRole("button", { name: "New image" })).toBeInTheDocument();
    await openMore();
    expect(screen.getByRole("menuitem", { name: "New copy" })).toBeInTheDocument();
  });

  it("hides the paid buttons quietly while spend is off, and keeps the rest", async () => {
    who.db.spend = false;
    show({ piece: { ...piece, status: "draft" } });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole("button", { name: "Send to Dana" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New image" })).toBeNull();
    expect(screen.getByRole("button", { name: "Upload image" })).toBeInTheDocument();
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "New copy" })).toBeNull();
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

  // 2 Dec 2026: "some of the buttons don't work". A press the server would refuse, or that would
  // queue nothing new, is held with its reason; work asked for shows at once.
  describe("holds a press that could not do anything", () => {
    const idea = { ...piece, status: "idea", hook: null, body: null, updated_at: "2026-12-02T10:00:00Z" };

    it("holds Write the draft, with its reason, while the person's posts are still being read", async () => {
      show({ piece: idea, person: { ...person, status: "reading" } });
      const write = await screen.findByRole("button", { name: "Write the draft" });
      expect(write).toBeDisabled();
      expect(write).toHaveAccessibleDescription("Drafts are written once Dana's posts are read.");
      fireEvent.click(write);
      await new Promise((r) => setTimeout(r, 30));
      expect(who.db.invoked.some((c) => c.body.action === "piece.draft")).toBe(false);
    });

    it("shows Write the draft as under way at once, and takes no second press, until the piece changes", async () => {
      who.db.answer = () => ({ data: { queued: true }, error: null });
      const view = show({ piece: idea });
      fireEvent.click(await screen.findByRole("button", { name: "Write the draft" }));
      const held = await screen.findByRole("button", { name: "Writing the draft" });
      expect(held).toBeDisabled();
      fireEvent.click(held);
      expect(who.db.invoked.filter((c) => c.body.action === "piece.draft")).toHaveLength(1);
      // The worker takes the piece: the panel follows the row from here.
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      view.rerender(
        <QueryClientProvider client={qc}><MemoryRouter>
          <PieceEditor piece={{ ...idea, status: "draft", hook: "A hook", body: "A body", updated_at: "2026-12-02T10:02:00Z" }} person={person} proof={proof} viewer={{ id: "u-staff", staff: true }} />
        </MemoryRouter></QueryClientProvider>,
      );
      expect(screen.queryByRole("button", { name: "Writing the draft" })).toBeNull();
    });

    it("takes no second New copy while the first is waiting to be written", async () => {
      who.db.answer = () => ({ data: { queued: true }, error: null });
      show({ piece: { ...piece, status: "draft", updated_at: "2026-12-02T10:00:00Z" } });
      await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
      await new Promise((r) => setTimeout(r, 30));
      await openMore();
      fireEvent.click(await screen.findByRole("menuitem", { name: "New copy" }));
      fireEvent.click(await screen.findByRole("button", { name: "Write new copy" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const menu = await openMore();
      expect(within(menu).getByRole("menuitem", { name: "Writing new copy" })).toHaveAttribute("aria-disabled", "true");
      expect(who.db.invoked.filter((c) => c.body.action === "piece.new_copy")).toHaveLength(1);
    });

    it("holds Mark as posted until the link is a post on linkedin.com, which is all the server takes", async () => {
      show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
      fireEvent.click(screen.getByRole("button", { name: "Mark as posted" }));
      const field = await screen.findByLabelText("The post's link on LinkedIn");
      const save = within(screen.getByRole("dialog")).getByRole("button", { name: "Mark as posted" });
      fireEvent.change(field, { target: { value: "https://example.com/my-post" } });
      expect(save).toBeDisabled();
      fireEvent.change(field, { target: { value: "https://www.linkedin.com/feed/update/urn:li:activity:1" } });
      expect(save).toBeEnabled();
    });
  });

  it("has no Send to the person when they are not linked to an account", () => {
    show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
    expect(screen.queryByRole("button", { name: /Send to/ })).toBeNull();
  });

  it("holds Approve while the new image is being made", () => {
    show({ viewer: { id: "u-dana", staff: false }, piece: { ...piece, image_source: "pending" } });
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("says why Approve is held while the new image is being made", () => {
    show({ viewer: { id: "u-dana", staff: false }, piece: { ...piece, image_source: "pending" } });
    expect(screen.getByRole("button", { name: "Approve" })).toHaveAccessibleDescription("The image is still being made. Approve once it is ready.");
  });

  it("has no Discard on a posted piece", () => {
    show({ piece: { ...piece, status: "published", published_url: "https://www.linkedin.com/feed/update/1" } });
    expect(screen.queryByRole("button", { name: "More actions for this piece" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Discard" })).toBeNull();
  });

  it("leads with one action and keeps New copy and Discard in the More menu, Discard styled as destructive", async () => {
    show({ piece: { ...piece, status: "draft" } });
    expect(screen.getByRole("button", { name: "Send to Dana" })).toBeInTheDocument();
    for (const name of ["New copy", "Discard"]) expect(screen.queryByRole("button", { name })).toBeNull();
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "client.sweep")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    const menu = await openMore();
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["New copy", "Discard"]);
    expect(within(menu).getByRole("menuitem", { name: "Discard" }).className).toMatch(/text-destructive/);
  });

  it("leads with Mark as posted when nothing else does", async () => {
    show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeInTheDocument();
    cleanup();
    show({ viewer: { id: "u-dana", staff: false }, person: { ...person }, piece: { ...piece, status: "approved", approved_version_id: "v2" } });
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeInTheDocument();
  });

  it("shows the post as LinkedIn does: the person, the copy, then the image", () => {
    show();
    const preview = screen.getByRole("article", { name: "LinkedIn preview" });
    const img = within(preview).getByRole("img", { name: "Image for Dana Levi's post" });
    expect(img).toHaveAttribute("src", "https://media.example/c1/tl/pc1-1.png");
    const hook = within(preview).getByText("We stopped A/B testing onboarding.");
    expect(hook.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(preview).getByText("DL")).toBeInTheDocument();
  });

  it("shows the whole post body, never folded behind Show more", () => {
    show({ piece: { ...piece, body: "A line that goes on. ".repeat(30) } });
    const body = screen.getByTestId("post-body");
    expect(body.className).not.toMatch(/line-clamp|truncate/);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("shows the angle, why now and topic whole, never cut off", () => {
    const long = "The Q4 planning season starts and budgets are set for the year ahead, so boards ask what retention really costs";
    show({ piece: { ...piece, why_now: long } });
    for (const el of [screen.getByText("Retention is a pricing problem"), screen.getByText("Product-led growth"), screen.getByText(long)]) expect(el.className).not.toMatch(/truncate|line-clamp/);
    expect(screen.queryByRole("button", { name: /show all/ })).toBeNull();
  });

  it("sums up a long proof quote by its claim and keeps a short quote", () => {
    const long = "Your website can be perfectly optimized while AI cites everyone else. ".repeat(6);
    show({ piece: { ...piece, proof_snapshot: { ...piece.proof_snapshot, facts: [{ claim: "Most AI citations go to third-party sites", quote: long }] } } });
    expect(screen.getByTestId("summary-What it shows")).toHaveTextContent("Most AI citations go to third-party sites");
    expect(screen.queryByText(long.trim(), { exact: false })).toBeNull();
    cleanup();
    show({ piece });
    expect(screen.getByTestId("summary-What it shows")).toHaveTextContent('"Acme cut churn 18% in 2026"');
    expect(screen.getByRole("link", { name: /Acme case study/ }).className).not.toContain("break-all");
  });

  it("shows the person's own post an idea builds on: its date, its opening line and a link", () => {
    const text = "Your algorithm learns what you reward.\n\nTell it that every completed form is a success, and it will look for more of those.";
    show({
      piece: { ...piece, status: "idea", hook: null, body: null, image_path: null, image_source: null, proof_kind: "own_post", proof_id: null, proof_snapshot: null, own_post_id: "op1" },
      proof: null,
      ownPost: { text, url: "https://www.linkedin.com/posts/dana-1", published_at: "2026-11-17T14:01:18Z" },
    });
    expect(screen.getByText("Builds on")).toBeInTheDocument();
    expect(screen.getByText("Dana's post, Nov 17")).toBeInTheDocument();
    expect(screen.getByTestId("summary-Dana's post, Nov 17")).toHaveTextContent("Your algorithm learns what you reward.");
    expect(screen.queryByText(/Tell it that every completed form/)).toBeNull();
    expect(screen.getByRole("link", { name: /See the post/ })).toHaveAttribute("href", "https://www.linkedin.com/posts/dana-1");
  });

  it("names the source by its site when its title only repeats the proof line", () => {
    const claim = "Most AI citations go to third-party sites";
    show({ piece: { ...piece, proof_snapshot: { ...piece.proof_snapshot, title: claim, facts: [{ claim, quote: "x ".repeat(200) }] } } });
    expect(screen.getAllByText(claim)).toHaveLength(1);
    expect(screen.getByRole("link", { name: /news\.example\.com/ })).toBeTruthy();
  });

  it("heads a long idea with its topic and shows the angle whole under it, once", () => {
    const angle = "When CMOs actually run the third-party citation audit, the bigger problem is usually being described wrongly by old reviews, so correcting what AI already cites beats chasing new mentions.";
    show({ piece: { ...piece, status: "idea", hook: null, body: null, title: null, angle, topic: "AI search visibility", image_path: null, image_source: null } });
    expect(screen.getByText("AI search visibility", { selector: "p" }).className).toContain("t-h3");
    expect(screen.getByTestId("idea-angle")).toHaveTextContent(angle);
    expect(screen.getAllByText(angle)).toHaveLength(1);
  });

  it("never says the same thing twice: an angle equal to the headline is not repeated beside it", () => {
    const words = "Most onboarding tests measure the wrong week, and the churn they cause shows up three months later in renewals";
    show({ piece: { ...piece, status: "idea", hook: null, body: null, title: words, angle: words, image_path: null, image_source: null } });
    expect(screen.getAllByText(words)).toHaveLength(1);
    expect(screen.queryByText("Angle")).toBeNull();
  });

  it("shows the person's whole headline under their name, never cut to one line", () => {
    const headline = "Founder and CEO at Moburst | The Growth Agency of Google, Uber, Samsung... | Adweek's fastest growing agencies 2022-2024";
    show({ person: { ...person, headline } });
    const line = within(screen.getByRole("article", { name: "LinkedIn preview" })).getByText(headline);
    expect(line.className).not.toMatch(/truncate|line-clamp-1/);
  });

  it("puts the state and the actions in one row across the panel, above the preview and the details", () => {
    show({ person: { ...person, user_id: null }, piece: { ...piece, status: "draft" } });
    const row = screen.getByRole("group", { name: "Piece actions" });
    for (const name of ["Mark as posted", "Edit", "More actions for this piece"]) expect(within(row).getByRole("button", { name })).toBeInTheDocument();
    const preview = screen.getByRole("article", { name: "LinkedIn preview" });
    expect(row.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.contains(preview)).toBe(false);
  });

  it("shows an idea's details across the panel, with no empty preview and no note about missing copy", () => {
    show({ piece: { ...piece, status: "idea", hook: null, body: null, image_path: null, image_source: null } });
    expect(screen.queryByRole("article", { name: "LinkedIn preview" })).toBeNull();
    expect(screen.getByText("Retention is a pricing problem")).toBeInTheDocument();
    expect(pageText()).not.toMatch(/No copy yet/);
  });

  it("makes designing the piece a visible part of the panel: New image and Upload image beside the image of a draft", async () => {
    show({ piece: { ...piece, status: "draft" } });
    const design = await screen.findByRole("group", { name: "Image" });
    const make = await within(design).findByRole("button", { name: "New image" });
    expect(within(design).getByRole("button", { name: "Upload image" })).toBeInTheDocument();
    fireEvent.click(make);
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.new_image", piece_id: "pc1" } }));
  });

  it("offers a draft without a design Make the design, the only way one is made (owner, 3 Dec 2026)", async () => {
    show({ piece: { ...piece, status: "draft", image_path: null, image_source: null } });
    const design = await screen.findByRole("group", { name: "Image" });
    const make = await within(design).findByRole("button", { name: "Make the design" });
    expect(within(design).queryByRole("button", { name: "New image" })).toBeNull();
    fireEvent.click(make);
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.new_image", piece_id: "pc1" } }));
  });

  // 6 Dec 2026, owner: "ask if they want an ai photo in xyz style". A person whose learning found a photo style is asked.
  it("asks a person with a photo style: an AI photo in their style, a designed card, or their own photo", async () => {
    const photo = { ...person, look: { synthesis: null, reference_paths: [], photo_style: { summary: "Warm natural-light shots of building sites" } } };
    show({ piece: { ...piece, status: "draft", image_path: null, image_source: null }, person: photo });
    const design = await screen.findByRole("group", { name: "Image" });
    const make = await within(design).findByRole("button", { name: "Make the design" });
    expect(within(design).queryByRole("button", { name: "Upload image" })).toBeNull();
    fireEvent.keyDown(make, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Warm natural-light shots of building sites")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Designed card/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Use my own photo/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /AI photo in Dana's style/ }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.new_image", piece_id: "pc1", style: "photo" } }));
  });

  it("makes a designed card from the same menu", async () => {
    const photo = { ...person, look: { photo_style: { summary: "Candid event shots" } } };
    show({ piece: { ...piece, status: "draft" }, person: photo });
    const design = await screen.findByRole("group", { name: "Image" });
    fireEvent.keyDown(await within(design).findByRole("button", { name: "New image" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Designed card/ }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.new_image", piece_id: "pc1", style: "card" } }));
  });

  it("lets an idea take an uploaded image, and never offers it a generated one (the draft comes first)", async () => {
    show({ piece: { ...piece, status: "idea", hook: null, body: null, image_path: null, image_source: null } });
    await screen.findByRole("button", { name: "Write the draft" });
    const design = screen.getByRole("group", { name: "Image" });
    expect(within(design).queryByRole("button", { name: "New image" })).toBeNull();
    fireEvent.click(within(design).getByRole("button", { name: "Upload image" }));
    const file = new File([new Uint8Array([137, 80, 78, 71])], "cover.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Image to upload"), { target: { files: [file] } });
    await waitFor(() => expect(who.db.invoked.some((c) => c.body.action === "piece.upload_image" && c.body.piece_id === "pc1")).toBe(true));
  });

  it("keeps Save and Cancel in view while editing, and grows the body field with its text", () => {
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(480);
    try {
      show({ piece: { ...piece, status: "draft", body: "Line\n".repeat(40) } });
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      // Save and Cancel take the toolbar's place at the top, pinned there, so no text scrolls under them.
      const footer = screen.getByRole("button", { name: "Save" }).parentElement!;
      expect(footer).toBe(screen.getByRole("group", { name: "Piece actions" }));
      expect(footer.className).toMatch(/sticky/);
      expect(footer.className).toMatch(/top-0/);
      expect(footer.className).not.toMatch(/-mb-/);
      // 6 Dec 2026: with the panel's own top padding, the bar stuck 24px down and a line of text showed above it.
      // The bar carries that space itself, so it sits flush at the top of the scroll area.
      expect(footer.className).not.toMatch(/-mt-/);
      expect(footer.className).toMatch(/\bpt-section\b/);
      expect(within(footer).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
      const body = screen.getByLabelText("Body") as HTMLTextAreaElement;
      expect(body.style.height).toBe("480px");
      expect(body.className).toMatch(/overflow-hidden/);
    } finally {
      tall.mockRestore();
    }
  });

  it("reads plainly: no dashes and nothing about the tool's own state", () => {
    show();
    expect(pageText()).not.toMatch(/[—–]/);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});
