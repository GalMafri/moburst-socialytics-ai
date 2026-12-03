// supabase/functions/run-scheduled-jobs/tlOnly.ts
//
// A company that buys only thought leadership (3 Dec 2026): clients.tl_only.
// Lital: "i don't want to have to setup a client if they only have TL as a
// service". It is added from the Thought leadership page, and everything
// social leaves it alone. The database never queues its social work
// (20261203130000_tl_only_clients.sql); the worker also skips any job of a
// TL-only company that is not thought leadership, whatever queued it (a
// trigger on another table, a job from before the flag), so no social work,
// paid or not, runs for it.

import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export const TL_ONLY_JOB_REASON = "This company has thought leadership only, so its social work does not run.";

/** The jobs a TL-only company runs: its thought leadership ones. */
export const runsForTlOnly = (kind: string): boolean => kind.startsWith("tl_");

/** True when the client buys only thought leadership. False for no client or one that is gone; throws when the database does not answer. */
export async function isTlOnly(db: Db, clientId: string | null | undefined): Promise<boolean> {
  if (!clientId) return false;
  const { data, error } = await db.from("clients").select("tl_only").eq("id", clientId).maybeSingle();
  if (error) throw new Error(`Could not read whether the company has thought leadership only: ${error.message}`);
  return (data as { tl_only?: boolean } | null)?.tl_only === true;
}

/** The worker's run, with a TL-only company's other jobs skipped before they start. */
export function skipTlOnly(db: Db, run: (job: ScheduledJob) => Promise<JobOutcome>): (job: ScheduledJob) => Promise<JobOutcome> {
  return async (job) => {
    if (!runsForTlOnly(job.kind) && await isTlOnly(db, job.client_id)) return { status: "skipped", reason: TL_ONLY_JOB_REASON };
    return run(job);
  };
}
