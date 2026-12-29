// supabase/functions/run-scheduled-jobs/decks/stalled.ts
//
// Decks whose worker died (deck-jobs makes them; the worker's every-minute pass closes the ones left open).

// deno-lint-ignore no-explicit-any
type Db = any;

/** Each table of decks and the job kind that makes its rows. */
const DECKS = [
  { table: "content_strategy_exports", kind: "strategy_deck" },
  { table: "report_slides", kind: "report_slides" },
] as const;

/**
 * A deck still queued or making whose job has ended (failed, skipped or done) or is gone is closed as failed, so the
 * page stops saying it is being made and its one-deck-at-a-time slot is free for a new request. The job is the record
 * of whether the deck is still being worked on, so no time limit is involved: a slow deck with a live job is
 * untouched. A row and its job are made together (strategy_deck_request, report_slides_request), so a missing job is
 * never one not yet queued. Answers what it closed.
 */
export async function closeStalledDecks(db: Db, now: Date): Promise<Array<{ table: string; id: string }>> {
  const closed: Array<{ table: string; id: string }> = [];
  for (const { table, kind } of DECKS) {
    const { data: open, error } = await db.from(table).select("id").in("status", ["queued", "making"]);
    if (error) throw new Error(`Could not read the decks under way: ${error.message}`);
    const ids = ((open ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (!ids.length) continue;
    const { data: jobs, error: jobsError } = await db.from("scheduled_jobs").select("payload").eq("kind", kind).in("status", ["queued", "running", "waiting", "blocked"]);
    if (jobsError) throw new Error(`Could not read the deck jobs: ${jobsError.message}`);
    const live = new Set(((jobs ?? []) as Array<{ payload: { export_id?: string } | null }>).map((j) => String(j.payload?.export_id ?? "")));
    const dead = ids.filter((id) => !live.has(id));
    if (!dead.length) continue;
    const { error: closeError } = await db.from(table).update({ status: "failed", updated_at: now.toISOString() }).in("id", dead).in("status", ["queued", "making"]);
    if (closeError) throw new Error(`Could not close the abandoned decks: ${closeError.message}`);
    closed.push(...dead.map((id) => ({ table, id })));
  }
  return closed;
}

/** The worker's abandoned-work sweep: the report sweep and the deck sweep, each kept from stopping the other. */
export async function closeAbandonedAll(sweeps: {
  reports: () => Promise<Array<{ table: string; id: string }>>;
  decks: () => Promise<Array<{ table: string; id: string }>>;
}): Promise<Array<{ table: string; id: string }>> {
  const out: Array<{ table: string; id: string }> = [];
  for (const [what, sweep] of [["reports", sweeps.reports], ["decks", sweeps.decks]] as const) {
    try {
      out.push(...(await sweep()));
    } catch (e) {
      console.warn(`[run-scheduled-jobs] abandoned ${what}:`, e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}
