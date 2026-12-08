// @vitest-environment node
// Hypothesis: a plan's drafts run as a chain (each scheduled draft queues the next from `after`). When the next piece
// already has an open draft job (someone pressed Draft on it), queueJob answers { queued: false } (23505) and draftNext
// ignores it, so the rest of `after` is lost: those ideas are never drafted.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { runTlDraft } from "../../functions/thought-leadership-jobs/draft/draftJob.ts";

const NOW = new Date("2026-12-08T09:00:00.000Z");
const piece = (id: string, planned_for: string) => ({
  id, person_id: "p1", client_id: "c1", kind: "post", status: "idea", status_before_claim: null, planned_for, date_passed: false, topic: "Incident response",
  angle: "Response time tells you more than alert counts", why_now: null, proof_kind: "opinion", proof_id: null, own_post_id: null, proof_snapshot: null,
  title: null, hook: null, body: null, sections: null, hashtags: [], image_path: null, image_source: null, current_version_id: null, approved_version_id: null,
  claim_job_id: null, claimed_at: null, check: null, drafted_by: null, created_at: "2026-12-01T00:00:00Z",
});
const job = (payload: Record<string, unknown>) => ({
  id: "job-1", kind: "tl_draft", client_id: "c1", schedule_id: null, occurrence: null, priority: 45, stagger_seconds: 0, status: "running", phase: null, report_id: null,
  attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null, created_at: NOW.toISOString(), started_at: null, finished_at: null,
  payload: { piece_id: "piece-1", person_id: "p1", scheduled: true, ...payload },
}) as never;

describe("draft chain", () => {
  it("still drafts piece-3 when piece-2 already has an open draft job of its own", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", status: "ready", archived_at: null, auto_draft: true, voice: null, preferences: {}, topics: [] }],
      tl_person_posts: [], tl_proof: [], tl_piece_versions: [],
      tl_pieces: [piece("piece-1", "2026-12-09"), piece("piece-2", "2026-12-11"), piece("piece-3", "2026-12-15")],
      scheduled_jobs: [
        { id: "job-1", kind: "tl_draft", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "p1" } },
        // someone pressed Draft on piece-2 meanwhile
        { id: "job-manual", kind: "tl_draft", client_id: "c1", status: "queued", payload: { piece_id: "piece-2", person_id: "p1" } },
      ],
    });
    const reply = JSON.stringify({ hook: "I stopped trusting alert counts.", body: "Timing each response told me more than any dashboard.", hashtags: [] });
    const pass = JSON.stringify({ new_view: true, sounds_like: true, notes: [] });
    let n = 0;
    const ask = async () => ({ text: n++ % 2 === 0 ? reply : pass, stopReason: "end_turn", raw: null });
    const j = job({ after: ["piece-2", "piece-3"] }) as { payload: Record<string, unknown>; attempts: number };
    const company = { brand: "Acme", preferences: [], social: null, briefTone: "Calm", notes: undefined };
    for (let i = 0; i < 20; i++) {
      const o = await runTlDraft(m.db, j as never, { now: () => NOW, ask: ask as never, loadVoice: async () => company as never });
      if (o.payload !== undefined) j.payload = o.payload ?? {};
      if (o.status !== "queued") break;
      j.attempts = 1;
    }
    expect(m.rows("tl_pieces").find((p) => p.id === "piece-1")!.status).toBe("draft");
    const queuedFor = m.rows("scheduled_jobs").filter((r) => r.kind === "tl_draft").map((r) => (r.payload as Record<string, unknown>).piece_id);
    // piece-3 must still be reachable by a queued draft job (carried by whichever job continues the chain)
    expect(queuedFor).toContain("piece-3");
  });

  it("goes on past two busy pieces in a row", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", status: "ready", archived_at: null, auto_draft: true, voice: null, preferences: {}, topics: [] }],
      tl_person_posts: [], tl_proof: [], tl_piece_versions: [],
      tl_pieces: [piece("piece-1", "2026-12-09"), piece("piece-2", "2026-12-11"), piece("piece-3", "2026-12-15"), piece("piece-4", "2026-12-17")],
      scheduled_jobs: [
        { id: "job-1", kind: "tl_draft", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "p1" } },
        { id: "job-m2", kind: "tl_draft", client_id: "c1", status: "queued", payload: { piece_id: "piece-2", person_id: "p1" } },
        { id: "job-m3", kind: "tl_draft", client_id: "c1", status: "running", payload: { piece_id: "piece-3", person_id: "p1" } },
      ],
    });
    const reply = JSON.stringify({ hook: "I stopped trusting alert counts.", body: "Timing each response told me more than any dashboard.", hashtags: [] });
    const pass = JSON.stringify({ new_view: true, sounds_like: true, notes: [] });
    let n = 0;
    const ask = async () => ({ text: n++ % 2 === 0 ? reply : pass, stopReason: "end_turn", raw: null });
    const j = job({ after: ["piece-2", "piece-3", "piece-4"] }) as { payload: Record<string, unknown>; attempts: number };
    const company = { brand: "Acme", preferences: [], social: null, briefTone: "Calm", notes: undefined };
    for (let i = 0; i < 20; i++) {
      const o = await runTlDraft(m.db, j as never, { now: () => NOW, ask: ask as never, loadVoice: async () => company as never });
      if (o.payload !== undefined) j.payload = o.payload ?? {};
      if (o.status !== "queued") break;
      j.attempts = 1;
    }
    const chained = m.rows("scheduled_jobs").filter((r) => r.id !== "job-1" && r.id !== "job-m2" && r.id !== "job-m3").map((r) => (r.payload as Record<string, unknown>).piece_id);
    expect(chained).toEqual(["piece-4"]);
  });

  it("carries the plan on when a draft throws on its last attempt", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", status: "ready", archived_at: null, auto_draft: true, voice: null, preferences: {}, topics: [] }],
      tl_person_posts: [], tl_proof: [], tl_piece_versions: [],
      tl_pieces: [piece("piece-1", "2026-12-09"), piece("piece-2", "2026-12-11")],
      scheduled_jobs: [{ id: "job-1", kind: "tl_draft", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "p1" } }],
    });
    const j = job({ after: ["piece-2"] }) as { payload: Record<string, unknown>; attempts: number; max_attempts: number };
    j.attempts = j.max_attempts;
    const broken = { ...m.db, from: (t: string) => { if (t === "tl_pieces") throw new Error("the database is down"); return m.db.from(t); } };
    await expect(runTlDraft(broken as never, j as never, { now: () => NOW, ask: (async () => ({ text: "{}", stopReason: "end_turn", raw: null })) as never, loadVoice: async () => ({}) as never })).rejects.toThrow();
    expect(m.rows("scheduled_jobs").map((r) => (r.payload as Record<string, unknown>).piece_id)).toContain("piece-2");
  });
});
