// @vitest-environment node
// Lital, 23 Dec 2026: the client's own users send their posts to Sprout. What
// they send is checked against their own client's designs; a PDF a person
// uploaded is found by its pages.
import { describe, expect, it } from "vitest";
import { onTheClientsPosts, uploadedDocument } from "../../functions/schedule-sprout-post/ownMedia";

interface Row { client_id: string; calendar_post_key?: string; media_urls: string[] | null; document_url?: string | null; source?: string; archived_at?: string | null; rejected_at?: string | null }
/** post_iterations, with the filters these reads use. */
function db(rows: Row[], error: unknown = null) {
  return { from: () => {
    let out = rows;
    const q = {
      select: () => q,
      eq: (c: keyof Row, v: unknown) => { out = out.filter((r) => r[c] === v); return q; },
      is: (c: keyof Row, v: null) => { out = out.filter((r) => (r[c] ?? null) === v); return q; },
      overlaps: (c: "media_urls", v: string[]) => { out = out.filter((r) => (r[c] ?? []).some((u) => v.includes(u))); return q; },
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: error ? null : out, error }).then(resolve),
    };
    return q;
  } };
}

describe("what a client's user may send", () => {
  const rows: Row[] = [
    { client_id: "c1", media_urls: ["a.png", "b.png"] },
    { client_id: "c1", media_urls: ["gone.png"], archived_at: "2026-12-01" },
    { client_id: "c1", media_urls: ["down.png"], rejected_at: "2026-12-01" },
    { client_id: "c2", media_urls: ["theirs.png"] },
  ];
  it("is what is on that client's posts, and a post with no media", async () => {
    expect(await onTheClientsPosts(db(rows), "c1", ["a.png", "b.png"])).toBe(true);
    expect(await onTheClientsPosts(db(rows), "c1", [])).toBe(true);
  });
  it.each([["an address of their own", "https://elsewhere.test/x.png"], ["another client's design", "theirs.png"], ["a deleted design", "gone.png"], ["one turned down", "down.png"]])("is never %s, alone or beside their own", async (_what, url) => {
    expect(await onTheClientsPosts(db(rows), "c1", [url])).toBe(false);
    expect(await onTheClientsPosts(db(rows), "c1", ["a.png", url])).toBe(false);
  });
  it("is nothing while it cannot be checked", async () => {
    await expect(onTheClientsPosts(db(rows, { message: "timeout" }), "c1", ["a.png"])).rejects.toThrow();
  });
});

describe("the PDF whose pages a post goes out with", () => {
  const own: Row = { client_id: "c1", calendar_post_key: "post:1", source: "upload", media_urls: ["1.jpg", "2.jpg"], document_url: "document.pdf" };
  it("is the uploaded one, for exactly its pages in their order on that post", async () => {
    expect(await uploadedDocument(db([own]), "c1", "post:1", ["1.jpg", "2.jpg"])).toBe("document.pdf");
    expect(await uploadedDocument(db([own]), "c1", "post:1", ["1.jpg"])).toBeNull();
    expect(await uploadedDocument(db([own]), "c1", "post:2", ["1.jpg", "2.jpg"])).toBeNull();
    expect(await uploadedDocument(db([own]), "c2", "post:1", ["1.jpg", "2.jpg"])).toBeNull();
  });
  it("is none for images uploaded as they are, and for a post with no key", async () => {
    expect(await uploadedDocument(db([{ ...own, document_url: null }]), "c1", "post:1", ["1.jpg", "2.jpg"])).toBeNull();
    expect(await uploadedDocument(db([own]), "c1", null, ["1.jpg", "2.jpg"])).toBeNull();
  });
});
