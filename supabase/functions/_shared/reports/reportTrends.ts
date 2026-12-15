// supabase/functions/_shared/reports/reportTrends.ts
//
// Which trends a monthly report shows, the trend recommendations it makes and
// how many actions it recommends in all, read one way by the report page, Analytics
// and the pipeline's write step (the stored data_counts.total_recommendations).
//
// Free of Deno and network imports: the screens import it too.

import { shownSocial, type ShownInsightsRow } from "./shownFields.ts";

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : []);

/** A stored weekly theme, as much of it as the report's trends read (useTrendThemes' TrendTheme). */
export interface StoredThemeLike {
  title?: string | null;
  angle?: string | null;
}

/** One trend recommendation: what to do, and the title of the theme it comes from (none for a report's own opportunity). */
export interface TrendItem {
  text: string;
  theme?: string;
}

/** Which trends a monthly report shows, and the trend recommendations it makes (reportTrends). */
export interface ReportTrends {
  /**
   * "industry": the period's stored themes, or the report's own industry_trends_analysis.
   * "own": the report's TikTok and Instagram trends, as before stored trends.
   * "pending": the themes are still being read and the report has no industry analysis: no trend shows yet.
   */
  source: "industry" | "own" | "pending";
  /** The trend recommendations, in the order every part of the report lists them. Empty while held. */
  items: TrendItem[];
  /** How many industry themes the report shows (0 unless source is "industry"; 0 while held). */
  themes: number;
  /**
   * The stored themes are still being read: every figure they change (the
   * trend recommendations, the recommendations count, the theme count) waits,
   * so no number shows and then changes when they arrive.
   */
  held: boolean;
}

/** The report's own industry trends analysis (written from the stored themes since Trends Task 16), normalized; null when it has none. */
export interface IndustryTrendsAnalysis {
  overview: string;
  themes: Array<{ title: string; platforms: string[]; note: string }>;
  opportunities: string[];
  takeaways: string[];
}

const words = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** ai_analysis.industry_trends_analysis as the screens read it; null when the report has none, or one with nothing in it. */
export function industryTrendsAnalysis(aiAnalysis: unknown): IndustryTrendsAnalysis | null {
  const a = record(record(aiAnalysis)?.industry_trends_analysis);
  if (!a) return null;
  const out: IndustryTrendsAnalysis = {
    overview: words(a.overview),
    themes: (Array.isArray(a.themes) ? a.themes : [])
      .map((t) => record(t))
      .map((t) => ({ title: words(t?.title), platforms: strings(t?.platforms), note: words(t?.note) }))
      .filter((t) => t.title || t.note),
    opportunities: strings(a.opportunities_for_client).map((t) => t.trim()),
    takeaways: strings(a.key_takeaways).map((t) => t.trim()),
  };
  return out.overview || out.themes.length || out.opportunities.length || out.takeaways.length ? out : null;
}

/**
 * Which trends a monthly report shows, and the trend recommendations it
 * makes, read one way by every part of the report: the Trends tab, "Where to
 * act next", Weekly highlights and the counts (design
 * docs/superpowers/specs/2026-10-28-trends-redesign-design.md, "Monthly
 * report", Lital's option A; Trends plan Task 15).
 *
 * When stored weekly themes belong to the report's period (themesInPeriod),
 * the report shows them in one Industry trends section, whichever engine
 * wrote it. A report whose own analysis has industry trends (Task 16) shows
 * that section too. Either way the report's own TikTok and Instagram trends
 * are not shown. Its trend recommendations are what the section lists: the
 * analysis' opportunities when it has them, otherwise the themes' angles,
 * each under its theme's title (an angle repeated in a later week is listed
 * once).
 *
 * A report with no stored theme in its period, read and answered, shows its
 * own TikTok and Instagram trends and opportunities, as before.
 *
 * While the themes are being read (`pending`, which a read that did not
 * answer stays in: useTrendThemes' untilRead) the report shows neither kind,
 * and every figure the themes change is held.
 *
 * `themes` are the stored themes that belong to the report's period, newest
 * week first; null or empty when there are none.
 */
export function reportTrends(aiAnalysis: unknown, themes: readonly StoredThemeLike[] | null | undefined, opts: { pending?: boolean } = {}): ReportTrends {
  const ai = record(aiAnalysis);
  const held = !!opts.pending;
  const stored = !held && Array.isArray(themes) && themes.length > 0 ? themes : null;
  const analysis = industryTrendsAnalysis(ai);
  if (stored || analysis) {
    if (held) return { source: "industry", items: [], themes: 0, held };
    const items: TrendItem[] = [];
    if (analysis?.opportunities.length) {
      for (const text of analysis.opportunities) items.push({ text });
    } else {
      for (const t of stored ?? []) {
        const text = words(t.angle);
        const theme = words(t.title);
        if (text && !items.some((i) => i.text === text)) items.push(theme ? { text, theme } : { text });
      }
    }
    return { source: "industry", items, themes: stored?.length ?? analysis?.themes.length ?? 0, held };
  }
  if (held) return { source: "pending", items: [], themes: 0, held };
  const own = [...strings(record(ai?.tiktok_trends_analysis)?.opportunities_for_client), ...strings(record(ai?.instagram_trends_analysis)?.opportunities_for_client)];
  return { source: "own", items: own.map((text) => ({ text })), themes: 0, held };
}

/**
 * How many actions a monthly report recommends: its competitive takeaways, its
 * pillar recommendations (the insights' where it has insights) and its trend
 * recommendations. The report page, Analytics and the stored
 * data_counts.total_recommendations all count this way.
 */
export function recommendationCount(aiAnalysis: unknown, insights: ShownInsightsRow | null, trends: ReportTrends, companyNames: readonly string[] = []): number {
  const shown = shownSocial(aiAnalysis, insights, { companyNames });
  return shown.takeaways.length + shown.recommendations.length + trends.items.length;
}
