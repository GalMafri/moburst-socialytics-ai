// QA 2 Dec 2026, F2-01: the design action item counts the posts from today to Sunday and says so ("still to go
// this week"); beside it the This week tile counts Monday to Sunday. Live (Dec 2026) a week of 9 posts read
// "9 posts this week", "0 designed" and "3 posts this week have no design chosen yet".
import { describe, expect, it } from "vitest";
import { actionItems, contentWeek, type WeekPost } from "@/lib/clientOverview";
import { thisWeek } from "@/lib/weekWindow";

const post = (id: string, day: string): WeekPost => ({ id, post_key: `k${id}`, post_date: day, platform: "LinkedIn", source: "plan", copy: `copy ${id}` });

describe("F2-01 design action item and the This week tile", () => {
  it("does not say 'this week' for a count that leaves out the week's earlier days", () => {
    const week = thisWeek("UTC", new Date("2026-12-03T09:00:00Z")); // Thursday; week is Nov 30 to Dec 6
    const days = ["2026-11-30", "2026-11-30", "2026-12-01", "2026-12-01", "2026-12-02", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
    const content = contentWeek(days.map((d, i) => post(String(i), d)), [], week);
    expect([content.planned, content.designed]).toEqual([9, 0]); // the tile: "9 posts this week", "0 designed"
    const item = actionItems({ clientId: "c", viewer: { isClient: false }, week, content, openTopics: 0, endorsedTests: 0 }).find((a) => a.key === "design")!;
    const n = Number(/^(\d+)/.exec(item.text)![1]);
    const saysWholeWeek = /this week/.test(item.text) && !/(still to go|from today|rest of|left this week|coming days|still ahead)/i.test(item.text);
    // A sentence that says "this week" must count what the tile counts as this week: 9 posts, 0 designed.
    if (saysWholeWeek) expect(n).toBe(content.planned - content.designed);
    // Today (Thursday) to Sunday: 3 posts, worded for what it counts.
    expect(item.text).toBe("3 posts still to go this week have no design chosen yet.");
  });
});
