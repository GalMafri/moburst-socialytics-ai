// @vitest-environment node
// QA 2 Dec 2026, C3-04: the sent-post sweep (run-scheduled-jobs/sentPosts.ts) reads a profile's published posts
// with a page limit. It reads them newest first, so when the window holds more posts than the pages allow, the ones
// left out are the oldest, never a post just published.
import { expect, it } from "vitest";
import { listRecentPosts } from "../../../functions/_shared/sprout/posts";

it("the newest published post is read even when the window holds more than three pages", async () => {
  const total = 160; // post 0 is the oldest, post 159 the one just published
  const all = Array.from({ length: total }, (_, i) => ({ text: `post ${i}`, created_time: new Date(Date.UTC(2026, 10, 1) + i * 3_600_000).toISOString(), perma_link: `https://x/p/${i}`, customer_profile_id: 7 }));
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const ask = JSON.parse(String(init.body));
    const sorted = String(ask.sort?.[0] ?? "").endsWith(":asc") ? all : [...all].reverse();
    const page = sorted.slice((ask.page - 1) * ask.limit, ask.page * ask.limit);
    return new Response(JSON.stringify({ data: page, paging: { current_page: ask.page, total_pages: Math.ceil(total / ask.limit) } }), { status: 200 });
  }) as unknown as typeof fetch;
  const posts = await listRecentPosts(["7"], { since: new Date("2026-11-01"), until: new Date("2026-12-02"), customerId: "1", fetchImpl, token: async () => "***", sleep: async () => {} });
  expect(posts.map((p) => p.text)).toContain("post 159");
});
