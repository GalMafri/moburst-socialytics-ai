// supabase/functions/deck-jobs/decks/social.ts
//
// A monthly report as a deck: the report as its page shows it (reports/shownFields.ts with its confirmed insights,
// reports/reportTrends.ts, reports/topPosts.ts), on the Organic Awareness frame. No model is called. A section with
// nothing to say has no slide; a report with no figures has no figure slides.

import { platformName } from "../../_shared/calendar/evidence.ts";
import { reportCompanyNames, shownSocial, type ShownInsightsRow } from "../../_shared/reports/shownFields.ts";
import { industryTrendsAnalysis, reportTrends } from "../../_shared/reports/reportTrends.ts";
import { reportTopPosts } from "../../_shared/reports/topPosts.ts";
import { periodChart, rankedChart, short, type PeriodRow } from "../deck/charts.ts";
import { deckBuilder, lines, paras, type Card, type Measure, type Stat } from "../deck/builder.ts";
import type { DeckPlan } from "../deck/fill.ts";
import { counted, monthOf, periodWords, points, quoted, repeats } from "./words.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export interface SocialDeckInput {
  client: string;
  start: string | null;
  end: string | null;
  /** The report's stored report_data. */
  report: Any;
  insights: ShownInsightsRow | null;
  /** The stored weekly themes of the report's period (report.ts); none for a period without them. */
  themes?: Any[];
}

/** The figures a report shows, in its page's order and words. */
const METRICS: Array<[string, string]> = [["impressions", "Impressions"], ["reactions", "Reactions"], ["link_clicks", "Link Clicks"], ["video_views", "Video Views"], ["comments", "Comments"], ["shares", "Shares"]];
/** The change from a base this small is said as the two figures, never as a percent. */
const MIN_BASE = 10;

const num = (v: unknown): number | null => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);

/** "Up 12% from 1,070": how a figure moved, in words. */
export function moved(current: number, previous: number | null): string {
  if (previous === null) return "";
  if (current === previous) return "Same as the previous period";
  const from = `from ${previous.toLocaleString("en-US")}`;
  const word = current > previous ? "Up" : "Down";
  return previous < MIN_BASE ? `${word} ${from}` : `${word} ${Math.abs(Math.round(((current - previous) / previous) * 100))}% ${from}`;
}

function rowsOf(changes: Any): PeriodRow[] {
  return METRICS.flatMap(([key, name]) => {
    const current = num(changes?.[key]?.current);
    return current === null ? [] : [{ name, current, previous: num(changes[key].previous) }];
  });
}

export function planSocialDeck(input: SocialDeckInput, measure: Measure): DeckPlan {
  const rd = input.report ?? {};
  const sprout = rd.sprout_performance ?? {};
  const names = reportCompanyNames(rd, input.client);
  const shown = shownSocial(rd.ai_analysis, input.insights, { companyNames: names });
  const perf = shown.analysis?.sprout_performance_analysis ?? {};
  const deck = deckBuilder("organic", measure);
  const period = periodWords(input.start, input.end);

  deck.cover(input.client, "Monthly Report", period || "Monthly social report");
  deck.section(`How ${input.client} did on social${period ? `, ${period}` : ""}`);

  const figures = rowsOf(sprout.month_comparison?.changes);
  const scope = sprout.metric_scope === "posts_published_organic" ? "Organic figures of the posts published in the period" : "This period against the one before it";
  deck.stats("At a Glance", scope, figures.map((f): Stat => ({ label: f.name, value: short(f.current), note: moved(f.current, f.previous) })));

  const insights = shown.insights.map((i) => i.text);
  deck.cards("What Happened", "The period in short", [
    ...(shown.summary && !repeats(shown.summary.text, insights) ? [{ label: "Summary", body: shown.summary.text }] : []),
    ...points(insights),
  ]);

  deck.chart("This Period and the Last", "Each figure on its own scale", "period", figures.some((f) => f.previous !== null) ? periodChart("organic", figures) : null);

  // An older report has each platform's current figures alone (platform_metrics), as its page reads them.
  const breakdown: Any[] = Array.isArray(sprout.platform_breakdown) && sprout.platform_breakdown.length
    ? sprout.platform_breakdown
    : Object.entries((sprout.platform_metrics ?? {}) as Record<string, Any>).map(([network, m]) => ({ network, current: m, post_count: m?.post_count, changes: Object.fromEntries(METRICS.map(([key]) => [key, { current: m?.[key] }])) }));
  const platforms = breakdown.filter((p: Any) => p?.network).sort((a: Any, b: Any) => (num(b.current?.impressions) ?? 0) - (num(a.current?.impressions) ?? 0));
  const share = (key: string) => platforms.map((p: Any) => ({ name: platformName(p.network), value: num(p.current?.[key]) ?? 0, brand: true }));
  if (platforms.length > 1) {
    deck.chart("Platforms", "Where the results came from", "platforms", rankedChart("organic", [{ title: "Impressions", rows: share("impressions") }, { title: "Engagements", rows: share("engagements") }], measure));
  }
  deck.cards("Platform by Platform", "Each account this period", platforms.map((p: Any): Card => ({
    label: platformName(p.network),
    body: lines([
      num(p.post_count) !== null && counted(Number(p.post_count), "post"),
      num(p.followers?.current) !== null && counted(Number(p.followers.current), "follower"),
      ...rowsOf(p.changes ?? {}).slice(0, 3).map((f) => `${f.name}: ${short(f.current)}${f.previous !== null ? ` (${moved(f.current, f.previous).toLowerCase()})` : ""}`),
    ]),
  })), { max: 4 });

  const posts = [...reportTopPosts(sprout)].sort((a, b) => (num(b.engagements ?? b.engagement) ?? 0) - (num(a.engagements ?? a.engagement) ?? 0)).slice(0, 6);
  deck.cards("Top Posts", "Our own posts with the most engagement. Each title opens the post.", posts.map((p: Any): Card => ({
    label: platformName(p.platform_display || p.network_type || p.platform || ""),
    body: paras([quoted(p.text || p.content || p.message), lines([
      num(p.impressions) !== null && counted(Number(p.impressions), "impression", short(Number(p.impressions))),
      num(p.engagements ?? p.engagement) !== null && counted(Number(p.engagements ?? p.engagement), "engagement", short(Number(p.engagements ?? p.engagement))),
    ])]),
    link: p.permalink || p.url || null,
  })), { max: 3 });

  const pillars = perf.pillar_alignment ?? {};
  deck.cards("Content Pillars", "How our posts covered the themes we agreed on", [
    { label: "Well Covered", body: lines(strs(pillars.well_represented)) },
    { label: "Needs More", body: lines(strs(pillars.underrepresented)) },
  ].filter((c) => c.body));

  deck.cards("Against Competitors", "What the field tells us", points(shown.takeaways));

  const themes = input.themes ?? [];
  const trends = reportTrends(shown.analysis, themes);
  const analysis = industryTrendsAnalysis(shown.analysis);
  const listed: Card[] = analysis?.themes.length
    ? analysis.themes.map((t) => ({ label: t.title, body: paras([t.note, t.platforms.map(platformName).join(", ")]) }))
    : themes.map((t: Any) => ({ label: String(t?.title ?? ""), body: String(t?.happening ?? "") }));
  if (trends.source === "industry") deck.cards("Industry Trends", "What ran through our industry this period", listed.slice(0, 6), { max: 3 });
  deck.cards("Trend Opportunities", `Where ${input.client} can join in`, trends.items.slice(0, 6).map((t, i) => ({ label: t.theme ?? `${i + 1}`, body: t.text })));

  deck.cards("Next Steps", "What we do next", points(shown.recommendations.map((r) => r.text)));
  deck.close();
  return deck.plan();
}

export const socialDeckName = (client: string, end: string | null) => [client, "Monthly Report", monthOf(end)].filter(Boolean).join(" | ");
