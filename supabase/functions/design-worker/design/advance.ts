// supabase/functions/design-worker/design/advance.ts
//
// One design job in a request of its own (design-worker, action "advance"):
// its steps run one after another until one waits, is held or the request's
// time is up, and its step and state are saved together after each. An error
// is kept by the shared rule (canva/stepError.ts). Free of Deno and network
// imports, so a job can be run through an outage in a test; the worker gives
// it the steps.
//
// Every write here to a carousel's slide after the cover lands only while
// the row is for the cover design the run read (coverDesign.ts). When the
// cover was made again meanwhile, the run stops at the first write that did
// not land: it finishes nothing, releases no lease, and the row runs on
// from where it was started again.

import { landed } from "../../_shared/design/coverDesign.ts";
import { ACTIVE_JOB, recordStepError, type StepJob, type StepLimits } from "../../_shared/canva/stepError.ts";

/** next: run the following step now; wait: a later pass; held: work continues in the background under its lease; done. */
export type StepResult = "next" | "wait" | "held" | "done";

/** Tries of one step of a job before the job fails: a step that moves on starts them again. */
export const MAX_DESIGN_ATTEMPTS = 4;
/** The design worker's limits for the shared step-error rule and the hold. */
export const DESIGN_LIMITS: StepLimits = { maxAttempts: MAX_DESIGN_ATTEMPTS, worker: "design-worker" };

/**
 * Steps that hold image-model work for minutes (canva/hold.ts) inside the edge
 * run that starts them. QA 22 Nov 2026 (P32-3, P57-05): started late in a run,
 * after other steps, that work could outlive the runtime's wall clock; the run
 * was cut off, a try spent and the image paid for again.
 */
export const HOLDING_STEPS = new Set(["generate", "unlogo"]);

/** A job that has nothing left to do because its option is over: it stops, which is not a failure of its own. */
export class Stopped extends Error {}

/** The job's steps until it waits, is held or is done. */
export async function advanceDesignJob(
  // The Supabase admin client, typed loosely as every worker passes it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  job: StepJob & { state: any },
  runStep: () => Promise<StepResult>,
  timeLeft: () => boolean,
  /** Whether the run is too far along to start a step in HOLDING_STEPS; the first step of a run always starts. */
  lateForHold: () => boolean = () => false,
): Promise<void> {
  const jobs = () => admin.from("canva_finish_jobs");
  try {
    let result: StepResult = "next";
    let first = true;
    while (result === "next" && timeLeft()) {
      // The step is saved and the job freed (below), so the next pass starts it at the top of its own run.
      if (!first && HOLDING_STEPS.has(job.step) && lateForHold()) break;
      first = false;
      const from = job.step;
      result = await runStep();
      if (result !== "held") {
        // QA 22 Nov 2026: a job's tries are the tries of the step it is at. A step that moved on starts
        // them again, so errors and cut-off runs spread over a whole job (three designs, five steps) never
        // add up to a failure that says it stopped "4 times" at one step.
        const moved = job.step !== from;
        if (moved) job.attempts = 0;
        const saved = await landed(jobs().update({ step: job.step, state: job.state, error: null, ...(moved ? { attempts: 0 } : {}), updated_at: new Date().toISOString() }).eq("id", job.id).in("status", ACTIVE_JOB), job);
        // The row is another cover design's by now, or was stopped: this run's work is dropped here.
        if (!saved) return;
      }
    }
    if (result === "done") {
      await landed(jobs().update({ status: "done", step: "finished", output_path: job.state.final_path, lease_until: null, updated_at: new Date().toISOString() }).eq("id", job.id).in("status", ACTIVE_JOB), job);
    } else if (result !== "held") {
      await landed(jobs().update({ lease_until: null }).eq("id", job.id).in("status", ACTIVE_JOB), job);
    }
  } catch (e) {
    if (e instanceof Stopped) {
      await landed(jobs().update({ status: "canceled", error: null, lease_until: null, updated_at: new Date().toISOString() }).eq("id", job.id).in("status", ACTIVE_JOB), job);
    } else {
      await recordStepError(admin, job, e, DESIGN_LIMITS);
    }
  }
}
