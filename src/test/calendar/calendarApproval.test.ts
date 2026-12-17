// What the calendar reads from the client's answers on approval links
// (docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
import { describe, expect, it } from "vitest";
import { answeredCount, approvalUrl, changedSinceSeen, clientLine, unseenFeedback, linkSummary, seenPost, type FeedbackRow, type LinkRow } from "@/lib/calendarApproval";
import type { SnapshotPost } from "../../../supabase/functions/_shared/calendar/approval";

const post = (key: string, over: Partial<SnapshotPost> = {}): SnapshotPost => ({
  key, date: "2026-12-21", time: "", platform: "Instagram", platformKey: "instagram", format: "Single image", isStory: false, textOnly: false,
  copy: `Copy of ${key}`, hashtags: [], cta: "", media: [{ url: `https://m/${key}.png`, kind: "image" }], stories: [], ...over,
});

const link = (id: string, created_at: string, posts: SnapshotPost[], over: Partial<LinkRow> = {}): LinkRow => ({
  id, client_id: "c1", token: `tok-${id}`, date_from: "2026-12-21", date_to: "2026-12-27", platforms: null, created_by: "u1", created_at,
  expires_at: "2027-01-19T00:00:00Z", closed_at: null,
  snapshot: { days: [{ date: "2026-12-21", label: "Monday, Dec 21", posts }], counts: { posts: posts.length, stories: 0 }, platforms: ["Instagram"] },
  ...over,
});

let n = 0;
const entry = (post_key: string, kind: FeedbackRow["kind"], created_at: string, over: Partial<FeedbackRow> = {}): FeedbackRow => ({
  id: `e${++n}`, link_id: "l1", client_id: "c1", post_key, kind, comment: kind === "approve" ? null : "Shorter", author_name: "Dana", created_at, ...over,
});

describe("approvalUrl", () => {
  it("is the approve page on the same site", () => {
    expect(approvalUrl("https://socialytics.moburst.com", "abc")).toBe("https://socialytics.moburst.com/approve/abc");
  });
});

describe("clientLine", () => {
  it("says the client approved, with the day", () => {
    expect(clientLine([entry("k1", "approve", "2026-12-22T09:00:00Z")], "k1")).toEqual({ kind: "approve", at: "2026-12-22T09:00:00Z", text: "Client approved, Dec 22" });
  });

  it("goes by the newest answer when the client changed their mind", () => {
    const rows = [entry("k1", "approve", "2026-12-22T09:00:00Z"), entry("k1", "changes", "2026-12-23T09:00:00Z")];
    expect(clientLine(rows, "k1")?.text).toBe("Client asked for changes, Dec 23");
    expect(clientLine([...rows].reverse(), "k1")?.text).toBe("Client asked for changes, Dec 23");
  });

  it("says nothing for another post", () => {
    expect(clientLine([entry("k2", "approve", "2026-12-22T09:00:00Z")], "k1")).toBeNull();
  });

  it("shows a comment's first words when a comment is the newest answer", () => {
    const rows = [entry("k1", "approve", "2026-12-22T09:00:00Z"), entry("k1", "comment", "2026-12-23T09:00:00Z", { comment: "Could the second line be a little shorter and the photo brighter, please" })];
    const line = clientLine(rows, "k1");
    expect(line?.kind).toBe("comment");
    expect(line?.text).toBe("Client comment: Could the second line be a little shorter and the photo…");
  });

  it("counts the comments when there are several", () => {
    const rows = [entry("k1", "comment", "2026-12-22T09:00:00Z", { comment: "One" }), entry("k1", "comment", "2026-12-23T09:00:00Z", { comment: "Two" })];
    expect(clientLine(rows, "k1")?.text).toBe("Client comment: Two (2 comments)");
  });

  it("goes back to the decision line once a decision is newer than the comments", () => {
    const rows = [entry("k1", "comment", "2026-12-22T09:00:00Z", { comment: "One" }), entry("k1", "approve", "2026-12-23T09:00:00Z")];
    expect(clientLine(rows, "k1")?.text).toBe("Client approved, Dec 23");
  });

  it("keeps an older link's answer when a newer link has none yet", () => {
    const rows = [entry("k1", "approve", "2026-12-22T09:00:00Z", { link_id: "old" })];
    expect(clientLine(rows, "k1")?.kind).toBe("approve");
  });
});

describe("seenPost", () => {
  it("is the post as the newest link holding it showed it", () => {
    const links = [link("a", "2026-12-18T00:00:00Z", [post("k1", { copy: "first" })]), link("b", "2026-12-19T00:00:00Z", [post("k1", { copy: "second" })]), link("c", "2026-12-20T00:00:00Z", [post("k2")])];
    expect(seenPost(links, "k1")?.copy).toBe("second");
    expect(seenPost(links, "k9")).toBeNull();
  });

  it("finds a Story inside its post", () => {
    const links = [link("a", "2026-12-18T00:00:00Z", [post("k1", { stories: [post("st1", { isStory: true })] })])];
    expect(seenPost(links, "st1")?.key).toBe("st1");
  });
});

describe("changedSinceSeen", () => {
  const seen = post("k1", { copy: "Hello world" });
  it("is false with nothing seen, or the same copy and design", () => {
    expect(changedSinceSeen(null, { copy: "x", media: [] })).toBe(false);
    expect(changedSinceSeen(seen, { copy: "  Hello world\n", media: ["https://m/k1.png"] })).toBe(false);
  });

  it("is true once the copy or the design changed", () => {
    expect(changedSinceSeen(seen, { copy: "Hello there", media: ["https://m/k1.png"] })).toBe(true);
    expect(changedSinceSeen(seen, { copy: "Hello world", media: ["https://m/other.png"] })).toBe(true);
    expect(changedSinceSeen(post("k1", { copy: "Hello world", media: [] }), { copy: "Hello world", media: ["https://m/new.png"] })).toBe(true);
  });
});

describe("linkSummary", () => {
  const NOW = new Date("2026-12-24T00:00:00Z");
  const l = link("l1", "2026-12-18T00:00:00Z", [post("k1", { stories: [post("st1", { isStory: true })] }), post("k2"), post("k3")]);

  it("counts each post by its newest answer on this link, a Story as a post of its own", () => {
    const rows = [
      entry("k1", "changes", "2026-12-20T00:00:00Z"), entry("k1", "approve", "2026-12-21T00:00:00Z"),
      entry("st1", "changes", "2026-12-21T00:00:00Z"), entry("k2", "comment", "2026-12-22T00:00:00Z"),
      entry("k3", "approve", "2026-12-23T00:00:00Z", { link_id: "other" }),
    ];
    expect(linkSummary(l, rows, NOW)).toEqual({ state: "open", approved: 1, changes: 1, waiting: 2, lastAnswer: "2026-12-22T00:00:00Z" });
  });

  it("says when a link is closed or has run out", () => {
    expect(linkSummary({ ...l, closed_at: "2026-12-20T00:00:00Z" }, [], NOW).state).toBe("closed");
    expect(linkSummary({ ...l, expires_at: "2026-12-23T00:00:00Z" }, [], NOW)).toMatchObject({ state: "expired", lastAnswer: null, waiting: 4 });
  });
});

describe("answeredCount", () => {
  it("counts posts and Stories with a decision, and ignores comments", () => {
    const l = link("a", "2026-12-18T00:00:00Z", [post("k1", { stories: [post("st1", { isStory: true })] }), post("k2"), post("k3")]);
    const rows = [entry("k1", "approve", "2026-12-22T09:00:00Z"), entry("k2", "comment", "2026-12-22T09:00:00Z"), entry("st1", "changes", "2026-12-22T09:00:00Z")];
    expect(answeredCount(l.snapshot, rows)).toEqual({ answered: 2, total: 4 });
  });
});

describe("unseenFeedback", () => {
  const rows = [entry("k1", "approve", "2026-12-20T09:00:00Z"), entry("k2", "comment", "2026-12-23T09:00:00Z"), entry("k3", "changes", "2026-12-22T09:00:00Z")];
  it("lists the answers newer than the last look, newest first", () => {
    expect(unseenFeedback(rows, "2026-12-21T00:00:00Z").map((r) => r.post_key)).toEqual(["k2", "k3"]);
  });
  it("with no last look, counts the last two weeks", () => {
    expect(unseenFeedback(rows, null, new Date("2026-12-24T00:00:00Z")).map((r) => r.post_key)).toEqual(["k2", "k3", "k1"]);
    expect(unseenFeedback(rows, null, new Date("2027-01-20T00:00:00Z"))).toEqual([]);
  });
});
