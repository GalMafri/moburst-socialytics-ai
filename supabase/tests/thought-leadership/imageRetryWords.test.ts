// @vitest-environment node
// Hypothesis: when generate-post-image gives no image, tl_image re-queues itself (up to max_attempts) with only the base
// payload. Each attempt runs wordsFor() again, so the paid Claude call that writes the image's words (tl.image.line)
// is made again on every attempt for one press of New image.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { runTlImage } from "../../functions/thought-leadership-jobs/imageJob.ts";

const NOW = new Date("2026-12-08T09:00:00.000Z");

describe("tl_image retries", () => {
  it("asks the model for the image's words once for one press, however many times generate-post-image is retried", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", archived_at: null, user_id: null, created_by: "u1" }],
      tl_pieces: [{
        id: "piece-1", person_id: "p1", client_id: "c1", kind: "post", status: "draft", topic: "Incident response", angle: "Response time tells you more than alert counts",
        title: null, hook: "I stopped trusting alert counts because timing each response told me far more than any dashboard ever did.", body: "Body.", sections: null,
        hashtags: [], image_path: null, image_source: "pending", current_version_id: null, approved_version_id: null, claim_job_id: null,
      }],
      tl_piece_versions: [],
      scheduled_jobs: [{ id: "job-img", kind: "tl_image", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "p1" } }],
    }, { rpc: { user_can_access_client: () => true } });
    let lineCalls = 0;
    const ask = async (cost: { feature: string }) => { if (cost.feature === "tl.image.line") lineCalls++; return { text: '{"line":"Time every response"}', stopReason: "end_turn", raw: null }; };
    const call = (async () => ({ ok: false, status: 500, data: { error: "busy" }, text: "busy" })) as never;
    // The worker hands a queued outcome's payload to the next attempt.
    let payload: Record<string, unknown> = { piece_id: "piece-1", person_id: "p1", requested_by: "u1", requested_by_staff: true };
    for (const attempts of [1, 2, 3]) {
      const job = { id: "job-img", kind: "tl_image", client_id: "c1", payload, attempts, max_attempts: 3, status: "running" } as never;
      const out = await runTlImage(m.db, job, { call, env: { fetchImpl: undefined } as never, now: () => NOW, ask: ask as never });
      if (out.payload) payload = out.payload;
    }
    expect(lineCalls).toBe(1);
  });
});
