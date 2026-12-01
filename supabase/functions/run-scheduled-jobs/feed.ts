// One competitor feed refresh, run in-process by the worker.

import { FEED_RETRY_MINUTES } from "../_shared/competitive/feedRetry.ts";
import { NO_COMPETITOR_SET, refreshCompetitorFeed } from "../_shared/competitive/refreshFeed.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";

export { FEED_RETRY_MINUTES };

/** Why a feed built from the public profile reads waits: the client's reads of the week are not all done. */
export const READS_PENDING = "Waiting for this week's profile reads.";
export const READS_WAIT_MINUTES = 15;

/** Why a feed job tries again, or ends, when the feed was saved but its topic pass gave no answer. */
export const TOPICS_NOT_DETECTED = "Topics were not detected.";

/**
 * The worker's refreshFeed: refreshCompetitorFeed bound to the project's
 * clients. It forwards the retry's options, so a topic pass runs on its saved
 * snapshot and collects nothing. index.ts and the tests use this one binding.
 */
export const bindRefreshFeed = (
  // deno-lint-ignore no-explicit-any
  db: any,
  refresh: typeof refreshCompetitorFeed = refreshCompetitorFeed,
): FeedDeps["refreshFeed"] => (clientId, opts) =>
  refresh(db, clientId, { by: { actor: "schedule", executionId: opts?.jobId ?? null }, topicsSnapshotId: opts?.topicsSnapshotId });

export interface FeedDeps {
  now(): Date;
  /**
   * _shared/competitive/refreshFeed.ts, bound to the project's clients.
   * topics_not_detected is true, with snapshot_id, when the feed was saved
   * but its topic pass gave no answer. topicsSnapshotId asks for that pass
   * only, on that saved snapshot.
   */
  refreshFeed(clientId: string, opts?: { topicsSnapshotId?: string; jobId?: string }): Promise<Record<string, unknown> & { topics_not_detected?: boolean; snapshot_id?: string | null; reads_pending?: boolean }>;
}

export async function runFeedJob(job: ScheduledJob, d: FeedDeps): Promise<JobOutcome> {
  if (job.attempts > job.max_attempts) {
    return { status: "failed", reason: `The feed refresh stopped before finishing ${job.attempts - 1} times.` };
  }
  let result: Awaited<ReturnType<FeedDeps["refreshFeed"]>>;
  // A retry of a topic pass carries the snapshot it runs on (this job's payload).
  const pending = job.payload?.topics_snapshot_id;
  try {
    result = typeof pending === "string" && pending ? await d.refreshFeed(job.client_id, { topicsSnapshotId: pending, jobId: job.id }) : await d.refreshFeed(job.client_id, { jobId: job.id });
  } catch (e) {
    const err = e as { message?: string; status?: number; code?: string };
    const reason = err?.message ?? String(e);
    // A client with no confirmed competitors has no feed yet: setup still to do, not a failure.
    if (err?.status === 422 && err?.code === NO_COMPETITOR_SET) {
      return { status: "skipped", reason, result: { code: err.code } };
    }
    if (job.attempts >= job.max_attempts) {
      return { status: "failed", reason };
    }
    return { status: "queued", reason, available_at: new Date(d.now().getTime() + FEED_RETRY_MINUTES * 60000).toISOString() };
  }
  // A feed built from the public profile reads waits for the client's reads of the week; nothing was saved. The
  // wait does not count as an attempt.
  if (result.reads_pending) {
    return { status: "queued", reason: READS_PENDING, available_at: new Date(d.now().getTime() + READS_WAIT_MINUTES * 60000).toISOString(), deferred: true };
  }
  // Saved, but the model gave no answer for its topics. The retry runs the
  // topic pass again on the saved snapshot, and the last attempt ends failed.
  if (result.topics_not_detected) {
    if (job.attempts >= job.max_attempts) return { status: "failed", reason: TOPICS_NOT_DETECTED, result };
    return {
      status: "queued", reason: TOPICS_NOT_DETECTED, available_at: new Date(d.now().getTime() + FEED_RETRY_MINUTES * 60000).toISOString(), result,
      payload: result.snapshot_id ? { topics_snapshot_id: result.snapshot_id } : null,
    };
  }
  return { status: "done", result, ...(pending ? { payload: null } : {}) };
}
