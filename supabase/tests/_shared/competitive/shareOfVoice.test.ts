import { describe, expect, it } from "vitest";
import { shareOfVoice } from "../../../functions/_shared/competitive/shareOfVoice";
import { rateNumber } from "../../../functions/_shared/competitive/rateFormat";
import { copyPictures, postsShown } from "../../../functions/_shared/competitive/reportPictures";

describe("share of voice", () => {
  it("is the client's posts among every company's", () => {
    expect(shareOfVoice(10, [20, 10])).toBe(0.25);
    expect(shareOfVoice(0, [5])).toBe(0);
  });
  it("is no figure when no competitor posted, never 100% (EPIC Studios, November)", () => {
    expect(shareOfVoice(28, [0, 0, 0])).toBeNull();
    expect(shareOfVoice(28, [])).toBeNull();
    expect(shareOfVoice(undefined, [3])).toBeNull();
  });
});

describe("the rate beside a label that names its unit", () => {
  it("is the figure alone", () => {
    expect(rateNumber(0.0018, "followers")).toBe("1.8");
    expect(rateNumber(0.0123, "impressions")).toBe("1.23%");
  });
});

describe("a new report's pictures", () => {
  const post = (n: number) => ({ url: `https://www.facebook.com/p/${n}`, image: `https://scontent.xx.fbcdn.net/${n}.jpg`, media_type: "image" });
  it("are asked for once each, 40 to a call, and a refused call stops nothing", async () => {
    const posts = Array.from({ length: 50 }, (_, i) => post(i));
    const shown = postsShown({ aggregates: { companies: [{ top_posts: posts.slice(0, 30), by_channel: { facebook: { top_posts: posts } } }, { top_posts: null }] } });
    expect(shown).toHaveLength(50);
    expect(shown[0]).toEqual(post(0));
    const calls: number[] = [];
    await copyPictures(shown, async (body) => { calls.push((body as { posts: unknown[] }).posts.length); return { ok: false, status: 500, data: null, text: "no" }; });
    expect(calls).toEqual([40, 10]);
  });
  it("are none for a report with no companies", () => { expect(postsShown({})).toEqual([]); expect(postsShown(null)).toEqual([]); });
});
