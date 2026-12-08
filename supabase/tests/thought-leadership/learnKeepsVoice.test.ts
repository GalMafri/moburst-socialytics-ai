// @vitest-environment node
// Hypothesis: a thin-history person who already has a provisional voice is read again; the provisional voice call
// fails on every attempt (learningFailed skips it, voice: null), and finish() then writes voice = null over the voice
// they already had, so drafts fall back to the company's voice for a transient model failure.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { runTlLearn } from "../../functions/thought-leadership-jobs/learn/learnJob.ts";

const NOW = new Date("2026-12-08T09:00:00.000Z");
const DAY = 86_400_000;
const OLD_VOICE = {
  built_at: "2026-12-01T00:00:00.000Z", post_count: 3, provisional: true,
  platforms: { LinkedIn: { summary: "Provisional, from 3 posts and their profile: plain and direct." } }, examples: { LinkedIn: [] },
};
const posts = Array.from({ length: 3 }, (_, i) => ({
  id: `post-${i + 1}`, person_id: "p1", client_id: "c1", key: `urn:${i}`, published_at: new Date(NOW.getTime() - (10 + i * 7) * DAY).toISOString(), url: null,
  text: `Post number ${i + 1}: what I learned running security for a growing team.`, format: "text", reactions: 10, comments: 1, reposts: 0, angle: `Angle ${i}`, topic: "Security",
}));

describe("learn", () => {
  it("keeps the person's earlier provisional voice when the new provisional voice call fails", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true, content_pillars: [] }],
      tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", headline: "CISO", about: "Runs security.", role: "CISO", expertise: "Security", status: "reading", archived_at: null,
        auto_draft: true, voice: OLD_VOICE, topics: [{ name: "Zero trust", state: "learned" }], look: null, preferences: {}, last_good_read_at: "2026-12-01T00:00:00.000Z", performance: null }],
      tl_person_posts: posts, tl_pieces: [{ id: "x", person_id: "p1", client_id: "c1", status: "draft" }],
    }, { files: { "design-references": [] } });
    const ask = async (cost: { feature: string }) => ({
      text: cost.feature === "tl.topics" ? JSON.stringify({ topics: [{ name: "Zero trust", why: "x" }, { name: "Hiring", why: "y" }, { name: "AI risk", why: "z" }, { name: "Boards", why: "w" }] })
        : cost.feature === "tl.voice" ? "not json" : cost.feature === "tl.look" ? JSON.stringify({ images: [], style: {} }) : "{}",
      stopReason: "end_turn", raw: null,
    });
    let j = {
      id: "job-1", kind: "tl_learn", client_id: "c1", schedule_id: null, occurrence: null, priority: 40, stagger_seconds: 0, status: "running", phase: null, report_id: null,
      attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null, created_at: NOW.toISOString(), started_at: null, finished_at: null,
      payload: { person_id: "p1", requested_by: "u1", requested_by_staff: true },
    } as never as { payload: Record<string, unknown>; attempts: number };
    for (let i = 0; i < 30; i++) {
      const o = await runTlLearn(m.db, j as never, { now: () => NOW, ask: ask as never, storage: m.db.storage });
      if (o.status !== "queued") break;
      j = { ...(j as object), payload: o.payload ?? j.payload, attempts: o.resetAttempts ? 1 : j.attempts + 1 } as never;
    }
    expect(m.rows("tl_people")[0].status).toBe("ready");
    expect(m.rows("tl_people")[0].voice).toEqual(OLD_VOICE);
  });
});
