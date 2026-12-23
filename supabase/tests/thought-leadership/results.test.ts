// @vitest-environment node
// Which LinkedIn posts were written here (thought-leadership-jobs/results.ts): tied to their piece by the post's
// number or by their words, and a draft found on LinkedIn marked as posted.
// Spec: docs/superpowers/specs/2026-12-23-tl-performance-design.md.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { linkedInPostId, matchPieces, SAME_AT, sameText, sameWords } from "../../functions/thought-leadership-jobs/results.ts";

const NOW = new Date("2026-12-28T04:30:00.000Z");
const TEXT = "We stopped testing our onboarding every week and started calling ten new customers instead. The calls told us why people left, and the tests only told us when they did.";
const OTHER = "Hiring a first security lead is a question of timing. Too early and they have nothing to protect, too late and they spend a year cleaning up what nobody wrote down.";

const piece = (over: Record<string, unknown> = {}) => ({
  id: "d1", person_id: "p1", client_id: "c1", kind: "post", status: "approved", hook: TEXT.split(". ")[0], body: TEXT.split(". ").slice(1).join(". "), published_url: null,
  current_version_id: "v1", approved_version_id: "v1", created_at: "2026-12-10T00:00:00.000Z", ...over,
});
const post = (over: Record<string, unknown> = {}) => ({
  id: "o1", person_id: "p1", client_id: "c1", key: "7280000000000000001", url: "https://www.linkedin.com/posts/dana_x-activity-7280000000000000001-ab", text: `${TEXT}\n\n#onboarding`,
  published_at: "2026-12-15T09:00:00.000Z", ...over,
});
const world = (pieces: Record<string, unknown>[], posts: Record<string, unknown>[]) => memDb({ tl_pieces: pieces, tl_person_posts: posts });

describe("linkedInPostId", () => {
  it.each([
    ["https://www.linkedin.com/feed/update/urn:li:activity:7280000000000000001/", "7280000000000000001"],
    ["https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A7280000000000000002", "7280000000000000002"],
    ["https://www.linkedin.com/posts/dana_x-activity-7280000000000000001-ab?utm=1", "7280000000000000001"],
    ["https://www.linkedin.com/in/dana", null],
    ["https://www.linkedin.com/posts/100%", null],
    [null, null],
  ])("reads %s as %s", (url, id) => expect(linkedInPostId(url)).toBe(id));
});

describe("sameWords", () => {
  it("knows a post through a small edit, and tells two posts apart", () => {
    expect(sameWords(TEXT, TEXT.replace("ten new customers", "a dozen customers"))).toBeGreaterThanOrEqual(SAME_AT);
    expect(sameWords(TEXT, OTHER)).toBe(0);
  });
  it("says nothing of a text too short to tell, or one inside a far longer one", () => {
    expect(sameWords("Great news today", "Great news today")).toBe(0);
    expect(sameWords(TEXT, `${TEXT} ${OTHER} ${OTHER.toUpperCase().split(" ").reverse().join(" ")}`)).toBe(0);
  });
});

describe("sameText", () => {
  it("takes the same words whatever the hashtags, links and punctuation, and nothing else", () => {
    expect(sameText(TEXT, `${TEXT.replace(". ", "!\n\n")}\n\n#Onboarding #growth https://acme.example/x`)).toBe(true);
    expect(sameText(TEXT, TEXT.replace("ten new customers", "a dozen customers"))).toBe(false);
    expect(sameText("Great news today", "Great news today")).toBe(false);
  });
});

describe("matchPieces", () => {
  // Review, 23 Dec 2026: a second post made from the same draft must not take the draft out of the plan.
  it("leaves a draft alone when a very similar post is on LinkedIn, and ties it once the team marks it as posted", async () => {
    const edited = post({ text: TEXT.replace("ten new customers", "a dozen customers") });
    const m = world([piece()], [edited]);
    expect(await matchPieces(m.db, "p1", NOW)).toEqual({ linked: 0, posted: 0 });
    expect(m.rows("tl_pieces")[0]).toEqual(piece());
    const done = world([piece({ status: "published", published_url: "https://www.linkedin.com/feed/update/urn:li:share:7280000000000000009" })], [edited]);
    expect(await matchPieces(done.db, "p1", NOW)).toEqual({ linked: 1, posted: 0 });
  });

  it("marks an approved piece found on LinkedIn as posted, with the post's link and date, and ties the two", async () => {
    const m = world([piece()], [post()]);
    expect(await matchPieces(m.db, "p1", NOW)).toEqual({ linked: 1, posted: 1 });
    expect(m.rows("tl_pieces")[0]).toMatchObject({ status: "published", published_url: post().url, published_at: "2026-12-15T09:00:00.000Z", posted_without_approval: false });
    expect(m.rows("tl_person_posts")[0].piece_id).toBe("d1");
  });

  it("says a draft posted without approval was", async () => {
    const m = world([piece({ status: "draft", approved_version_id: null })], [post()]);
    await matchPieces(m.db, "p1", NOW);
    expect(m.rows("tl_pieces")[0]).toMatchObject({ status: "published", posted_without_approval: true });
  });

  it("ties a piece already marked as posted by its link, whatever its words, and leaves the piece as it is", async () => {
    const done = piece({ status: "published", kind: "article", hook: null, body: "", published_url: "https://www.linkedin.com/feed/update/urn:li:activity:7280000000000000001", published_at: "2026-12-16T00:00:00.000Z" });
    const m = world([done], [post({ text: "" })]);
    expect(await matchPieces(m.db, "p1", NOW)).toEqual({ linked: 1, posted: 0 });
    expect(m.rows("tl_pieces")[0]).toEqual(done);
  });

  it("never takes a post from before the draft was written, nor an idea, a discarded piece or an article's words", async () => {
    const old = world([piece({ created_at: "2026-12-20T00:00:00.000Z" })], [post()]);
    expect(await matchPieces(old.db, "p1", NOW)).toEqual({ linked: 0, posted: 0 });
    const rest = world([piece({ id: "a", status: "idea" }), piece({ id: "b", status: "discarded" }), piece({ id: "c", kind: "article" })], [post()]);
    expect(await matchPieces(rest.db, "p1", NOW)).toEqual({ linked: 0, posted: 0 });
  });

  it("ties one post to one piece, the closest, when two pieces read nearly the same", async () => {
    const near = piece({ id: "d2", body: String(piece().body).replace("told us why people left", "showed what went wrong for them") });
    const m = world([near, piece()], [post()]);
    expect(await matchPieces(m.db, "p1", NOW)).toEqual({ linked: 1, posted: 1 });
    expect(m.rows("tl_person_posts")[0].piece_id).toBe("d1");
    expect(m.rows("tl_pieces").find((p) => p.id === "d2")!.status).toBe("approved");
  });

  it("does nothing the second time", async () => {
    const m = world([piece()], [post()]);
    await matchPieces(m.db, "p1", NOW);
    const writes = m.writes.length;
    expect(await matchPieces(m.db, "p1", NOW)).toEqual({ linked: 0, posted: 0 });
    expect(m.writes).toHaveLength(writes);
  });
});
