import { describe, expect, it } from "vitest";
import { asSproutRow, publicFingerprint, readPublicPosts, referenceAccounts } from "../../../functions/_shared/brand-references/accounts";
import { referenceFingerprint } from "../../../functions/_shared/brand-references/candidates";
import { sproutCandidates } from "../../../functions/_shared/brand-references/candidates";
import { allowedMediaUrl } from "../../../functions/_shared/brand-references/mediaFetch";
import { fakeDb } from "../../support/lifecycleFakeDb";

const own = (id: string, platform: string, over: Record<string, unknown> = {}) => ({ id, client_id: "c1", competitor_id: null, platform, active: true, confirmed: true, ...over });

describe("whose posts a client's references are read from", () => {
  it("reads Sprout first, with the same fingerprint as before", async () => {
    const db = fakeDb({ sprout_profiles: [{ client_id: "c1", sprout_profile_id: 7, network_type: "fb_instagram_account", is_active: true }], social_profiles: [own("sp1", "instagram")] });
    const a = await referenceAccounts(db, "c1", "1676448");
    expect(a).toMatchObject({ kind: "sprout", ids: ["7"], fingerprint: referenceFingerprint(["7"], "1676448") });
  });

  // EPIC Studios and Parure, 29 Nov 2026: no Sprout accounts, so the weekly refresh never ran for them.
  it("reads a client with no Sprout accounts from its own confirmed public profiles", async () => {
    const db = fakeDb({ sprout_profiles: [], social_profiles: [
      own("sp-ig", "instagram"), own("sp-tt", "tiktok"), own("sp-rival", "instagram", { competitor_id: "r1" }),
      own("sp-new", "facebook", { confirmed: false }), own("sp-old", "linkedin", { active: false }),
    ] });
    const a = await referenceAccounts(db, "c1");
    expect(a).toEqual({ kind: "public", ids: ["sp-ig", "sp-tt"], customer: "public", fingerprint: "public:sp-ig,sp-tt",
      profiles: [{ id: "sp-ig", network: "INSTAGRAM" }, { id: "sp-tt", network: "TIKTOK" }] });
    expect(publicFingerprint(["b", "a"])).toBe("public:a,b");
  });

  it("has none when there are no accounts of either kind", async () => {
    expect(await referenceAccounts(fakeDb({ sprout_profiles: [], social_profiles: [] }), "c1")).toBeNull();
  });
});

describe("a public post as a Sprout row", () => {
  const post = (over: Record<string, unknown> = {}) => ({
    profile_id: "sp-ig", platform: "instagram", post_key: "abc", published_at: "2026-11-20T10:00:00Z", url: "https://www.instagram.com/p/abc/",
    text: "Hello", format: "image", paid: false, media_url: "https://scontent.cdninstagram.com/abc.jpg", ...over,
  });

  it("makes stills and carousels candidates, and leaves out videos, reels, text and paid posts", () => {
    const rows = [post(), post({ post_key: "car", format: "carousel", media_url: "https://scontent.cdninstagram.com/car.jpg" }),
      post({ post_key: "v", format: "video" }), post({ post_key: "r", format: "reel" }), post({ post_key: "t", format: "text", media_url: null }),
      post({ post_key: "ad", paid: true, media_url: "https://scontent.cdninstagram.com/ad.jpg" })].map(asSproutRow);
    const found = sproutCandidates(rows, ["sp-ig"]);
    expect(found.map((c) => c.source_post_id).sort()).toEqual(["instagram:abc", "instagram:car"]);
    expect(found[0]).toMatchObject({ network: "INSTAGRAM", platform: "Instagram", profile_id: "sp-ig", source_url: expect.stringContaining("instagram.com/p/") });
  });

  it("reads the window's posts, newest first", async () => {
    const db = fakeDb({ social_posts: [post({ post_key: "a", published_at: "2026-11-01T10:00:00Z" }), post({ post_key: "b", published_at: "2026-11-20T10:00:00Z" }),
      post({ post_key: "old", published_at: "2026-06-01T10:00:00Z" }), post({ post_key: "other", profile_id: "sp-x" })] });
    const rows = await readPublicPosts(db, ["sp-ig"], new Date("2026-10-01T00:00:00Z"), new Date("2026-11-29T00:00:00Z"));
    expect(rows.map((r) => r.guid)).toEqual(["instagram:b", "instagram:a"]);
  });

  it("can read TikTok images", () => {
    expect(() => allowedMediaUrl("https://p16-common-sign.tiktokcdn-eu.com/obj/abc.jpeg")).not.toThrow();
    expect(() => allowedMediaUrl("https://tiktokcdn-eu.com.evil.example/abc.jpeg")).toThrow();
  });
});
