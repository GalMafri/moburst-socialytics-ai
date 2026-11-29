// When a creative-plan frame's image job is given up. Free of Deno imports so it can be tested.

/** A job still `pending` this long after it was made never finished being submitted. */
export const STALE_PENDING_MS = 5 * 60 * 1000;

/**
 * A `submitted` job whose look-up has kept failing this long after it was
 * made is given up (image renders take minutes). QA 22 Nov 2026 (P37-03): a
 * job Higgsfield could no longer look up (an account linked again, or a
 * "completed" answer with no file) was asked about on every tick, and its
 * frame showed "rendering" for ever.
 */
export const STALE_SUBMITTED_MS = 2 * 60 * 60 * 1000;

/** Whether a submitted job whose look-up just failed is given up. */
export function submittedGivenUp(createdAt: string, now: number): boolean {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && now - at > STALE_SUBMITTED_MS;
}

/** The fields of a frame's media job this step reads and writes. */
export interface SubmittedJob { id: string; status: string; request_id?: string | null; created_at: string; error?: string | null; output_url?: string | null }

export interface SubmittedDeps {
  /** Higgsfield's answer for the job (checkVideoJob); throws when it cannot be looked up. */
  check(): Promise<{ status: string; url?: string | null; error?: string | null }>;
  /** Keeps the finished image and answers its stored address. */
  store(url: string): Promise<string>;
  /** Writes the job's media_jobs row. */
  update(patch: Record<string, unknown>): Promise<void>;
  now(): number;
}

const GIVEN_UP = "The image service could not say where this image stands.";

/**
 * One tick for a submitted job: completed with its stored image, failed with Higgsfield's reason, or, when the
 * look-up fails, asked again next tick until it is STALE_SUBMITTED_MS old and given up (P37-03).
 */
export async function settleSubmitted<J extends SubmittedJob>(job: J, d: SubmittedDeps): Promise<J> {
  try {
    const snapshot = await d.check();
    if (snapshot.status === "completed" && snapshot.url) {
      const stored = await d.store(snapshot.url);
      await d.update({ status: "completed", output_url: stored, updated_at: new Date(d.now()).toISOString() });
      return { ...job, status: "completed", output_url: stored };
    }
    if (snapshot.status === "failed") {
      await d.update({ status: "failed", error: snapshot.error, updated_at: new Date(d.now()).toISOString() });
      return { ...job, status: "failed", error: snapshot.error ?? null };
    }
    return job;
  } catch (err) {
    // A failed look-up, download or write is not evidence about the render (as before this step moved here, QA hunt
    // 29 Nov 2026, AC-1): try again next tick, until the job is too old for a render still to be on its way.
    console.warn("[advance-creative-plan] provider check failed:", err instanceof Error ? err.message : err);
    if (!submittedGivenUp(job.created_at, d.now())) return job;
    try {
      await d.update({ status: "failed", error: GIVEN_UP, updated_at: new Date(d.now()).toISOString() });
    } catch (e) {
      console.warn("[advance-creative-plan] could not give the job up:", e instanceof Error ? e.message : e);
      return job;
    }
    return { ...job, status: "failed", error: GIVEN_UP };
  }
}
