// @vitest-environment node
import { describe, expect, it } from "vitest";
import { articleEvidence, articleMaterial, pickArticles, sameSubject, subjectOf, usedArticleIds, type PickedArticle } from "../../../functions/_shared/satellite/articles";
import type { SatelliteArticle } from "../../../functions/_shared/satellite/satellitesApi";
import { eqs, fakeDb, op } from "../../support/dbFake";

const TODAY = "2026-12-09";
const art = (id: number, createdDay: string, over: Partial<SatelliteArticle> = {}): SatelliteArticle => ({
  article_id: id, title: `Title ${id}`, slug: `slug-${id}`, canonical_url: `https://news.example.com/slug-${id}/`, category: "Pets",
  created_at: `${createdDay}T10:00:00Z`, published_at: `${createdDay}T11:00:00Z`, wp_post_id: id * 10, ...over,
});

describe("pickArticles", () => {
  it("ranks by 14-day sessions plus a freshness bonus, newer first on a tie", () => {
    const articles = [art(1, "2026-12-07"), art(2, "2026-12-09"), art(3, "2026-11-19"), art(4, "2026-11-27")];
    const sessions = new Map([["/slug-1/", 5], ["/slug-2/", 3], ["/slug-3/", 20]]);
    const picked = pickArticles(articles, sessions, new Set(), 10, TODAY);
    expect(picked.map((p) => [p.article_id, p.sessions, p.score])).toEqual([
      [3, 20, 20], // age 20: no bonus
      [2, 3, 13],  // age 0: bonus 10, ties with article 1 and is newer
      [1, 5, 13],  // age 2: bonus 8
      [4, 0, 0],   // age 12: no bonus, no sessions
    ]);
  });

  it("breaks a full tie by the higher article id", () => {
    const picked = pickArticles([art(1, "2026-12-01"), art(2, "2026-12-01")], new Map(), new Set(), 10, TODAY);
    expect(picked.map((p) => p.article_id)).toEqual([2, 1]);
  });

  it("leaves out articles used in the last 60 days and articles older than 30 days", () => {
    const articles = [art(1, "2026-12-08"), art(2, "2026-12-08"), art(3, "2026-11-09"), art(4, "2026-11-08")];
    const picked = pickArticles(articles, new Map(), new Set([2]), 10, TODAY);
    // 3 is exactly 30 days old and stays; 4 is 31 and goes; 2 was used.
    expect(picked.map((p) => p.article_id).sort()).toEqual([1, 3]);
  });

  it("returns at most n", () => {
    const picked = pickArticles([art(1, "2026-12-08"), art(2, "2026-12-07"), art(3, "2026-12-06")], new Map(), new Set(), 2, TODAY);
    expect(picked).toHaveLength(2);
  });
});

describe("pickArticles subjects", () => {
  // Ranked by sessions: the first title in each list scores highest.
  const ranked = (titles: string[]) => titles.map((title, i) => art(i + 1, "2026-12-01", { title }));
  const bySessions = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`/slug-${i + 1}/`, 100 - i]));
  const pick = (titles: string[], n: number, recent: string[] = []) =>
    pickArticles(ranked(titles), bySessions(titles.length), new Set(), n, TODAY, recent).map((p) => p.title);

  it("skips a second article on the pilot week's repeated subject", () => {
    expect(pick([
      "Instagram Reels: 2026 Brand Storytelling Secrets",
      "Instagram Reels: Mastering 2026 Engagement Metrics",
      "2026 December Marketing: 2.8x ROAS with Culture",
    ], 2)).toEqual(["Instagram Reels: 2026 Brand Storytelling Secrets", "2026 December Marketing: 2.8x ROAS with Culture"]);
  });

  it("puts the skipped article after the distinct ones when n asks for more", () => {
    expect(pick(["Instagram Reels: Storytelling", "Instagram Reels: Metrics", "LinkedIn Ads: Budgets"], 3))
      .toEqual(["Instagram Reels: Storytelling", "LinkedIn Ads: Budgets", "Instagram Reels: Metrics"]);
  });

  it("still fills the week in rank order when every article shares one subject", () => {
    const titles = ["Instagram Reels: Hooks", "Instagram Reels: Audio", "Instagram Reels: Captions"];
    expect(pick(titles, 3)).toEqual(titles);
  });

  it("does not count words that more than half of the candidates use", () => {
    // Without the rule, "social media" would make the four social titles one subject and pull in the TikTok one.
    expect(pick(["Social media video budgets", "Social media listening tools", "Social media commerce checkout", "Social media audio rooms", "TikTok Shop launch checklist"], 2))
      .toEqual(["Social media video budgets", "Social media listening tools"]);
  });

  it("returns none for an n that is not a number, and rounds a fractional n down", () => {
    const titles = ["Reels hooks", "LinkedIn budgets", "Email design"];
    expect(pick(titles, Number.NaN)).toEqual([]);
    expect(pick(titles, 2.5)).toHaveLength(2);
  });

  it("still sees a repeated subject that only two of four candidates share", () => {
    expect(pick(["Instagram Reels hooks that convert", "Instagram Reels audio trends", "TikTok Shop launch checklist", "Email newsletter design"], 2))
      .toEqual(["Instagram Reels hooks that convert", "TikTok Shop launch checklist"]);
  });

  it("fills from articles distinct within the week before repeating a subject", () => {
    expect(pick(
      ["Instagram Reels: Hooks", "Instagram Reels: Audio", "TikTok Shop: Launch", "Email Newsletters: Subject lines"],
      3,
      ["Instagram Reels: Captions", "Email Newsletters: Design"],
    )).toEqual(["TikTok Shop: Launch", "Instagram Reels: Hooks", "Email Newsletters: Subject lines"]);
  });

  it("moves an article on a recently posted subject behind a distinct one, and keeps it to fill n", () => {
    expect(pick(["Email newsletter subject lines that work", "TikTok Shop launch checklist"], 1, ["Email newsletter design basics"]))
      .toEqual(["TikTok Shop launch checklist"]);
    expect(pick(["Email newsletter subject lines that work", "TikTok Shop launch checklist"], 2, ["Email newsletter design basics"]))
      .toEqual(["TikTok Shop launch checklist", "Email newsletter subject lines that work"]);
  });
});

describe("sameSubject", () => {
  const same = (a: string, b: string) => sameSubject(subjectOf(a), subjectOf(b));

  it("matches titles with the same lead phrase before the colon", () => {
    expect(same("Instagram Reels: Hooks", "instagram reels: Audio tips")).toBe(true);
  });

  it("matches titles without a colon that share two key words", () => {
    expect(same("Email newsletter subject lines", "How to grow an email newsletter")).toBe(true);
  });

  it("does not count years or short tokens as key words", () => {
    expect(same("2026 Reels budgets", "2026 Reels hooks")).toBe(false);
    expect(same("8x Reels budgets", "8x Reels hooks")).toBe(false);
  });

  it("does not take a year or a clock time before a colon as a lead phrase", () => {
    expect(same("2026: Reels grew up", "2026: LinkedIn budgets")).toBe(false);
    expect(same("9:00 AM posting times", "9:30 PM posting windows")).toBe(false);
  });

  it("keeps Hebrew vowel points inside a word", () => {
    expect(same("מִבְצָעִים חגיגיים לחנוכה", "מִבְצָעִים חגיגיים בחורף")).toBe(true);
  });

  it("reads an accented letter the same whether it is one character or two", () => {
    expect(same("Cafe\u0301 menus", "Caf\u00e9 menus")).toBe(true);
  });

  it("does not match on one shared key word", () => {
    expect(same("Email deliverability basics", "Email design for mobile")).toBe(false);
  });
});

const picked = (a: SatelliteArticle, sessions = 0): PickedArticle => ({ ...a, sessions, score: sessions });

describe("articleMaterial", () => {
  it("takes the next article when one cannot be read from WordPress", async () => {
    const list = [picked(art(1, "2026-12-08")), picked(art(2, "2026-12-07")), picked(art(3, "2026-12-06")), picked(art(4, "2026-12-05"), 0)];
    list[3] = { ...list[3], wp_post_id: null };
    const read: string[] = [];
    const out = await articleMaterial("news.example.com", list, 2, {
      readWpPost: async (_d, id) => { read.push(String(id)); return id === 10 ? null : { excerpt: `ex ${id}`, text: `body ${id}`, featuredMediaId: id === 30 ? 9 : null }; },
      featuredImageUrl: async (_d, m) => `https://img/${m}.jpg`,
    });
    expect(out.map((m) => m.article.article_id)).toEqual([2, 3]);
    expect(out.map((m) => m.imageUrl)).toEqual([null, "https://img/9.jpg"]);
    expect(read).toEqual(["10", "20", "30"]); // stops once two are read
  });

  it("keeps an article whose image lookup fails, with no image", async () => {
    const out = await articleMaterial("d", [picked(art(1, "2026-12-08"))], 1, {
      readWpPost: async () => ({ excerpt: "e", text: "t", featuredMediaId: 4 }),
      featuredImageUrl: async () => { throw new Error("down"); },
    });
    expect(out).toHaveLength(1);
    expect(out[0].imageUrl).toBeNull();
  });
});

describe("articleEvidence", () => {
  it("numbers evidence A1.. and links each to its canonical URL", () => {
    const m = [
      { article: picked(art(1, "2026-12-08"), 7), excerpt: "An excerpt", text: "Body text", imageUrl: null },
      { article: picked(art(2, "2026-12-07", { category: null }), 0), excerpt: "", text: "Only body", imageUrl: null },
    ];
    const ev = articleEvidence(m);
    expect(ev.map((e) => e.id)).toEqual(["A1", "A2"]);
    expect(ev.map((e) => e.link)).toEqual(["https://news.example.com/slug-1/", "https://news.example.com/slug-2/"]);
    expect(ev[0]).toMatchObject({ kind: "article", text: "Title 1\nPets\nAn excerpt\nBody text", date: "2026-12-08", metric: "sessions_14d", value: 7 });
    expect(ev[1].text).toBe("Title 2\nOnly body");
  });
});

describe("usedArticleIds", () => {
  it("collects article ids from the client's posts of the last 60 days and later", async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ raw: { article: { article_id: 5 } } }, { raw: { other: 1 } }, { raw: null }, { raw: { article: { article_id: "7" } } }] }));
    const ids = await usedArticleIds(db, "client-1", TODAY);
    expect([...ids].sort()).toEqual([5, 7]);
    expect(calls[0].table).toBe("calendar_posts");
    expect(eqs(calls[0])).toEqual({ client_id: "client-1" });
    expect(op(calls[0], "gte")).toEqual(["post_date", "2026-10-10"]);
  });

  it("throws when the read fails", async () => {
    const { db } = fakeDb(() => ({ error: { message: "boom" } }));
    await expect(usedArticleIds(db, "c", TODAY)).rejects.toThrow(/boom/);
  });
});
