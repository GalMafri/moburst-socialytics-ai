// @vitest-environment node
// The person's LinkedIn posts reader: the address, the actor's input and how
// its answer is read (fields as the actor's store page documents them, read
// 29 Nov 2026; the first live run is compared with the fixture).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isLinkedInMediaUrl, PAGE_POSTS_ACTOR, pagePostsInput, pageSlugOf, pageUrl, personPosts, POSTS_ACTOR, postsInput, profileUrl, slugOf } from "../../functions/thought-leadership/reader";

const here = dirname(fileURLToPath(import.meta.url));
const items = JSON.parse(readFileSync(join(here, "fixtures", "profile-posts.json"), "utf8"));

describe("slugOf", () => {
  it("reads the five address forms", () => {
    expect(slugOf("https://www.linkedin.com/in/Jane-Doe/")).toBe("jane-doe");
    expect(slugOf("https://linkedin.com/in/jane-doe")).toBe("jane-doe");
    expect(slugOf("https://il.linkedin.com/in/jane-doe?trk=x#top")).toBe("jane-doe");
    expect(slugOf("https://www.linkedin.com/in/jane-doe/?originalSubdomain=il")).toBe("jane-doe");
    expect(slugOf("https://uk.linkedin.com/in/%D7%A9%D7%9C%D7%95%D7%9D/")).toBe("שלום");
  });
  it("refuses what is not a person's profile", () => {
    for (const u of ["https://www.linkedin.com/company/poliform", "https://www.linkedin.com/school/x", "https://www.linkedin.com/posts/x", "https://example.com/in/jane", "https://evil.com/?https://www.linkedin.com/in/jane", "jane-doe", "", "not a url"]) {
      expect(slugOf(u), u).toBeNull();
    }
  });
  it("makes the address back, encoding non-Latin slugs", () => {
    expect(profileUrl("jane-doe")).toBe("https://www.linkedin.com/in/jane-doe");
    expect(profileUrl("שלום")).toBe("https://www.linkedin.com/in/%D7%A9%D7%9C%D7%95%D7%9D");
    expect(slugOf(profileUrl("שלום"))).toBe("שלום");
  });
});

describe("the actor and its input", () => {
  it("names harvestapi/linkedin-profile-posts", () => {
    expect(POSTS_ACTOR.name).toBe("harvestapi/linkedin-profile-posts");
    expect(POSTS_ACTOR.id).toBe("A3cAPGpwBEG8RJwse");
  });
  it("asks for the person's own posts since a day, at most a cap", () => {
    expect(postsInput("jane-doe", "2026-08-28", 100)).toMatchObject({
      targetUrls: ["https://www.linkedin.com/in/jane-doe"], maxPosts: 100, postedLimitDate: "2026-08-28", includeReposts: false, scrapeReactions: false, scrapeComments: false,
    });
  });
  it("asks for quote posts (a reshare with the person's own words) and never bare reposts, as the company readers do", () => {
    expect(postsInput("jane-doe", "2026-08-28", 100)).toMatchObject({ includeReposts: false, includeQuotePosts: true });
  });
});

describe("personPosts and reshares", () => {
  const ORIGINAL = { type: "post", id: "8800", content: "The original author's long post about attribution.", author: { publicIdentifier: "other-person", name: "Other Person" }, postedAt: { date: "2026-11-01T00:00:00.000Z" } };
  const own = (o: Record<string, unknown>) => ({
    type: "post", id: "8801", linkedinUrl: "https://www.linkedin.com/posts/jane-doe_quote-activity-8801", content: "My take: attribution is a budget question before it is a data one.",
    author: { publicIdentifier: "jane-doe", name: "Jane Doe", info: "CMO at Example Co" }, postedAt: { date: "2026-11-05T10:00:00.000Z" }, engagement: { likes: 12, comments: 3, shares: 1 }, ...o,
  });

  it("keeps a quote post as the person's own post, with only their words", () => {
    const r = personPosts([own({ repost: ORIGINAL })], "jane-doe");
    expect(r.posts.map((p) => p.key)).toEqual(["8801"]);
    expect(r.posts[0].text).toBe("My take: attribution is a budget question before it is a data one.");
    expect(r.posts[0].text).not.toContain("original author");
    expect(r.posts[0]).toMatchObject({ format: "text", reactions: 12, comments: 3, reposts: 1 });
  });

  it("skips a reshare that carries no words of the person's own, and a plain repost", () => {
    const bare = personPosts([own({ id: "8802", content: "", repost: ORIGINAL }), own({ id: "8803", content: "   ", repost: ORIGINAL })], "jane-doe");
    expect(bare.posts).toEqual([]);
    expect(bare.others).toBe(0);
    const plain = personPosts([{ ...ORIGINAL, id: "8804", repostedBy: { publicIdentifier: "jane-doe" }, header: { text: "Jane Doe reposted this" } }], "jane-doe");
    expect(plain.posts).toEqual([]);
    expect(plain.others).toBe(0);
  });
});

describe("personPosts", () => {
  const r = personPosts(items, "jane-doe");
  it("drops plain reposts and other people's posts", () => {
    expect(r.posts.map((p) => p.key)).toEqual(["7001", "7002", "7003", "7004", "7005"]);
  });
  it("maps formats", () => {
    expect(r.posts.map((p) => p.format)).toEqual(["text", "image", "carousel", "article", "video"]);
  });
  it("reads counts: likes if present, else the sum of reactions", () => {
    expect(r.posts.map((p) => [p.reactions, p.comments, p.reposts])).toEqual([[120, 14, 3], [35, 2, 0], [10, 1, 1], [7, 0, 0], [50, 5, 2]]);
  });
  it("reads date, url, text and image urls", () => {
    expect(r.posts[0]).toMatchObject({ publishedAt: "2026-11-20T10:00:00.000Z", url: "https://www.linkedin.com/posts/jane-doe_text-activity-7001", text: "Plain text post about leadership #leadership", imageUrls: [] });
    expect(r.posts[1].imageUrls).toEqual(["https://media.licdn.com/dms/image/abc"]);
  });
  it("reads the author's profile photo when LinkedIn hosts it, and nothing else as a photo", () => {
    const post = (avatar: unknown) => ({ type: "post", id: "9", content: "x", linkedinUrl: "https://www.linkedin.com/posts/a", author: { publicIdentifier: "jane-doe", avatar }, postedAt: { date: "2026-11-01T00:00:00.000Z" } });
    const photo = "https://media.licdn.com/dms/image/v2/abc/profile-displayphoto-shrink_800_800/0/1?e=1&t=x";
    expect(personPosts([post({ url: photo, width: 800, height: 800, expiresAt: 1 })], "jane-doe").author.photo).toBe(photo);
    expect(personPosts([post({ url: "https://evil.example.com/me.jpg" })], "jane-doe").author.photo).toBeNull();
    expect(personPosts([post("not an object")], "jane-doe").author.photo).toBeNull();
  });
  it("reads the author's name and headline", () => {
    expect(r.author).toEqual({ name: "Jane Doe", headline: "CMO at Example Co", photo: null });
  });
  it("matches an encoded or differently cased identifier, and falls back to the profile address when the identifier differs", () => {
    const post = (a: Record<string, unknown>) => ({ type: "post", id: "9", content: "x", linkedinUrl: "https://www.linkedin.com/posts/a", author: a, postedAt: { date: "2026-11-01T00:00:00.000Z" } });
    expect(personPosts([post({ publicIdentifier: "J%C3%A9r%C3%B4me-Bo" })], "jérôme-bo").posts).toHaveLength(1);
    expect(personPosts([post({ publicIdentifier: "ACoAAB12345", linkedinUrl: "https://www.linkedin.com/in/jane-doe/" })], "jane-doe").posts).toHaveLength(1);
    expect(personPosts([post({ publicIdentifier: "%E0%A4%A" })], "jane-doe").posts).toHaveLength(0);
  });

  it("counts the posts by someone else, so a read that found only those is not taken as a good read", () => {
    const post = (who: string) => ({ type: "post", id: who, content: "x", linkedinUrl: "https://www.linkedin.com/posts/a", author: { publicIdentifier: who }, postedAt: { date: "2026-11-01T00:00:00.000Z" } });
    expect(personPosts([post("someone-else"), post("another-one")], "jane-doe")).toMatchObject({ posts: [], others: 2 });
    expect(r.others).toBeGreaterThan(0);
  });

  it("gives nothing for an empty or error payload, never throws", () => {
    const empty = { posts: [], author: { name: null, headline: null, photo: null }, others: 0 };
    expect(personPosts([], "jane-doe")).toEqual(empty);
    expect(personPosts([{ error: "not_found" }], "jane-doe")).toEqual(empty);
    expect(personPosts(null as never, "jane-doe")).toEqual(empty);
    expect(personPosts([null, 3, "x", { type: "post" }, { type: "post", id: "1", author: 5, postedAt: "bad" }], "jane-doe")).toEqual(empty);
  });
  it("leaves a count null when the actor gave none", () => {
    const one = personPosts([{ type: "post", id: "9", content: "x", linkedinUrl: "https://www.linkedin.com/posts/a", author: { publicIdentifier: "jane-doe" }, postedAt: { date: "2026-11-01T00:00:00.000Z" } }], "jane-doe");
    expect(one.posts[0]).toMatchObject({ reactions: null, comments: null, reposts: null });
  });
});

describe("isLinkedInMediaUrl", () => {
  it("accepts LinkedIn's media hosts over https only", () => {
    expect(isLinkedInMediaUrl("https://media.licdn.com/dms/image/x")).toBe(true);
    expect(isLinkedInMediaUrl("https://static.licdn.com/a.png")).toBe(true);
    expect(isLinkedInMediaUrl("https://dms.licdn.com/v")).toBe(true);
  });
  it("refuses other hosts and other schemes", () => {
    for (const u of ["http://media.licdn.com/x", "https://licdn.com.evil.com/x", "https://evil.com/media.licdn.com", "https://notlicdn.com/x", "https://example.com/x.png", "javascript:alert(1)", "", "nope"]) {
      expect(isLinkedInMediaUrl(u), u).toBe(false);
    }
  });
});

// 8 Dec 2026: a LinkedIn company page is read with the company posts actor the social reports already run.
describe("a company page", () => {
  it("reads a company page address and makes it back", () => {
    expect(pageSlugOf("https://www.linkedin.com/company/Wendover-Housing-Partners/posts/?feedView=all")).toBe("wendover-housing-partners");
    expect(pageSlugOf("https://linkedin.com/company/acme")).toBe("acme");
    for (const u of ["https://www.linkedin.com/in/jane", "https://evil.com/company/acme", "acme"]) expect(pageSlugOf(u), u).toBeNull();
    expect(pageUrl("acme")).toBe("https://www.linkedin.com/company/acme");
  });

  it("asks harvestapi/linkedin-company-posts for the page's own posts", () => {
    expect(PAGE_POSTS_ACTOR).toMatchObject({ id: "WI0tj4Ieb5Kq458gB", name: "harvestapi/linkedin-company-posts" });
    expect(pagePostsInput("acme", "2026-01-01", 100)).toMatchObject({ targetUrls: ["https://www.linkedin.com/company/acme"], maxPosts: 100, postedLimitDate: "2026-01-01", includeReposts: false, includeQuotePosts: true });
  });

  it("keeps the page's own posts and its name and logo, and counts posts by others", () => {
    const post = (o: Record<string, unknown>) => ({
      type: "post", id: "9001", linkedinUrl: "https://www.linkedin.com/posts/acme_news-activity-9001", content: "We opened 120 homes in Orlando.", postedAt: { date: "2026-11-05T10:00:00.000Z" },
      author: { type: "company", name: "Acme Housing", linkedinUrl: "https://www.linkedin.com/company/acme/posts", avatar: { url: "https://media.licdn.com/logo.png" } }, engagement: { likes: 5, comments: 1, shares: 0 }, ...o,
    });
    const r = personPosts([post({}), post({ id: "9002", author: { type: "company", linkedinUrl: "https://www.linkedin.com/company/other" } })], "acme", "page");
    expect(r.posts.map((p) => p.key)).toEqual(["9001"]);
    expect(r.posts[0]).toMatchObject({ text: "We opened 120 homes in Orlando.", reactions: 5 });
    expect(r.author).toMatchObject({ name: "Acme Housing", photo: "https://media.licdn.com/logo.png" });
    expect(r.others).toBe(1);
  });
});
