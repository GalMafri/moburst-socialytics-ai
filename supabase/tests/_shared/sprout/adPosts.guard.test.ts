// BetterBee, Nov 2026: the report counted 15 Facebook posts where Sprout's export has 9. The other 6 were ad creatives
// (post_type FACEBOOK_AD) that Sprout's analytics/posts lists beside a page's posts. Every reader of that endpoint
// must ask for post_type and drop ad creatives through sprout/postTypes.ts, or be listed here with the reason it may not.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isAdPost, publishedPosts } from "../../../functions/_shared/sprout/postTypes";

const ROOT = "supabase/functions";
/** Files that call analytics/posts and may keep ad creatives, with why. */
const EXEMPT: Record<string, string> = {
  "run-scheduled-jobs/fieldsCheck.ts": "probes whether Sprout still accepts the owned fields; counts nothing",
  "_shared/brand-references/accounts.ts": "shapes public posts like Sprout rows (comment only); reads no Sprout posts",
};
/** Readers whose rows reach the rule through a shared reader rather than an import of their own. */
const VIA: Record<string, string> = {
  "_shared/brand-references/discover.ts": "_shared/brand-references/candidates.ts",
  "_shared/pipelines/social/providers.ts": "_shared/pipelines/social/nodes.ts",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("ad creatives in Sprout's posts", () => {
  it("are told apart by Sprout's post types", () => {
    expect(isAdPost({ post_type: "FACEBOOK_AD" })).toBe(true);
    expect(isAdPost({ post_type: "FB_INSTAGRAM_AD_POST" })).toBe(true);
    expect(isAdPost({ post_type: "TIKTOK_AD" })).toBe(true);
    expect(isAdPost({ post_type: "FACEBOOK_REEL" })).toBe(false);
    expect(isAdPost({})).toBe(false);
    expect(publishedPosts([{ post_type: "FACEBOOK_POST" }, { post_type: "FACEBOOK_AD" }])).toEqual([{ post_type: "FACEBOOK_POST" }]);
  });

  it("are dropped by every reader of analytics/posts", () => {
    const readers = files(ROOT).filter((p) => /analytics\/posts/.test(readFileSync(p, "utf8")) && !p.includes("/_shared/sprout/postTypes.ts")).map((p) => p.slice(ROOT.length + 1));
    expect(readers.length).toBeGreaterThan(3);
    for (const r of readers) {
      if (EXEMPT[r]) continue;
      const file = VIA[r] ?? r;
      const src = readFileSync(join(ROOT, file), "utf8");
      expect(/postTypes\.ts"/.test(src) && /\b(publishedPosts|isAdPost)\(/.test(src), `${r} reads Sprout posts without dropping ad creatives (sprout/postTypes.ts)`).toBe(true);
      const own = readFileSync(join(ROOT, r), "utf8");
      if (/fields:\s*\[/.test(own) && !/FIELDS/.test(own.match(/fields:\s*[^,\]]+/)?.[0] ?? "")) {
        for (const m of own.matchAll(/fields:\s*\[([^\]]*)\]/g)) expect(m[1], `${r} asks Sprout for posts without post_type`).toContain('"post_type"');
      }
    }
  });
});
