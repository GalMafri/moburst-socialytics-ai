// supabase/functions/_shared/satellite/packJob.ts
//
// Queues the designs of a Satellite site's ready week: the satellite_pack job (satellite/pack.ts). Called by the week
// planner when a week becomes ready, and when a ready week is planned again (calendar/runWeek.ts, and the API's
// POST /v1/satellite/sites/:site_id/weeks).
//
// A week has one pack at a time. The first is queued under the key satellite_pack:<plan_id>. A pack that ended
// skipped (Satellite spending off, or the site paused, before any design started) made no designs and sent no
// callback, so the week may have a new one: the next under satellite_pack:<plan_id>:<n>, n counting the packs before
// it. scheduled_jobs.dedupe_key is unique over every row, so two runs that queue the same next pack queue it once.
// A pack still open (queued, running, waiting) or one that ended otherwise (done, failed) is left as it is.

// deno-lint-ignore no-explicit-any
type Db = any;

/** Null once the week has a pack queued or under way; otherwise why not, for the caller to try again. */
export async function queueSatellitePack(db: Db, clientId: string, planId: string, now: Date): Promise<string | null> {
  const base = `satellite_pack:${planId}`;
  const { data, error: readError } = await db.from("scheduled_jobs").select("dedupe_key, status").eq("kind", "satellite_pack").eq("client_id", clientId).like("dedupe_key", `${base}%`);
  if (readError) return failed(readError.message);
  const packs = ((data ?? []) as Array<{ dedupe_key: string; status: string }>).filter((p) => p.dedupe_key === base || p.dedupe_key.startsWith(`${base}:`));
  if (packs.some((p) => p.status !== "skipped")) return null;
  const { error } = await db.from("scheduled_jobs").upsert({
    kind: "satellite_pack", client_id: clientId, payload: { plan_id: planId }, dedupe_key: packs.length ? `${base}:${packs.length}` : base, priority: 30, available_at: now.toISOString(),
  }, { onConflict: "dedupe_key", ignoreDuplicates: true });
  if (!error || error.code === "23505") return null;
  return failed(error.message);
}

function failed(message: string): string {
  console.warn("[satellite] could not queue the week's designs:", message);
  return `The week is ready, but its designs could not be queued: ${message}`;
}
