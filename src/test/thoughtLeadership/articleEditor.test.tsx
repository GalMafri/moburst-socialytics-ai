/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeState, pageText, TOOL_STATE, type FakeState } from "./fakeDb";

const who = vi.hoisted(() => ({ db: null as unknown as FakeState, toasts: [] as any[] }));
vi.mock("@/integrations/supabase/client", async () => {
  const { makeSupabase } = await import("./fakeDb");
  return { supabase: makeSupabase(new Proxy({} as FakeState, { get: (_t, k) => (who.db as any)[k] })) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: (t: any) => who.toasts.push(t), useToast: () => ({ toast: (t: any) => who.toasts.push(t) }) }));

import { ArticleEditor } from "@/components/thought-leadership/ArticleEditor";

const person = { id: "p1", client_id: "c1", full_name: "Dana Levi", role: "CEO", user_id: null } as any;
const article = {
  id: "a1", person_id: "p1", client_id: "c1", kind: "article", status: "draft", planned_for: "2026-12-14",
  title: "The case against vanity retention metrics", seo_title: "Vanity retention metrics", seo_description: "Why the usual retention numbers mislead.",
  hook: "Most retention dashboards lie <politely>.",
  sections: [
    { heading: "What we measured", body: "We tracked three numbers.\n\n- Weekly actives\n- Paid seats\n- Support tickets\n\nSee [our study](https://acme.example.com/study) for the method." },
    { heading: "What changed", body: "Churn fell." },
  ],
  body: null, hashtags: [], image_path: "c1/tl/a1-1.png", image_source: "generated", current_version_id: "v1", approved_version_id: null,
  proof_snapshot: null, proof_id: null,
} as any;

let written: any[] = [];
class FakeClipboardItem {
  items: Record<string, Blob>;
  constructor(items: Record<string, Blob>) { this.items = items; }
  get types() { return Object.keys(this.items); }
  async getType(t: string) { return this.items[t]; }
}
const blobText = (b: Blob) => new Promise<string>((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsText(b); });

function show(viewer = { id: "u-staff", staff: true }, piece = article) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><ArticleEditor piece={piece} person={person} proof={null} viewer={viewer} /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  who.db = fakeState();
  who.toasts = [];
  written = [];
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: vi.fn(async (items: any[]) => { written = items; }), writeText: vi.fn(async () => undefined) } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("the article editor", () => {
  it("copies the article as formatted text, with a plain text copy beside it", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Copy article" }));
    await waitFor(() => expect(written).toHaveLength(1));
    const item = written[0] as FakeClipboardItem;
    expect(item.types.sort()).toEqual(["text/html", "text/plain"]);
    const html = await blobText(item.items["text/html"]);
    expect(html).toContain("<h2>What we measured</h2>");
    expect(html).toContain("<p>We tracked three numbers.</p>");
    expect(html).toContain("<ul><li>Weekly actives</li><li>Paid seats</li><li>Support tickets</li></ul>");
    expect(html).toContain('<a href="https://acme.example.com/study">our study</a>');
    expect(html).toContain("&lt;politely&gt;");
    const plain = await blobText(item.items["text/plain"]);
    expect(plain).toContain("What we measured");
    expect(plain).toContain("our study (https://acme.example.com/study)");
    expect(plain).not.toMatch(/<\/?(?:h2|p|ul|li|a)\b/);
    expect(plain).toContain("• Paid seats");
  });

  it("falls back to plain text where the browser cannot copy formatted text", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    show();
    fireEvent.click(screen.getByRole("button", { name: "Copy article" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("What changed")));
  });

  it("has Download cover and the way to LinkedIn's editor", () => {
    show();
    expect(screen.getByRole("button", { name: "Download cover" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open LinkedIn's editor/ })).toHaveAttribute("href", "https://www.linkedin.com/article/new/");
  });

  // Owner, 2 Dec 2026: an article put aside is not headed for LinkedIn, so the ways to post it are not offered.
  it("offers no Copy article, Download cover or LinkedIn's editor for an article put aside; a posted one keeps them", () => {
    const { unmount } = show(undefined, { ...article, status: "discarded" });
    expect(screen.queryByRole("button", { name: "Copy article" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download cover" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Open LinkedIn's editor/ })).toBeNull();
    unmount();
    show(undefined, { ...article, status: "published", published_url: "https://www.linkedin.com/pulse/vanity-metrics" });
    expect(screen.getByRole("button", { name: "Copy article" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open LinkedIn's editor/ })).toBeInTheDocument();
  });

  // QA 2 Dec 2026, T1-01: a drafted opening runs up to 3000 characters.
  it("takes an opening as long as a drafted one", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("Opening") as HTMLTextAreaElement).maxLength).toBe(3000);
  });

  it("saves the cover under the article's title with the image's own extension, even when its address has none", async () => {
    const saved: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["jpg"], { type: "image/jpeg" }), { status: 200 })));
    const create = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:cover");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    try {
      show();
      fireEvent.click(screen.getByRole("button", { name: "Download cover" }));
      await waitFor(() => expect(saved).toEqual(["the-case-against-vanity-retention-metrics-cover.jpg"]));
    } finally {
      click.mockRestore();
      URL.createObjectURL = create;
      vi.unstubAllGlobals();
    }
  });

  it("names a cover in plain words, with a fallback for a missing title or an unknown type", async () => {
    const { coverFileName } = await import("@/lib/thoughtLeadership");
    expect(coverFileName("Your Schema Will Not Make AI Recommend You", "image/jpeg")).toBe("your-schema-will-not-make-ai-recommend-you-cover.jpg");
    expect(coverFileName("Café: 3 lessons!", "image/png")).toBe("cafe-3-lessons-cover.png");
    expect(coverFileName(null, "application/octet-stream")).toBe("article-cover.jpg");
  });

  it("shows the body as text, never as markup", () => {
    show();
    expect(screen.getByText(/Most retention dashboards lie <politely>\./)).toBeInTheDocument();
    expect(document.querySelector("politely")).toBeNull();
    expect(screen.getByRole("link", { name: "our study" })).toHaveAttribute("href", "https://acme.example.com/study");
  });

  it("saves the live link with mark as posted", async () => {
    show();
    fireEvent.change(screen.getByLabelText("The article's link once it is live"), { target: { value: "https://www.linkedin.com/pulse/vanity-metrics" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the link" }));
    await waitFor(() => expect(who.db.invoked).toContainEqual({ name: "thought-leadership", body: { action: "piece.mark_posted", piece_id: "a1", url: "https://www.linkedin.com/pulse/vanity-metrics" } }));
  });

  it("holds Save the link until it is a link on linkedin.com, which is all the server takes", () => {
    show();
    const field = screen.getByLabelText("The article's link once it is live");
    const save = screen.getByRole("button", { name: "Save the link" });
    fireEvent.change(field, { target: { value: "medium.com/my-article" } });
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: "https://www.linkedin.com/pulse/vanity-metrics" } });
    expect(save).toBeEnabled();
  });

  it("lets the opening be edited, seeded from the piece, and saves it with the edit", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const opening = screen.getByLabelText("Opening") as HTMLTextAreaElement;
    expect(opening.value).toBe("Most retention dashboards lie <politely>.");
    fireEvent.change(opening, { target: { value: "Most retention dashboards flatter you." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(who.db.invoked.find((c) => c.body.action === "piece.edit")?.body).toMatchObject({
      piece_id: "a1", version_id: "v1", hook: "Most retention dashboards flatter you.", title: "The case against vanity retention metrics",
    }));
  });

  // QA 15 Dec 2026, TL1: a new cover gives the article a new version with the same words; Save must follow it.
  it("keeps saving after only the cover changed under the open editor", async () => {
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Opening"), { target: { value: "A new opening." } });
    const qc = new QueryClient();
    view.rerender(<QueryClientProvider client={qc}><MemoryRouter><ArticleEditor piece={{ ...article, current_version_id: "v2", image_path: "c1/tl/a1-2.png" }} person={person} proof={null} viewer={{ id: "u-staff", staff: true }} /></MemoryRouter></QueryClientProvider>);
    expect((screen.getByLabelText("Opening") as HTMLTextAreaElement).value).toBe("A new opening.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(who.db.invoked.find((c) => c.body.action === "piece.edit")?.body).toMatchObject({ piece_id: "a1", version_id: "v2", hook: "A new opening." }));
  });

  it("says so when someone else changed the article while the editor was open", () => {
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const qc = new QueryClient();
    view.rerender(<QueryClientProvider client={qc}><MemoryRouter><ArticleEditor piece={{ ...article, current_version_id: "v2", hook: "Someone else's opening." }} person={person} proof={null} viewer={{ id: "u-staff", staff: true }} /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByText(/changed this piece while you were editing/i)).toHaveAttribute("role", "status");
  });

  it("tells its page when there are typed words that are not saved, and when there are not", () => {
    const seen: boolean[] = [];
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><MemoryRouter><ArticleEditor piece={article} person={person} proof={null} viewer={{ id: "u-staff", staff: true }} onUnsaved={(u: boolean) => seen.push(u)} /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(seen.at(-1)).toBe(false);
    fireEvent.change(screen.getByLabelText("Opening"), { target: { value: "Typed but not saved." } });
    expect(seen.at(-1)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(seen.at(-1)).toBe(false);
  });

  it("puts the cover's own actions beside it and keeps Save and Cancel in view while editing", async () => {
    show();
    const design = await screen.findByRole("group", { name: "Image" });
    expect(within(design).getByRole("button", { name: "Upload image" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const footer = screen.getByRole("button", { name: "Save" }).parentElement!;
    expect(footer.className).toMatch(/sticky/);
    expect((screen.getByLabelText("Section 1") as HTMLTextAreaElement).className).toMatch(/overflow-hidden/);
  });

  it("lays the article out as LinkedIn shows one: a reading column with the title, the author and each section under its heading, the context in the rail", () => {
    show();
    const art = screen.getByRole("article", { name: "Article" });
    expect(art.className).toContain("max-w-[720px]");
    expect(within(art).getByRole("heading", { level: 2, name: article.title })).toBeTruthy();
    expect(within(art).getByText("Dana Levi")).toBeTruthy();
    expect(within(art).getByRole("heading", { level: 3, name: "What we measured" })).toBeTruthy();
    expect(within(art).getByRole("heading", { level: 3, name: "What changed" })).toBeTruthy();
    const rail = screen.getByRole("complementary", { name: "About this piece" });
    expect(within(rail).getByText("Search title")).toBeTruthy();
    const bar = screen.getByRole("group", { name: "Piece actions" });
    expect(bar.className).toContain("sticky");
    expect(bar.className).not.toMatch(/-mt-/);
    expect(bar.className).toMatch(/\bpt-section\b/);
  });

  it("shows an article idea as a short title, the angle whole and a calm cover until there is one", () => {
    const idea = { ...article, status: "idea", title: "Why retention beats installs", angle: "Budgets should follow retained users, not installs, in every plan we write for 2027 and beyond", hook: null, sections: [], image_path: null, image_source: null };
    show(undefined, idea);
    const art = screen.getByRole("article", { name: "Article" });
    expect(within(art).getByRole("heading", { level: 2, name: "Why retention beats installs" })).toBeTruthy();
    expect(within(art).getByText("Article idea")).toBeTruthy();
    expect(screen.getByTestId("cover-placeholder")).toBeTruthy();
    expect(screen.getByTestId("summary-The angle").className).not.toMatch(/line-clamp|truncate/);
    // The angle shows once, under the title, not again in the rail.
    expect(screen.getAllByText(idea.angle)).toHaveLength(1);
  });

  it("reads plainly: no dashes and nothing about the tool's own state", () => {
    show();
    expect(pageText()).not.toMatch(/[—–]/);
    expect(pageText()).not.toMatch(TOOL_STATE);
  });
});
