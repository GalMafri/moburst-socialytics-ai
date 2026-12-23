// The sums behind the thought leadership Performance page (src/lib/tlPerformance.ts).
import { describe, expect, it } from "vitest";
import { droppedOf, findingsOf, followed, inPeriod, nextPieces, postsBehind, sinceFor, typical, worksBest } from "@/lib/tlPerformance";

const NOW = new Date("2026-12-23T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const post = (n: number, reactions: number | null, over: Record<string, unknown> = {}) => ({ published_at: daysAgo(n), reactions, comments: 1, reposts: 0, format: "text", topic: null, text: "Words.", ...over }) as never;
const read = (dimension: "format" | "length" | "topic", subject: string, better = true) => ({ dimension, subject, better });
const piece = (over: Record<string, unknown> = {}) => ({ kind: "post", status: "draft", topic: "Hiring", hook: null, body: "Short words.", image_path: null, planned_for: "2026-12-28", date_passed: false, ...over }) as never;

describe("inPeriod", () => {
  it("splits the posts into the period and the same time before it, and leaves out the rest", () => {
    const posts = [post(10, 1), post(89, 2), post(91, 3), post(179, 4), post(181, 5)];
    const p = inPeriod(posts, "90d", NOW);
    expect(p.now).toHaveLength(2);
    expect(p.before).toHaveLength(2);
  });
  it("takes every dated post for all, with nothing before", () => {
    const p = inPeriod([post(10, 1), post(900, 2), { ...(post(1, 1) as object), published_at: null } as never], "all", NOW);
    expect([p.now.length, p.before.length]).toEqual([2, 0]);
    expect(sinceFor("all", NOW)).toBeNull();
    expect(sinceFor("90d", NOW)).toBe(daysAgo(180));
  });
});

describe("typical", () => {
  it("is the middle post, so one that took off does not speak for the rest", () => {
    expect(typical([post(10, 20), post(20, 30), post(30, 5000)], "reactions", NOW)).toBe(30);
    expect(typical([post(10, 20), post(20, 31), post(30, 40), post(40, 900)], "reactions", NOW)).toBe(36);
  });
  it("says nothing under three posts a week old, and skips a post with no count", () => {
    expect(typical([post(10, 20), post(20, 30), post(2, 40)], "reactions", NOW)).toBeNull();
    expect(typical([post(10, 20), post(20, 30), post(30, null)], "reactions", NOW)).toBeNull();
  });
});

describe("worksBest", () => {
  const perf = (...texts: string[]) => ({ enough: true, statements: texts.map((text) => ({ text, posts: 6 })) });
  it.each([
    [perf("Articles get about 87% less engagement than usual.", "Long posts (over 1,200 characters) get about twice the usual engagement."), "Long posts"],
    // What does worst is never the answer to what works best (Lital, 23 Dec 2026).
    [perf("Articles get about 87% less engagement than usual."), "No clear pattern yet"],
    [{ ...perf("Articles get about 87% less engagement than usual."), best: [{ label: "Image posts", posts: 89 }] }, "Image posts"],
    [{ enough: true, statements: [], best: [{ label: "Medium-length posts (300 to 1,200 characters)", posts: 80 }] }, "Medium-length posts"],
    [{ enough: true, statements: [] }, "No clear pattern yet"],
    [{ enough: false, statements: [] }, "Too few posts yet"],
    [null, "Too few posts yet"],
  ])("puts it in a few words (%#)", (p, words) => expect(worksBest(p)).toBe(words));

  it("marks what is new and says what no longer holds", () => {
    const p = { ...perf("Carousels get about twice the usual engagement.", "Articles get about 80% less engagement than usual."), changed: { at: "x", added: ["Carousels get about twice the usual engagement."], dropped: ["Video posts get about 80% less engagement than usual."] } };
    expect(findingsOf(p).map((f) => f.isNew)).toEqual([true, false]);
    expect(droppedOf(p)).toEqual(["Video posts get about 80% less engagement than usual."]);
    expect(droppedOf(null)).toEqual([]);
  });
});

describe("postsBehind", () => {
  it("gives the settled posts a finding was made from, newest first", () => {
    const posts = [post(30, 1, { topic: "hiring" }), post(10, 2, { topic: "Hiring" }), post(2, 3, { topic: "Hiring" }), post(20, 4, { topic: "Sales", format: "video", text: "" })];
    expect(postsBehind(read("topic", "Hiring"), posts, NOW).map((p: { reactions: number }) => p.reactions)).toEqual([2, 1]);
    expect(postsBehind(read("format", "video"), posts, NOW)).toHaveLength(1);
    // A video with no words has no length.
    expect(postsBehind(read("length", "short"), posts, NOW)).toHaveLength(2);
  });
});

describe("followed", () => {
  const pieces = [piece(), piece({ topic: "Sales", image_path: "x.png" }), piece({ kind: "article", status: "idea", body: null })];
  it("counts the next pieces that do what works, and those that avoid what does not", () => {
    expect(followed(read("topic", "hiring"), pieces)).toEqual({ n: 2, of: 3 });
    expect(followed(read("format", "article", false), pieces)).toEqual({ n: 2, of: 3 });
    expect(followed(read("format", "image"), pieces)).toEqual({ n: 1, of: 2 });
    expect(followed(read("length", "short", false), pieces)).toEqual({ n: 0, of: 2 });
  });
  it("says nothing where it cannot tell", () => {
    expect(followed(read("format", "video", false), pieces)).toBeNull();
    expect(followed(read("length", "short"), [piece({ status: "idea", body: null })])).toBeNull();
    expect(followed(read("topic", "Hiring"), [])).toBeNull();
  });
  it("looks only at pieces still to come", () => {
    const all = [piece(), piece({ planned_for: "2026-12-01" }), piece({ status: "published" }), piece({ status: "discarded" }), piece({ date_passed: true }), piece({ planned_for: null })];
    expect(nextPieces(all, "2026-12-23")).toHaveLength(1);
  });
});
