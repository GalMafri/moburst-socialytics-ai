import { describe, expect, it } from "vitest";
import { satelliteWeekPrompt } from "../../../functions/_shared/satellite/weekPrompt";
import type { WeekContext } from "../../../functions/_shared/calendar/weekPlan";

const CTX: WeekContext = {
  brand: "Pet News Daily",
  voiceBlock: "",
  pillars: [{ name: "Pet health" }],
  market: [],
  languages: ["Spanish"],
  monday: "2026-12-14",
  firstDate: "2026-12-14",
  rhythm: [
    { platform: "Instagram", perWeek: 2, days: [], time: null, average: 2, source: "setting" },
    { platform: "Facebook", perWeek: 2, days: [], time: null, average: 2, source: "setting" },
  ],
  evidence: [
    { id: "A1", kind: "article", text: "Why cats purr\nCats\nAn excerpt\nBody", link: "https://news.example.com/why-cats-purr/", date: "2026-12-08", metric: "sessions_14d", value: 40, articleId: 11, title: "Why cats purr" },
    { id: "A2", kind: "article", text: "Dog walks in winter\nDogs\nBody", link: "https://news.example.com/dog-walks/", date: "2026-12-07", metric: "sessions_14d", value: 12, articleId: 12, title: "Dog walks in winter" },
  ],
  avoid: ["Old article about fish"],
  competitiveBrief: "",
  existing: [],
  recent: [],
  thin: [],
  canFilm: false,
  hashtags: {},
};

describe("satelliteWeekPrompt", () => {
  it("asks for one post per article per platform, facts only from the article, in the site's language", () => {
    const prompt = satelliteWeekPrompt(CTX);
    // Each article by id with its link, so the CTA can carry it.
    expect(prompt).toContain("A1");
    expect(prompt).toContain("A2");
    expect(prompt).toContain("https://news.example.com/why-cats-purr/");
    expect(prompt).toContain("Write in: Spanish.");
    expect(prompt).toContain("- Instagram: 2 posts");
    expect(prompt).toMatch(/one post on each platform/i);
    expect(prompt).toMatch(/facts only from that article/i);
    expect(prompt).toContain('"format":"image|carousel"');
    expect(prompt).toContain('"reason_type":"article"');
    expect(prompt).toMatch(/never write "we", "our team", "I" or a personal story/i);
    expect(prompt).toMatch(/never name a staff member/i);
    expect(prompt).toMatch(/no medical, legal or financial promise/i);
    expect(prompt).toContain("Old article about fish");
  });

  it("never offers performance, competitor or trend as a reason", () => {
    const prompt = satelliteWeekPrompt(CTX);
    expect(prompt).not.toMatch(/performance|competitor|trend|seasonal/i);
  });

  it("asks for the articles' language when the site has none set", () => {
    expect(satelliteWeekPrompt({ ...CTX, languages: [] })).toContain("Write in the language the articles are written in.");
  });
});
