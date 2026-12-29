// supabase/functions/deck-jobs/decks/competitive.ts
//
// A competitive report as a deck: the report as its page shows it (reports/shownFields.ts shownCompetitive with its
// confirmed insights and the evidence limits), the suggestions as the team left them (their edits in place, the ones
// they turned down left out, the ones they marked first). No model is called and no data vendor is named.

import { platformName } from "../../_shared/calendar/evidence.ts";
import { basisOf, formatRate } from "../../_shared/competitive/rateFormat.ts";
import { editedSuggestion, type SuggestionEdit } from "../../_shared/competitive/suggestionEdits.ts";
import { shownCompetitive, type ShownInsightsRow } from "../../_shared/reports/shownFields.ts";
import { rankedChart, type RankedRow } from "../deck/charts.ts";
import { deckBuilder, lines, paras, type Card, type Measure } from "../deck/builder.ts";
import type { DeckPlan } from "../deck/fill.ts";
import { monthOf, periodWords, points, zoneWords } from "./words.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export interface TeamVerdict { insight_key: string; verdict: string | null; edited?: SuggestionEdit | null }
export interface CompetitiveDeckInput {
  client: string;
  start: string | null;
  end: string | null;
  report: Any;
  insights: ShownInsightsRow | null;
  feedback: TeamVerdict[];
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A suggestion's key, as the page and the team's verdicts key it (src/hooks/useInsightFeedback.ts). */
const insightKey = (text: unknown) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "untitled";
const DAYS: Record<string, string> = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

/** What the field's timing showed, without the words that point at a schedule the report holds back ("..., so the schedule below is a test."). */
export function timingWords(text: string): string {
  const kept = text.split(/(?<=[.!?])\s+/).map((s) => {
    if (!/\bschedule\b/i.test(s)) return s;
    const cut = s.replace(/(?:,\s*(?:so|and|but)\b|;)[^,;]*\bschedule\b.*$/i, "").trim();
    return /\bschedule\b/i.test(cut) ? "" : `${cut.replace(/[.,;:]+$/, "")}.`;
  });
  return kept.filter(Boolean).join(" ");
}

/** The suggestions the page shows: the team's wording, none they turned down, the ones they marked first. */
export function shownGaps(gaps: Any[], feedback: TeamVerdict[]): Any[] {
  const by = new Map(feedback.map((f) => [f.insight_key, f]));
  const up = (g: Any) => Number(by.get(insightKey(g.gap))?.verdict === "up");
  return gaps.filter((g) => by.get(insightKey(g.gap))?.verdict !== "down").sort((a, b) => up(b) - up(a)).map((g) => editedSuggestion(g, by.get(insightKey(g.gap))?.edited));
}

export function planCompetitiveDeck(input: CompetitiveDeckInput, measure: Measure): DeckPlan {
  const shown = shownCompetitive(input.report, input.insights);
  const rd = shown.report ?? {};
  const ai = rd.ai_analysis ?? {};
  const companies: Any[] = Array.isArray(rd.aggregates?.companies) ? rd.aggregates.companies : [];
  const basis = basisOf(rd);
  const deck = deckBuilder("organic", measure);
  const period = periodWords(rd.period?.start ?? input.start, rd.period?.end ?? input.end);

  deck.cover(input.client, "Competitive Analysis", period || "How we compare with the field");
  const rivals = companies.filter((c) => !c.is_client).map((c) => str(c.name)).filter(Boolean);
  deck.section(rivals.length ? `${input.client} and the ${rivals.length} brand${rivals.length === 1 ? "" : "s"} we follow` : `${input.client} and the field`);

  // The summary is one text with a paragraph per point ("Publishing: 20 posts...").
  deck.cards("Summary", period || "The field in short", points(shown.summary.flatMap((p) => p.text.split(/\n{2,}/))));

  const field = (value: (c: Any) => number | null): RankedRow[] => companies.flatMap((c) => { const v = value(c); return v === null ? [] : [{ name: str(c.name), value: v, brand: !!c.is_client }]; });
  // A brand with no posts in the period has no rate to rank.
  const rate = (c: Any) => (num(c.post_count) === 0 ? null : num(c.engagement_rate_avg));
  deck.chart("How We Compare", "The period's posts of every brand", "field", rankedChart("organic", [
    { title: "Posts a week", rows: field((c) => num(c.cadence_per_week)) },
    basis === "followers"
      ? { title: "Engagements per 1,000 followers", rows: field((c) => { const r = rate(c); return r === null ? null : r * 1000; }) }
      : { title: "Engagement rate", rows: field(rate), show: (v: number) => formatRate(v, basis) },
  ], measure));
  // The total leaves LinkedIn out for every brand (public totals do not carry it), as the page says beside it.
  const linkedin = companies.some((c) => (num((c.comparison_metrics ?? c.rivaliq_metrics)?.by_network?.linkedin?.followers?.current) ?? 0) > 0);
  deck.chart("Audience and Output", "Followers and posts in the period", "audience", rankedChart("organic", [
    { title: linkedin ? "Followers, LinkedIn not counted" : "Followers", rows: field((c) => num((c.comparison_metrics ?? c.rivaliq_metrics)?.audience?.current)) },
    { title: "Posts in the period", rows: field((c) => num(c.post_count)) },
  ], measure));

  deck.cards("Gaps to Fill", "What we can test next", shownGaps(shown.gaps, input.feedback).map((g): Card => ({
    label: g.platform && g.platform !== "all" ? platformName(g.platform) : "All Platforms",
    body: paras([str(g.gap), str(g.why_it_matters), str(g.suggested_play) ? `Try: ${str(g.suggested_play)}` : ""]),
  })), { max: 3 });

  deck.cards("What Works for Others", "Patterns behind the field's best posts. Each title opens an example.", (Array.isArray(ai.winner_teardown) ? ai.winner_teardown : []).map((w: Any): Card => ({
    label: str(w?.competitor), body: paras([str(w?.pattern), str(w?.evidence)]), link: (Array.isArray(w?.example_post_urls) ? w.example_post_urls : []).find((u: unknown) => typeof u === "string") ?? null,
  })).filter((c: Card) => c.body), { max: 3 });

  deck.cards("Brand by Brand", "How each brand posts", (Array.isArray(ai.competitor_breakdowns) ? ai.competitor_breakdowns : []).map((b: Any): Card => ({
    label: str(b?.name), body: paras([str(b?.copy_style), str(b?.content_type_mix), str(b?.posting_frequency)]),
  })).filter((c: Card) => c.body), { max: 3 });

  const schedule = ai.recommended_schedule ?? {};
  const seen = str(ai.posting_time_insights?.summary);
  const picks = (o: unknown) => Object.entries((o && typeof o === "object" ? o : {}) as Record<string, unknown>).filter(([, v]) => Number(v) > 0);
  const each = (n: unknown) => `${n} post${Number(n) === 1 ? "" : "s"}`;
  deck.cards("When to Post", ai.recommended_schedule ? "The rhythm we suggest" : "When the field posts", [
    { label: "Days", body: lines(Object.keys(DAYS).flatMap((d) => picks(schedule.by_weekday).filter(([k]) => k === d).map(([, n]) => `${DAYS[d]}: ${each(n)}`))) },
    { label: `Hours, ${zoneWords(rd.aggregates?.time_zone)}`, body: lines(picks(schedule.by_hour).sort((a, b) => Number(a[0]) - Number(b[0])).map(([h, n]) => `${hour(Number(h))}: ${each(n)}`)) },
    { label: "Why", body: str(schedule.rationale) },
    { label: "What We Saw", body: ai.recommended_schedule ? seen : timingWords(seen) },
  ].filter((c) => c.body));
  deck.close();
  return deck.plan();
}

export const competitiveDeckName = (client: string, end: string | null) => [client, "Competitive Analysis", monthOf(end)].filter(Boolean).join(" | ");
