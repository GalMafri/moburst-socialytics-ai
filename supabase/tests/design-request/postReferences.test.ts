import { describe, expect, it } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";
import { plannerLibrary } from "../../functions/design-request/library";
import { postReferenceNote, postReferencePaths } from "../../functions/design-request/postReferences";

// References the team uploaded for one post (New post, several at once): the
// design step reads them from the post and shows them to the planner first.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const post = (raw: Row | null, over: Row = {}) => ({ client_id: "c1", post_key: "k1", raw, ...over });

describe("the references a post carries", () => {
  it("are the paths kept on the post, in order, only from the client's own folder", async () => {
    const db = fakeDb({ calendar_posts: [post({ reference_paths: ["c1/post-references/s/a.png", "c2/post-references/s/other.png", "c1/post-references/s/b.jpg", 7, ""] })] });
    expect(await postReferencePaths(db, "c1", "k1")).toEqual(["c1/post-references/s/a.png", "c1/post-references/s/b.jpg"]);
  });

  it("are none for a post without any, a post that is not in the calendar, or another client's post", async () => {
    const db = fakeDb({ calendar_posts: [post({}), post(null, { post_key: "k2" }), post({ reference_paths: ["c2/x.png"] }, { client_id: "c2", post_key: "k3" })] });
    expect(await postReferencePaths(db, "c1", "k1")).toEqual([]);
    expect(await postReferencePaths(db, "c1", "k2")).toEqual([]);
    expect(await postReferencePaths(db, "c1", "missing")).toEqual([]);
    expect(await postReferencePaths(db, "c1", "k3")).toEqual([]);
  });

  it("are at most six", async () => {
    const paths = Array.from({ length: 9 }, (_, i) => `c1/post-references/s/${i}.png`);
    const db = fakeDb({ calendar_posts: [post({ reference_paths: paths })] });
    expect(await postReferencePaths(db, "c1", "k1")).toEqual(paths.slice(0, 6));
  });

  it("add a line to the planner's note that names them and asks for the layout to build on them", () => {
    expect(postReferenceNote(0, null)).toBe(null);
    expect(postReferenceNote(2, null)).toMatch(/Post 1 and Post 2/);
    expect(postReferenceNote(1, "Keep it calm.")).toMatch(/^Keep it calm\./);
    expect(postReferenceNote(1, "Keep it calm.")).toMatch(/Post 1/);
  });
});

describe("the planner's library", () => {
  const harvested = [{ path: "c1/ig-1.jpg", platform: "Instagram", posted_at: "2026-10-30T15:00:00Z", quality_checked: true }];

  it("shows a post's own references first, labeled as supplied for this post, outside the budget of the client's posts", async () => {
    const db = fakeDb({});
    for (const p of ["c1/post-references/s/a.png", "c1/ig-1.jpg"]) db.uploads.set(`design-references/${p}`, "image");
    const out = await plannerLibrary(db, { paths: ["c1/ig-1.jpg"], harvested, platform: "Instagram", max: 1, required: ["c1/post-references/s/a.png"] });
    expect(out.library).toEqual(["c1/post-references/s/a.png", "c1/ig-1.jpg"]);
    const labels = out.content.filter((b) => b.type === "text").map((b) => b.text);
    expect(labels).toEqual(["Post 1 (supplied by the team for this post):", "Post 2 (Instagram, Oct 30, 2026):"]);
  });

  it("does not show a reference twice when it is also in the client's library", async () => {
    const db = fakeDb({});
    db.uploads.set("design-references/c1/ig-1.jpg", "image");
    const out = await plannerLibrary(db, { paths: ["c1/ig-1.jpg"], harvested, platform: "Instagram", max: 16, required: ["c1/ig-1.jpg"] });
    expect(out.library).toEqual(["c1/ig-1.jpg"]);
  });

  it("plans from the references alone when the client's library is empty", async () => {
    const db = fakeDb({});
    db.uploads.set("design-references/c1/post-references/s/a.png", "image");
    const out = await plannerLibrary(db, { paths: [], harvested: null, platform: null, max: 16, required: ["c1/post-references/s/a.png"] });
    expect(out.library).toEqual(["c1/post-references/s/a.png"]);
  });
});
