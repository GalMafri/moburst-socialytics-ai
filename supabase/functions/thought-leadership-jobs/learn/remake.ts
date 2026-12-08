// After the look upgrade learns a person's look again (a look-only learning with upgrade: true), the images the app made
// for their open pieces are remade in the new look. Spec: docs/superpowers/specs/2026-12-08-tl-look-upgrade-design.md.
import { queueJob } from "../jobs.ts";
import { must } from "../util.ts";
import type { PersonLook } from "./learnJob.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** The dedupe tag of a remake job, so remakes are told apart from images people asked for. */
export const REMAKE_TAG = "look_upgrade";

/** Pieces whose image is remade: still open (draft or waiting for approval) and with an image the app made. */
const OPEN_STATUSES = ["draft", "waiting_approval"];

/**
 * Queues a tl_image remake for each of the person's open pieces with an app-made image that is not past its date (none
 * planned, or planned for today or later), then marks the piece pending (the job first, then the row, as everywhere).
 * A photo is asked for only when the look has a photo style and no card style. Answers how many were queued; a piece
 * with an open image job already is left alone. A remake that fails keeps the image the piece had (imageJob).
 */
export async function queueRemakes(db: Db, person: { id: string; client_id: string }, look: PersonLook | null, now: Date): Promise<number> {
  const today = now.toISOString().slice(0, 10);
  const rows = (must(
    await db.from("tl_pieces").select("id, planned_for").eq("person_id", person.id).eq("client_id", person.client_id)
      .in("status", OPEN_STATUSES).eq("image_source", "generated").eq("date_passed", false),
    "read the person's pieces with images",
  ) ?? []) as Array<{ id: string; planned_for: string | null }>;
  const photo = !!look?.photo_style && !look.synthesis;
  let queued = 0;
  for (const p of rows) {
    if (p.planned_for && String(p.planned_for).slice(0, 10) < today) continue;
    const payload = { piece_id: p.id, person_id: person.id, scheduled: true, upgrade: true, ...(photo ? { style: "photo" } : {}) };
    const q = await queueJob(db, "tl_image", person.client_id, payload, now, REMAKE_TAG);
    if (!q.queued) continue;
    must(await db.from("tl_pieces").update({ image_source: "pending", updated_at: now.toISOString() }).eq("id", p.id).eq("image_source", "generated"), "mark the piece's image as being remade");
    queued++;
  }
  return queued;
}
