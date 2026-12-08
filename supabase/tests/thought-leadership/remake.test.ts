// @vitest-environment node
// After the look upgrade learns a person's look again, their app-made images on open pieces are remade in it
// (thought-leadership-jobs/learn/remake.ts). Spec: docs/superpowers/specs/2026-12-08-tl-look-upgrade-design.md.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { queueRemakes, REMAKE_TAG } from "../../functions/thought-leadership-jobs/learn/remake.ts";

const NOW = new Date("2026-12-08T09:00:00.000Z");
const piece = (id: string, o: Record<string, unknown>) => ({
  id, person_id: "p1", client_id: "c1", kind: "post", status: "draft", image_source: "generated", image_path: `c1/${id}.png`, date_passed: false, planned_for: "2026-12-20", ...o,
});

function seed(pieces: Record<string, unknown>[], jobs: Record<string, unknown>[] = []) {
  return memDb({ tl_pieces: pieces, scheduled_jobs: jobs });
}

const PERSON = { id: "p1", client_id: "c1" };
const CARD = { version: 2, synthesis: { color_usage: "Navy" }, reference_paths: ["c1/people/p1/look-a.png", "c1/people/p1/look-b.png"] };

describe("queueRemakes", () => {
  it("remakes drafts and waiting pieces with a system image that are not past their date", async () => {
    const m = seed([
      piece("yes-draft", {}),
      piece("yes-waiting", { status: "waiting_approval", planned_for: null }),
      piece("today", { planned_for: "2026-12-08" }),
      piece("approved", { status: "approved" }),
      piece("published", { status: "published" }),
      piece("discarded", { status: "discarded" }),
      piece("idea", { status: "idea", image_source: "none", image_path: null }),
      piece("uploaded", { image_source: "uploaded" }),
      piece("passed", { date_passed: true }),
      piece("yesterday", { planned_for: "2026-12-07" }),
      piece("other", { person_id: "p2" }),
    ]);
    expect(await queueRemakes(m.db, PERSON, CARD, NOW)).toBe(3);
    const jobs = m.rows("scheduled_jobs");
    expect(jobs.map((j) => (j.payload as { piece_id: string }).piece_id).sort()).toEqual(["today", "yes-draft", "yes-waiting"]);
    for (const j of jobs) {
      expect(j).toMatchObject({ kind: "tl_image", client_id: "c1", status: "queued" });
      expect(String(j.dedupe_key)).toContain(`:${REMAKE_TAG}:`);
      expect(j.payload).toEqual({ piece_id: (j.payload as { piece_id: string }).piece_id, person_id: "p1", scheduled: true, upgrade: true });
    }
    const pending = m.rows("tl_pieces").filter((p) => p.image_source === "pending").map((p) => p.id).sort();
    expect(pending).toEqual(["today", "yes-draft", "yes-waiting"]);
    // The old image stays on the piece until the new one replaces it.
    expect(m.rows("tl_pieces").find((p) => p.id === "yes-draft")!.image_path).toBe("c1/yes-draft.png");
  });

  it("asks for a photo only when the person has a photo style and no card style", async () => {
    const photo = { summary: "Warm site photos" };
    const a = seed([piece("x", {})]);
    await queueRemakes(a.db, PERSON, { version: 2, synthesis: null, reference_paths: [], photo_style: photo }, NOW);
    expect(a.rows("scheduled_jobs")[0].payload).toMatchObject({ style: "photo" });
    const b = seed([piece("x", {})]);
    await queueRemakes(b.db, PERSON, { ...CARD, photo_style: photo }, NOW);
    expect(b.rows("scheduled_jobs")[0].payload).not.toHaveProperty("style");
    const c = seed([piece("x", {})]);
    await queueRemakes(c.db, PERSON, null, NOW);
    expect(c.rows("scheduled_jobs")[0].payload).not.toHaveProperty("style");
  });

  it("a piece with an open image job is left alone", async () => {
    const m = seed([piece("x", {})], [{ id: "j0", kind: "tl_image", client_id: "c1", status: "queued", payload: { piece_id: "x", person_id: "p1" } }]);
    expect(await queueRemakes(m.db, PERSON, CARD, NOW)).toBe(0);
    expect(m.rows("tl_pieces")[0].image_source).toBe("generated");
    expect(m.rows("scheduled_jobs")).toHaveLength(1);
  });
});
