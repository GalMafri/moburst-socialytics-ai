// The engagement rate in words, for both bases (reportMetrics.ts MetricBasis):
// a percent on an impressions basis, per 1,000 followers (per 1,000 views on
// video) on a followers basis. Every screen and every text the server writes
// about a competitive report's rate uses these, so a followers-basis rate is
// never shown as a percent.

import type { MetricBasis } from "./reportMetrics.ts";

const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A report's basis from its stored data: "followers" only when the report says so. */
export function basisOf(reportData: unknown): MetricBasis {
  const rd = (reportData ?? {}) as { aggregates?: { metric_basis?: unknown } };
  return rd.aggregates?.metric_basis === "followers" ? "followers" : "impressions";
}

/** The rate as a reader sees it, or "" when there is none. */
export function formatRate(value: unknown, basis: MetricBasis, opts: { views?: boolean } = {}): string {
  if (!valid(value)) return "";
  if (basis === "followers") {
    const n = value * 1000;
    return `${n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString("en-US")} per 1,000 ${opts.views ? "views" : "followers"}`;
  }
  return `${(value * 100).toFixed(2)}%`;
}

/** The figure alone ("1.8", "1.23%"), for a place whose own label says what it is per. */
export function rateNumber(value: unknown, basis: MetricBasis): string {
  return formatRate(value, basis).replace(/ per 1,000 followers$/, "");
}

/** What the rate is, in words. */
export function rateName(basis: MetricBasis): string {
  return basis === "followers" ? "engagements per post per 1,000 followers" : "engagement rate, compared on likes, comments and shares";
}
