import { describe, expect, it } from "vitest";
import { competitiveFigureWords, followersSplit, PUBLIC_ENGAGEMENT_LABEL } from "@/lib/rateLabels";

// QA 10 Dec 2026 (Pay The Pyper, November): the competitive section showed "Followers 36" where Sprout shows 30.
// Both are right: the 36 counts the client's TikTok (6) too. Staff and admins now see which networks make the
// total and that engagements are public ones; a client sees the screen as before (Lital, 10 Dec 2026).
describe("the followers total of a competitive report", () => {
  const byNetwork = {
    instagram: { followers: { current: 21 } },
    facebook: { followers: { current: 9 } },
    tiktok: { followers: { current: 6 } },
    linkedin: { followers: { current: 140 } },
    youtube: { followers: { current: 0 } },
  };
  const name = (k: string) => ({ instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" } as Record<string, string>)[k] ?? k;

  it("names the networks it adds up, LinkedIn and empty networks left out", () => {
    expect(followersSplit(byNetwork, name)).toBe("Instagram 21 · Facebook 9 · TikTok 6");
    expect(followersSplit({}, name)).toBe("");
    expect(followersSplit(undefined, name)).toBe("");
  });

  it("is shown that way, with public engagement, to staff on a report from public profiles", () => {
    expect(competitiveFigureWords({ staff: true, byFollowers: true, byNetwork, name })).toEqual({
      followersSub: "Instagram 21 · Facebook 9 · TikTok 6", engagement: PUBLIC_ENGAGEMENT_LABEL, avgEngagement: "Avg public engagement",
    });
  });

  it("and never to a client user, nor on an older report", () => {
    const before = { followersSub: "Tracked networks · excluding LinkedIn", engagement: "Engagement", avgEngagement: "Avg engagement" };
    expect(competitiveFigureWords({ staff: false, byFollowers: true, byNetwork, name })).toEqual(before);
    expect(competitiveFigureWords({ staff: true, byFollowers: false, byNetwork, name })).toEqual(before);
  });
});
