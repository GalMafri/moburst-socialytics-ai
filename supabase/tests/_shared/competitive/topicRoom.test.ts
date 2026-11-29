// @vitest-environment node
// 29 Nov 2026: the topic pass asked for at most 2,000 tokens, and the answers of
// three of the first fifteen feeds built from the public reads (eight topics
// with their post links) were cut off mid-JSON, read as "no answer", retried
// and failed the same way. The pass now asks for room for its whole answer.
import { describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../support/lifecycleFakeDb";

const sent: Array<Record<string, unknown>> = [];
vi.mock("../../../functions/_shared/anthropic", () => ({
  anthropicFetch: vi.fn(async (_ctx: unknown, _path: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ content: [{ text: '{"topics":[]}' }] }));
  }),
}));
vi.mock("../../../functions/_shared/paid/index", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/paid/index")>()),
  hasKey: vi.fn(async () => true),
}));
vi.mock("../../../functions/_shared/competitive/ownedSource", () => ({
  collectOwnedCompetitive: vi.fn(async () => ({ profiles: [], coverage: "not_connected", metrics: null, posts: [] })),
  mergeOwnedCompetitivePosts: vi.fn((posts: unknown[]) => posts),
}));

const { refreshCompetitorFeed, TOPIC_MAX_TOKENS } = await import("../../../functions/_shared/competitive/refreshFeed");

describe("the topic pass", () => {
  it("asks for room for eight topics with their links", async () => {
    const d = fakeDb({
      clients: [{ id: "c", name: "Olo", harvested_design_references: [] }],
      competitor_sets: [{ id: "s", client_id: "c", status: "confirmed", rivaliq_landscape_id: null }],
      competitors: [{ id: "k", name: "Toast" }],
      social_profiles: [{ id: "p", client_id: "c", competitor_id: "k", platform: "instagram", handle: "t", followers: 1, active: true, confirmed: true }],
      social_posts: ["a", "b"].map((k) => ({ id: k, profile_id: "p", platform: "instagram", post_key: k, published_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), url: `https://x/${k}`, text: k, format: "image", paid: null, media_url: null })),
      social_post_metrics: [], scheduled_jobs: [], rivaliq_snapshots: [], competitive_alerts: [], client_lifecycle_steps: [],
    });
    await refreshCompetitorFeed(d, "c", { rivaliqKey: undefined, secret: null, by: { actor: "schedule" } });
    expect(TOPIC_MAX_TOKENS).toBeGreaterThanOrEqual(4000);
    expect(sent.at(-1)?.max_tokens).toBe(TOPIC_MAX_TOKENS);
  });
});
