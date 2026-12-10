// The posts a monthly report ranks, read from what the report stored: the overall list (top 10 by engagement),
// each network's top 5 by engagement and each network's top 5 by impressions, each post once.
// The report page, the facts and the text check all read through here, so a network's best post by impressions
// (Pay The Pyper, Nov 2026: a Facebook video, 266 impressions, no engagements) is never left out of a ranking.
// Older reports stored only some of the lists and read as before.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored report JSON
type Any = any;

const lists = (byNetwork: unknown): Any[][] =>
  Object.values((byNetwork && typeof byNetwork === "object" ? byNetwork : {}) as Record<string, unknown>).map((l) => (Array.isArray(l) ? l : []));

export function reportTopPosts(sprout: Any): Any[] {
  const seen = new Set<string>();
  const out: Any[] = [];
  const all = [Array.isArray(sprout?.top_posts) ? sprout.top_posts : [], ...lists(sprout?.top_posts_by_platform), ...lists(sprout?.top_posts_by_platform_impressions)];
  for (const post of all.flat()) {
    if (!post) continue;
    const key = post.permalink || post.url;
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(post);
  }
  return out;
}
