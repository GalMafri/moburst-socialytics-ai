// supabase/functions/run-scheduled-jobs/satellite.ts
//
// A Satellite site is a client with clients.satellite_site_id set (20261210090000_satellite_sites.sql). Like a
// TL-only company, it gets no social work: the database never queues it (20261210090100_satellite_exclusions.sql),
// and the worker also skips any job of a Satellite client that is not its own calendar or Satellite work, whatever
// queued it (an old trigger, a person, an old cron), so no social work, paid or not, runs for it.

import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export const SATELLITE_JOB_REASON = "This is a Satellite site, so only its calendar and Satellite work run.";

const SATELLITE_JOBS = new Set(["week_plan", "week_moments", "satellite_setup", "satellite_pack"]);

/**
 * The jobs a Satellite client runs: its calendar weeks and its Satellite setup and packs. Not week_revise: a
 * rewrite has no article rules, and Satellites rewrite a post's copy through their own API route.
 */
export const runsForSatellite = (kind: string): boolean => SATELLITE_JOBS.has(kind);

/** True when the client is a Satellite site. False for no client or one that is gone; throws when the database does not answer. */
export async function isSatellite(db: Db, clientId: string | null | undefined): Promise<boolean> {
  if (!clientId) return false;
  const { data, error } = await db.from("clients").select("satellite_site_id").eq("id", clientId).maybeSingle();
  if (error) throw new Error(`Could not read whether the client is a Satellite site: ${error.message}`);
  return (data as { satellite_site_id?: number | null } | null)?.satellite_site_id != null;
}

/** The worker's run, with a Satellite client's other jobs skipped before they start. */
export function skipSatellite(db: Db, run: (job: ScheduledJob) => Promise<JobOutcome>): (job: ScheduledJob) => Promise<JobOutcome> {
  return async (job) => {
    if (!runsForSatellite(job.kind) && await isSatellite(db, job.client_id)) return { status: "skipped", reason: SATELLITE_JOB_REASON };
    return run(job);
  };
}
