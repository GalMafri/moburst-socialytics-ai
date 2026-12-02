/**
 * The cost features (cost_events.feature) a report run records, by step. The
 * pipelines record under these names (definitions/social.ts, competitive.ts)
 * and the connector's estimate before a report adds them up (mcp/tasks.ts), so
 * the two cannot drift apart. QA 2 Dec 2026, A1-01: the estimate had its own
 * hand-written list, which left out the deck and the insights and named a
 * competitive feature nothing records.
 *
 * A repair runs only when an answer fails its checks; it is listed because a
 * run can record it.
 */
export const SOCIAL_REPORT_FEATURES = {
  brief: "report.social.brief",
  synthesis: "report.social.synthesis",
  repair: "report.social.repair",
  insights: "report.social.insights",
  deck: "report.social.deck",
} as const;

export const COMPETITIVE_REPORT_FEATURES = {
  analysis: "report.competitive.analysis",
  repair: "report.competitive.repair",
} as const;

/** Every feature one report run of the kind can record. */
export function reportFeatures(kind: "social" | "competitive"): string[] {
  return Object.values(kind === "competitive" ? COMPETITIVE_REPORT_FEATURES : SOCIAL_REPORT_FEATURES);
}
