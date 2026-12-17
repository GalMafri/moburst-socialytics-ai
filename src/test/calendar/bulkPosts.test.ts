import { describe, expect, it } from "vitest";
import {
  MAX_BULK_POSTS, MAX_REFERENCES, bulkRows, calendarRowOf, clampCount, mapLimit, referencePath, referenceProblem, timesByPlatform, topicFor,
} from "@/lib/bulkPosts";

// Planning several posts around one theme: the pure parts (how many, which days,
// what each post is asked, what each calendar row holds).

describe("how many posts", () => {
  it("is at least one and at most twelve, whatever is typed", () => {
    expect(MAX_BULK_POSTS).toBe(12);
    expect(clampCount(0)).toBe(1);
    expect(clampCount(-4)).toBe(1);
    expect(clampCount(5)).toBe(5);
    expect(clampCount(50)).toBe(12);
    expect(clampCount(3.7)).toBe(3);
    expect(clampCount(Number.NaN)).toBe(1);
  });
});

describe("the rows of a plan", () => {
  const ctx = { startDate: "2026-12-21", platforms: ["Instagram", "LinkedIn"] };

  it("run one a day from the start date, taking the client's platforms in turn, each on the best-fit format", () => {
    const rows = bulkRows(3, ctx);
    expect(rows.map((r) => r.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(rows.map((r) => r.platform)).toEqual(["Instagram", "LinkedIn", "Instagram"]);
    expect(rows.every((r) => r.format === "auto" && r.copy === "" && r.time === null)).toBe(true);
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  });

  it("keep what was typed when the count goes up or down, and continue the days after the last row", () => {
    const three = bulkRows(3, ctx).map((r, i) => (i === 1 ? { ...r, copy: "Exact words" } : i === 2 ? { ...r, date: "2026-12-30" } : r));
    const five = bulkRows(5, ctx, three);
    expect(five).toHaveLength(5);
    expect(five[1].copy).toBe("Exact words");
    expect(five[3].date).toBe("2026-12-31");
    expect(five[4].date).toBe("2027-01-01");
    const two = bulkRows(2, ctx, five);
    expect(two.map((r) => r.key)).toEqual(five.slice(0, 2).map((r) => r.key));
  });

  it("work with a client that has one platform, and with none", () => {
    expect(bulkRows(2, { startDate: "2026-12-21", platforms: ["LinkedIn"] }).map((r) => r.platform)).toEqual(["LinkedIn", "LinkedIn"]);
    expect(bulkRows(1, { startDate: "2026-12-21", platforms: [] })[0].platform).toBe("");
  });
});

describe("what each post is asked", () => {
  it("names the theme, its place in the set and a different angle for each, so the posts do not repeat each other", () => {
    const asks = [0, 1, 2, 3].map((i) => topicFor("Our new visibility guide", i, 4));
    for (const [i, ask] of asks.entries()) {
      expect(ask).toContain("Our new visibility guide");
      expect(ask).toContain(`post ${i + 1} of 4`);
    }
    expect(new Set(asks).size).toBe(4);
  });

  it("asks a single post for the theme alone", () => {
    expect(topicFor("Our new visibility guide", 0, 1)).toBe("Our new visibility guide");
  });
});

describe("times", () => {
  it("are the time each platform's posts use most, with the overall time for a platform with none", () => {
    const t = timesByPlatform([
      { platform: "Instagram", posting_time: "18:00" }, { platform: "instagram", posting_time: "6:00 PM" },
      { platform: "LinkedIn", posting_time: "09:00" }, { platform: "LinkedIn", posting_time: "09:00" }, { platform: null, posting_time: "09:00" },
    ]);
    expect(t.byPlatform.instagram).toBe("18:00");
    expect(t.byPlatform.linkedin).toBe("09:00");
    expect(t.byPlatform.tiktok).toBeUndefined();
    expect(t.overall).toBe("09:00");
  });
});

describe("design references", () => {
  it("accept pictures and videos, with a plain reason for anything else", () => {
    expect(referenceProblem({ name: "a.png", type: "image/png", size: 1000 })).toBeNull();
    expect(referenceProblem({ name: "a.jpg", type: "image/jpeg", size: 1000 })).toBeNull();
    expect(referenceProblem({ name: "a.webp", type: "image/webp", size: 1000 })).toBeNull();
    expect(referenceProblem({ name: "clip.mp4", type: "video/mp4", size: 50 * 1024 * 1024 })).toBeNull();
    expect(referenceProblem({ name: "notes.pdf", type: "application/pdf", size: 10 })).toBe("notes.pdf is not a picture or a video.");
    expect(referenceProblem({ name: "big.png", type: "image/png", size: 6 * 1024 * 1024 })).toBe("big.png is over 5 MB. Use a smaller picture.");
    expect(referenceProblem({ name: "huge.mov", type: "video/quicktime", size: 300 * 1024 * 1024 })).toBe("huge.mov is over 200 MB. Use a shorter clip.");
    expect(MAX_REFERENCES).toBe(6);
  });

  it("are stored under the client in the design references folder, one folder for the set, with a safe name", () => {
    expect(referencePath("c1", "set-9", { name: "My Shot (1).PNG", size: 12, lastModified: 5 })).toBe("c1/post-references/set-9/5-12-My-Shot--1-.PNG");
  });
});

describe("a calendar row", () => {
  const base = { id: "id-1", clientId: "c1", date: "2026-12-21", time: "18:00", theme: "Visibility guide", userId: "me" };

  it("holds the exact copy exactly as written, never a rewrite, on the chosen format", () => {
    const copy = "Line one.\n\nLine two with   spaces & an emoji 🎯";
    const row = calendarRowOf({ ...base, row: { platform: "LinkedIn", format: "Carousel", copy }, written: null, referencePaths: [] });
    expect(row.copy).toBe(copy);
    expect(row.format).toBe("Carousel");
    expect(row.platform).toBe("LinkedIn");
    expect(row.post_date).toBe("2026-12-21");
    expect(row.posting_time).toBe("18:00");
    expect(row.source).toBe("ad_hoc");
    expect(row.reasons).toEqual([{ type: "idea", label: "Visibility guide" }]);
    expect(row.raw.exact_copy).toBe(true);
  });

  it("makes an exact-copy post on the best-fit format an image, since nothing else would choose", () => {
    expect(calendarRowOf({ ...base, row: { platform: "LinkedIn", format: "auto", copy: "Words" }, written: null, referencePaths: [] }).format).toBe("Image");
  });

  it("takes a written post's copy, pillar and hashtags from what the writer returned", () => {
    const written = { platform: "Instagram", format: "Reel", pillar: "Education", caption_angle: "Captains pay last.", concept: "A concept", hashtags: "#a #b", CTA: "Read it", visual_direction: "A boat" };
    const row = calendarRowOf({ ...base, row: { platform: "Instagram", format: "auto", copy: "" }, written, referencePaths: [] });
    expect(row.copy).toBe("Captains pay last.");
    expect(row.pillar).toBe("Education");
    expect(row.hashtags).toEqual(["#a", "#b"]);
    expect(row.cta).toBe("Read it");
    expect(row.format).toBe("Reel");
    expect(row.raw.exact_copy).toBeUndefined();
  });

  it("keeps the references the design step reads, on the post itself", () => {
    const row = calendarRowOf({ ...base, row: { platform: "LinkedIn", format: "Image", copy: "x" }, written: null, referencePaths: ["c1/post-references/s/a.png"] });
    expect(row.raw.reference_paths).toEqual(["c1/post-references/s/a.png"]);
    expect(calendarRowOf({ ...base, row: { platform: "LinkedIn", format: "Image", copy: "x" }, written: null, referencePaths: [] }).raw.reference_paths).toBeUndefined();
  });
});

describe("mapLimit", () => {
  it("runs at most the limit at once and keeps the answers in order", async () => {
    let live = 0, peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live--; return n * 2; });
    expect(out).toEqual([2, 4, 6, 8, 10, 12]);
    expect(peak).toBe(2);
  });
});
