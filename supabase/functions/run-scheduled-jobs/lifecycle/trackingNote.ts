// supabase/functions/run-scheduled-jobs/lifecycle/trackingNote.ts
//
// The "needs tracking" note on a competitive schedule, cleared.
//
// Until 1 Dec 2026 a competitive analysis ran only once RivalIQ tracked the
// client's confirmed competitors, and the scheduled-jobs worker kept a note
// on each competitive schedule that began with NEEDS_TRACKING while they were
// not tracked; the screens read it. Every set is now reported from
// Socialytics' own profile reads, so nothing waits for tracking: the worker's
// pass clears any such note left on an active schedule, and writes none.
//
// Only that note is cleared; a run's own note ("The report ran.", an error)
// is left as the dispatch wrote it, and the schedule's dates are never
// touched. Best effort: a pass that cannot be made changes nothing else, and
// the next tick makes it. One small read a tick (the active competitive
// schedules), and a write only for a schedule that still carries the note.

// deno-lint-ignore no-explicit-any
type Db = any;

/** The prefix a schedule's note began with while its selection waited for RivalIQ tracking (the screens read it). */
export const NEEDS_TRACKING = "needs tracking";

/** Rows one read returns at most (PostgREST's default). */
export const READ_LIMIT = 1000;

/**
 * Clear the "needs tracking" note of every active competitive schedule that
 * still carries one. Answers how many it cleared, or null when the pass could
 * not be made. Never throws.
 */
export async function noteSchedulesTracking(db: Db): Promise<{ written: number } | null> {
  try {
    const { data, error } = await db.from("report_schedules").select("id, last_result")
      .eq("report_kind", "competitive").eq("is_active", true).limit(READ_LIMIT);
    if (error) throw new Error(error.message);
    let written = 0;
    for (const s of (data ?? []) as Array<{ id: string; last_result: string | null }>) {
      if (typeof s.last_result !== "string" || !s.last_result.startsWith(NEEDS_TRACKING)) continue;
      // Only over the note this pass read: a note the dispatch wrote meanwhile stays.
      const { error: writeError } = await db.from("report_schedules").update({ last_result: null }).eq("id", s.id).eq("last_result", s.last_result);
      if (writeError) throw new Error(writeError.message);
      written += 1;
    }
    return { written };
  } catch (e) {
    console.warn("[scheduled-jobs] the schedules' tracking notes were not cleared:", e instanceof Error ? e.message : String(e));
    return null;
  }
}
