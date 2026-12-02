// @vitest-environment node
// A person's pieces get different images (2 Dec 2026: "identical across all
// suggestions"). The image job sends each piece's own point and why it matters
// now, and a layout taken in turn along the person's plan as the calendar's
// variant angle, moving on for a new image of the same piece. The person's own
// look stays the design language (generate-post-image, personLook.ts).
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import type { CallEnv, callFunction, CallResult } from "../../functions/_shared/invoke.ts";
import { LAYOUTS, layoutFor, runTlImage } from "../../functions/thought-leadership-jobs/imageJob.ts";
import { IMAGE_BUCKET } from "../../functions/thought-leadership/common.ts";

const NOW = new Date("2026-11-30T09:00:00.000Z");
const DATA_URL = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]).toString("base64")}`;
const ENV: CallEnv = { url: "https://project.test", serviceKey: "k", secret: "s", actAs: null };

const piece = (id: string, planned_for: string, extra: Record<string, unknown> = {}) => ({
  id, person_id: "p1", client_id: "c1", kind: "post", status: "draft", topic: "Agency model", angle: `Point of ${id}`, why_now: `Budgets of ${id}`, title: null,
  hook: `Hook of ${id}.`, body: "Body.", sections: null, hashtags: [], image_path: null, image_source: "pending", current_version_id: null, approved_version_id: null,
  planned_for, ...extra,
});

function seed(pieces: Array<Record<string, unknown>>) {
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
    tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", archived_at: null, user_id: null, created_by: "u1", look: null }],
    tl_pieces: pieces,
    tl_piece_versions: [],
    scheduled_jobs: [],
  }, { files: { [IMAGE_BUCKET]: [] }, rpc: { user_can_access_client: () => true } });
}

const job = (pieceId: string): ScheduledJob => ({
  id: `job-${pieceId}`, kind: "tl_image", client_id: "c1", schedule_id: null, occurrence: null, priority: 45, stagger_seconds: 0, status: "running", phase: null,
  report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
  payload: { piece_id: pieceId, person_id: "p1", requested_by: "u1", requested_by_staff: true }, created_at: NOW.toISOString(), started_at: null, finished_at: null,
});

async function sent(pieces: Array<Record<string, unknown>>, pieceId: string): Promise<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = [];
  const call = (async (_name: string, body: unknown) => {
    bodies.push(body as Record<string, unknown>);
    return { ok: true, status: 200, data: { image_url: DATA_URL }, text: "" } as CallResult;
  }) as typeof callFunction;
  await runTlImage(seed(pieces).db, job(pieceId), { call, env: ENV, now: () => NOW });
  expect(bodies).toHaveLength(1);
  return bodies[0];
}

describe("a person's piece image", () => {
  const plan = ["2026-12-03", "2026-12-08", "2026-12-10", "2026-12-15", "2026-12-17", "2026-12-22"].map((d, i) => piece(`piece-${i}`, d));

  it("sends the piece's own point and why it matters now", async () => {
    const body = await sent(plan, "piece-2");
    expect(String(body.prompt)).toContain("Its point: Point of piece-2.");
    expect(String(body.prompt)).toContain("Why it matters now: Budgets of piece-2.");
    expect(body).toMatchObject({ person_id: "p1", post: { copy: expect.stringContaining("Hook of piece-2.") } });
  });

  it("gives each piece of the plan its own layout", async () => {
    const layouts: string[] = [];
    for (const p of plan) layouts.push(String((await sent(plan, String(p.id))).variant_angle));
    expect(new Set(layouts).size).toBe(plan.length);
    for (const l of layouts) expect(LAYOUTS).toContain(l);
  });

  it("leaves discarded pieces out of the count, so neighbours still differ", async () => {
    const pieces = [plan[0], piece("gone", "2026-12-05", { status: "discarded" }), plan[1]];
    expect((await sent(pieces, "piece-1")).variant_angle).toBe(layoutFor(1, 0));
    expect((await sent(pieces, "piece-0")).variant_angle).toBe(layoutFor(0, 0));
  });

  it("moves on to another layout for a new image of the same piece", async () => {
    const first = (await sent([piece("piece-0", "2026-12-03")], "piece-0")).variant_angle;
    const again = (await sent([piece("piece-0", "2026-12-03", { image_path: "c1/tl/piece-0-1.png" })], "piece-0")).variant_angle;
    expect(again).not.toBe(first);
  });
});
