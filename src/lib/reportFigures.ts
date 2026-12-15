/**
 * The monthly report's own figures, each with one definition that every
 * screen reads: the report page, Analytics and its insight tiles.
 */

// The client's own Sprout figures, one definition shared with the server and
// the report-text check (supabase/functions/_shared/reports/socialFigures.ts).
export { sproutEngagementRate, sproutEngagements, sproutImpressions } from "../../supabase/functions/_shared/reports/socialFigures";
import { reportCompanyNames, type ShownInsightsRow } from "../../supabase/functions/_shared/reports/shownFields";
import { industryTrendsAnalysis, recommendationCount, reportTrends, type IndustryTrendsAnalysis, type ReportTrends, type StoredThemeLike, type TrendItem } from "../../supabase/functions/_shared/reports/reportTrends";

// The trend reading and the recommendations rule moved to the shared folder so the pipeline counts the way the page does.
export { industryTrendsAnalysis, recommendationCount, reportTrends };
export type { IndustryTrendsAnalysis, ReportTrends, StoredThemeLike, TrendItem };

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : Number(v);
  return Number.isFinite(n) ? n : null;
};

type ReportData = Record<string, any> | null | undefined;

/**
 * The stored themes that belong to a report: those of the weeks whose Monday
 * (week_start) falls inside its period, both ends included. One rule with the
 * API's industry_trends and the in-app report. trend_themes_in_range answers
 * a window by overlap, for Analytics' arbitrary windows, so a week that starts
 * in the month before is in its answer for a month and not on that month's
 * report. Dismissed themes and posts the tripwire flagged are never in the
 * answer.
 */
export function themesInPeriod<T extends { week_start?: string | null }>(themes: readonly T[] | null | undefined, start: string | null | undefined, end: string | null | undefined): T[] {
  const from = String(start ?? "").slice(0, 10);
  const to = String(end ?? "").slice(0, 10);
  if (!themes || !from || !to) return [];
  return themes.filter((t) => {
    const week = String(t.week_start ?? "").slice(0, 10);
    return !!week && week >= from && week <= to;
  });
}

/**
 * What a monthly report holds, counted the same way everywhere.
 *
 * postsAnalyzed: the posts Sprout measured in the period, across every
 * connected profile (the top-posts list is only the best ten of them).
 * recommendations: the actions the report recommends (competitive takeaways,
 * pillar recommendations and trend recommendations), as the page lists them:
 * through the one reading of a report (shownFields.ts), so a report with
 * insights counts its insights' recommendations, and through reportTrends, so
 * a report with stored themes counts their angles. A reader that reads no
 * themes (`trends` left out) counts the report's own trend opportunities.
 * calendarPosts: posts in the report's own calendar, which reports since
 * 19 Oct 2026 no longer write.
 * industryTrends: the industry themes the report shows (reportTrends).
 */
export function reportCounts(rd: ReportData, insights: ShownInsightsRow | null = null, trends: ReportTrends | null = null): { postsAnalyzed: number | null; recommendations: number; calendarPosts: number; tiktokTrends: number; instagramTrends: number; industryTrends: number } {
  const data = (Array.isArray(rd) ? rd[0] : rd) as Record<string, any> | null | undefined;
  const sp = data?.sprout_performance || {};
  const breakdown: any[] = Array.isArray(sp.platform_breakdown) && sp.platform_breakdown.length ? sp.platform_breakdown : Object.values(sp.platform_metrics || {});
  const counts = breakdown.map((p) => num(p?.post_count)).filter((n): n is number => n != null);
  const ai = data?.ai_analysis || {};
  const trend = trends ?? reportTrends(ai, null);
  const calendar: any[] = Array.isArray(data?.content_calendar) ? data!.content_calendar : Array.isArray(ai.content_calendar) ? ai.content_calendar : [];
  return {
    postsAnalyzed: counts.length ? counts.reduce((a, b) => a + b, 0) : null,
    recommendations: recommendationCount(ai, insights, trend, reportCompanyNames(data)),
    calendarPosts: calendar.reduce((n, day) => n + (Array.isArray(day?.posts) ? day.posts.length : 0), 0),
    tiktokTrends: num(data?.data_counts?.tiktok_trends) ?? (Array.isArray(data?.tiktok_trends?.posts) ? data!.tiktok_trends.posts.length : 0),
    instagramTrends: num(data?.data_counts?.instagram_trends) ?? (Array.isArray(data?.instagram_trends?.posts) ? data!.instagram_trends.posts.length : 0),
    industryTrends: trend.source === "industry" ? trend.themes : 0,
  };
}
