// Compact view of a client's latest competitive analysis, embedded in the
// monthly social report and the analytics page so competitive insight lives
// where the team already works, not only behind its own sidebar entry.
// Reads competitive_reports through RLS: clients see complete reports for
// their own company; staff see everything. Gaps the team has voted down are
// hidden here too; endorsed gaps are listed first.

import { COMPARED_RATE_LABEL, FOLLOWER_RATE_LABEL } from "@/lib/rateLabels";
import { useNavigate } from "react-router-dom";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadRetry } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { insightKey, partitionGaps, useInsightFeedback, type InsightFeedbackRow } from "@/hooks/useInsightFeedback";
import { useReportInsights } from "@/hooks/useReportInsights";
import { shownCompetitive, type ShownInsightsRow } from "../../../supabase/functions/_shared/reports/shownFields";
import { countOf, firstRunSentence, formatDate, formatRange, NO_DATA, platformName } from "@/lib/display";
import { useNextRun } from "@/lib/nextRun";
import { Prose, SummaryPoints } from "@/components/ui/prose";
import { InsightGrid } from "@/components/ui/insight-card";
import { Crosshair, ArrowRight, Lightbulb, ThumbsUp, Rss } from "lucide-react";
import { fetchNewestReadyCompetitive } from "@/lib/newestReadyCompetitive";
import { landscapeLabel } from "@/lib/competitiveStatus";
import { editedSuggestion } from "../../../supabase/functions/_shared/competitive/suggestionEdits";
import { basisOf, formatRate, rateNumber } from "../../../supabase/functions/_shared/competitive/rateFormat";
import { shareOfVoice } from "../../../supabase/functions/_shared/competitive/shareOfVoice";

const whole = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? NO_DATA : Math.round(n).toLocaleString());

function Tile({ label, value, sub, accent = false }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return <StatCard label={label} value={value} sub={sub} accent={accent} />;
}

export function CompetitiveSnapshot({
  clientId,
  takeaways,
}: {
  clientId: string;
  /** competitive_takeaways written into the monthly report by the social workflow, if any */
  takeaways?: string[] | null;
}) {
  const navigate = useNavigate();
  const { isMoburstStaff } = useAuth();
  const { rows: feedback, verdictFor, editFor } = useInsightFeedback(clientId);

  // Its own key: ReportView reads a different column set for its own summary,
  // and a shared key let whichever loaded first answer for both.
  // The newest analysis that passed its source checks. A run held back is
  // hidden behind the last ready one, as on every other competitive screen.
  const { data: latest, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["competitive-snapshot", clientId],
    queryFn: async () => {
      const { row } = await fetchNewestReadyCompetitive((from, to) => supabase
        .from("competitive_reports")
        .select("id, status, created_at, report_data, date_range_start, date_range_end")
        .eq("client_id", clientId)
        .eq("status", "complete")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to));
      return row;
    },
    enabled: !!clientId,
  });
  const nextRun = useNextRun(clientId, "competitive", !isLoading && !latest);
  // The report's insights, worked out from its figures (report_insights), in place of the model-written summary and gaps.
  const { data: insightsRow } = useReportInsights("competitive_reports", latest?.id);

  if (isLoading) return <Loading label="Loading competitive analysis" />;
  if (isError) return <LoadRetry context="competitive snapshot" error={error} onRetry={() => refetch()} />;

  if (!latest) {
    // What exists: when the first analysis runs, if one is scheduled. Never a setup step.
    // Never a blank tab (QA 15 Dec 2026, C-R2): when nothing is scheduled either, it says so in a sentence.
    if (nextRun.isLoading) return <Loading label="Loading competitive analysis" />;
    const first = firstRunSentence("competitive", nextRun.data);
    return <EmptyState icon={Crosshair} title="No competitive analysis yet" description={first || "It appears here once one is ready."} />;
  }
  // Read as every reader reads it: its insights where it has them, through the evidence limits (shownFields.ts).
  const shown = shownCompetitive(latest.report_data, insightsRow, { staff: isMoburstStaff });
  const rd: any = shown.report;
  const ai = rd.ai_analysis || {};
  const companies: any[] = rd.aggregates?.companies || [];
  const me = companies.find((c) => c.is_client);
  // A report made from the public profile reads shows its rate per 1,000 followers (rateFormat.ts).
  const byFollowers = basisOf(rd) === "followers";
  const rate = (n: number | null | undefined) => (n == null ? NO_DATA : formatRate(n, byFollowers ? "followers" : "impressions"));
  // Two different questions, and they used to share one answer. How many
  // competitors the analysis covers is every tracked company, the figure the
  // full report puts in its header, while an average is only meaningful over
  // the ones that actually posted. Counting the active subset in both places
  // made the snapshot say "3 competitors" and the report it links to say "4".
  const rivals = companies.filter((c) => !c.is_client);
  const active = rivals.filter((c) => c.post_count > 0);
  const avg = (f: (c: any) => number) => { const values = active.map(f).filter(n => typeof n === "number" && Number.isFinite(n)); return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; };
  const totalPosts = companies.reduce((s, c) => s + (c.post_count || 0), 0);
  const voice = shareOfVoice(me?.post_count, rivals.map((c) => c.post_count));
  const { visible } = partitionGaps<any>(shown.gaps, feedback);
  const gaps = visible.slice(0, 3);
  const period = rd.period?.start ? formatRange(rd.period) : latest.date_range_start ? formatRange({ start: latest.date_range_start, end: latest.date_range_end }) : "";

  return (
    <div className="space-y-section">
      {/* What this is and where to go from it, in one line with its two
          links right after it. It was a second glass band under the
          section's own band, with the links at the far edge. */}
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        <p className="t-secondary">
          {countOf(rivals.length, "competitor")}
          {/* The tracking setup's name is for staff, and stays out of an exported PDF. */}
          {isMoburstStaff && rd.landscape?.name ? <span data-print="hide">{` · ${landscapeLabel(rd.landscape.name)}`}</span> : null}
          {period ? ` · ${period}` : ""} · analyzed {formatDate(latest.created_at)}
        </p>
        <div className="flex gap-2 flex-wrap">
          {isMoburstStaff && (
            <Button variant="ghost" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/feed`)}>
              <Rss /> Latest competitor posts
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/reports/${latest.id}`)}>
            Full competitive report <ArrowRight />
          </Button>
        </div>
      </div>

      {/* Ids so the page rail can jump here: this block is the whole
          Competitive tab on both the monthly report and Analytics. */}
      {me && (
        <div id="snapshot-numbers" className="scroll-mt-[156px]"><StatGrid>
          {/* Measured figures only, each against the competitors' average, as on the full report. */}
          <Tile accent label="Avg engagement" value={me.post_count ? whole(me.engagement_avg) : NO_DATA} sub={`competitor average ${whole(avg((c) => c.engagement_avg))}`} />
          {voice !== null && <Tile label="Share of voice" value={`${Math.round(voice * 100)}%`} sub={`${me.post_count} of ${countOf(totalPosts, "post")}`} />}
          <Tile label="Cadence" value={`${me.cadence_per_week}/wk`} sub={`competitor average ${rivals.length ? `${(rivals.reduce((sum, c) => sum + c.cadence_per_week, 0) / rivals.length).toFixed(1)}/wk` : NO_DATA}`} />
          {/* Engagements divided by impressions, the same definition for every company. No impressions figure, no tile. */}
          {me.engagement_rate_avg != null && <Tile label={byFollowers ? FOLLOWER_RATE_LABEL : COMPARED_RATE_LABEL} value={rateNumber(me.engagement_rate_avg, byFollowers ? "followers" : "impressions")} sub={avg((c) => c.engagement_rate_avg) == null ? (byFollowers ? "engagements per post" : "engagements per impression") : `competitor average ${rate(avg((c) => c.engagement_rate_avg))}`} />}
        </StatGrid></div>
      )}

      {shown.summary.length > 0 && (
        <Card id="snapshot-summary" className="scroll-mt-[156px]"><CardContent className="pt-5">
          {/* The same summary as the full report, read as points there too (SummaryPoints). */}
          <SummaryPoints items={shown.summary} />
        </CardContent></Card>
      )}

      {Array.isArray(takeaways) && takeaways.length > 0 && (
        <div id="snapshot-takeaways" className="glass glass-accent p-card space-y-3 scroll-mt-[156px]">
          <div>
            <h3 className="t-h3">How this report used the competitive picture</h3>
            <p className="t-secondary">Drawn from the latest competitor analysis.</p>
          </div>
          <InsightGrid items={takeaways} />
        </div>
      )}

      {gaps.length > 0 && (
        <Card id="snapshot-gaps" className="scroll-mt-[156px]"><CardContent className="pt-5 space-y-3">
          <p className="t-subhead flex items-center gap-1.5"><Lightbulb className="h-3.5 w-3.5" /> Suggested tests</p>
          <div className="grid gap-inner grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))]">
            {gaps.map((g, i) => {
              const shownGap = editedSuggestion(g, editFor(g.gap));
              const play = shownGap.suggested_play;
              return (
              <div key={i} className="glass-inner p-inner space-y-2">
                <div className="flex gap-1.5 flex-wrap">
                  {g.platform && g.platform !== "all" && <Badge variant="outline">{platformName(g.platform)}</Badge>}
                  {verdictFor(g.gap) === "up" && <Badge className="gap-1"><ThumbsUp className="h-3 w-3" /> In the content plan</Badge>}
                </div>
                <p className="t-body font-medium text-white">{shownGap.gap}</p>
                {play && (
                  <div className="space-y-1">
                    <p className="t-subhead">Proposed test</p>
                    <Prose text={play} cards={false} />
                  </div>
                )}
              </div>
              );
            })}
          </div>
        </CardContent></Card>
      )}

      {ai.posting_time_insights?.empty_airtime && (
        <Card id="snapshot-airtime" className="scroll-mt-[156px]"><CardContent className="pt-5 space-y-1">
          <p className="t-subhead">Empty airtime</p>
          <Prose text={ai.posting_time_insights.empty_airtime} />
        </CardContent></Card>
      )}
    </div>
  );
}

/**
 * The compact block RunAnalysis sends to the social workflow so the monthly
 * report's synthesis knows the competitive picture. Kept small on purpose:
 * the prompt already carries Sprout + trend data. Team feedback is folded in:
 * down-voted gaps are removed and listed as suppressed, up-voted gaps are
 * listed as endorsed so the synthesis must address them.
 */
export function buildCompetitiveContext(
  reportRow: { created_at: string; report_data: unknown } | null | undefined,
  feedback?: InsightFeedbackRow[] | null,
  insights?: ShownInsightsRow | null,
) {
  if (!reportRow) return null;
  // Read as every reader reads it: its insights where it has them, through the evidence limits (shownFields.ts).
  const rd: any = shownCompetitive(reportRow.report_data, insights ?? null).report;
  const ai = rd.ai_analysis || {};
  const companies: any[] = rd.aggregates?.companies || [];
  const me = companies.find((c) => c.is_client);
  const rivals = companies.filter((c) => !c.is_client && c.post_count > 0);
  const voice = shareOfVoice(me?.post_count, rivals.map((c) => c.post_count));
  const rows = feedback || [];
  const verdict = new Map(rows.map((r) => [r.insight_key, r.verdict]));
  const edits = new Map(rows.map((r) => [r.insight_key, r.edited]));
  const gaps = (ai.gaps_for_client || []).filter((g: any) => verdict.get(insightKey(g.gap)) !== "down");
  const channelSummary = (c: any) =>
    Object.entries(c.by_channel || {}).map(([channel, b]: [string, any]) => ({
      channel,
      post_count: b.post_count,
      cadence_per_week: b.cadence_per_week,
      engagement_rate_avg: b.engagement_rate_avg,
      impressions_avg: b.impressions_avg ?? null,
    }));
  return {
    analyzed_at: reportRow.created_at,
    landscape: rd.landscape?.name || null,
    period: rd.period || null,
    benchmark_score: ai.benchmark_scorecard?.client_score ?? null,
    benchmark_dimensions: (ai.benchmark_scorecard?.dimensions || []).map((d: any) => ({ dimension: d.dimension, client: d.client, competitor_avg: d.competitor_avg })),
    share_of_voice_pct: voice === null ? null : Math.round(voice * 100),
    // How many competitors posted in the period: with none, only their followers compare (clientOverview.ts).
    competitors_posted: rivals.length,
    client: me
      ? { cadence_per_week: me.cadence_per_week, engagement_rate_avg: me.engagement_rate_avg, channel_mix: me.channel_mix, by_channel: channelSummary(me) }
      : null,
    competitors: rivals.map((c) => ({
      name: c.name,
      cadence_per_week: c.cadence_per_week,
      engagement_rate_avg: c.engagement_rate_avg,
      channel_mix: c.channel_mix,
      by_channel: channelSummary(c),
      top_hashtags: (c.top_hashtags || []).slice(0, 5).map((h: any) => h.key),
    })),
    executive_summary: ai.executive_summary || null,
    gaps: gaps.map((g: any) => { const e = editedSuggestion(g, edits.get(insightKey(g.gap))); return { gap: e.gap, platform: g.platform || "all", suggested_play: e.suggested_play, endorsed: verdict.get(insightKey(g.gap)) === "up" }; }),
    endorsed_gaps: rows.filter((r) => r.verdict === "up").map((r) => r.edited?.gap || r.gap_text || r.insight_key),
    suppressed_gaps: rows.filter((r) => r.verdict === "down").map((r) => r.gap_text || r.insight_key),
    winner_patterns: (ai.winner_teardown || []).map((w: any) => ({ competitor: w.competitor, pattern: w.pattern, example_post_urls: w.example_post_urls || [] })),
    posting_time: ai.posting_time_insights || null,
    recommended_schedule: ai.recommended_schedule || null,
  };
}
