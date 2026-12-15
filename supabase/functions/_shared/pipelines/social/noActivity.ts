// A scheduled monthly social report for a month with nothing in it is not
// made (design docs/superpowers/specs/2026-12-15-no-empty-scheduled-reports-design.md).
// Answerburst, 9 Dec 2026: its first report ran minutes after its Sprout
// accounts were connected and covered November, a month with no posts on
// those accounts and no stored industry trends. It came out empty, with a deck.
//
// The social pipeline's stored_trends step stops such a run with a
// SelectionFact whose message starts with NO_ACTIVITY; the dispatch that owns
// the report (run-scheduled-jobs/dispatch.ts) reads that outcome and closes
// the occurrence instead of making the report again.

export const NO_ACTIVITY = "no_activity";

/** The posts Sprout counted in the report period across the client's accounts: 0 for a skipped read or none at all. */
export function postsInPeriod(aggregate: unknown): number {
  const breakdown = aggregate && typeof aggregate === "object" ? (aggregate as { platform_breakdown?: unknown }).platform_breakdown : null;
  if (!Array.isArray(breakdown)) return 0;
  return breakdown.reduce((sum: number, p) => {
    const n = Number(p && typeof p === "object" ? (p as { post_count?: unknown }).post_count : 0);
    return sum + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);
}

/** The run's outcome when it stops: it leads with the code, so the dispatch can tell it from any other stop. */
export function noActivityMessage(start: string, end: string): string {
  return `${NO_ACTIVITY}: no posts were published on the client's Sprout accounts from ${start} to ${end}, and no industry trends are stored for that period, so no report was made.`;
}

/** True for a run that stopped because its month had nothing in it. */
export function isNoActivity(outcome: string | null | undefined): boolean {
  return typeof outcome === "string" && outcome.startsWith(`${NO_ACTIVITY}:`);
}
