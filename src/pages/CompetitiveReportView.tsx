import { COMPARED_RATE_LABEL, COMPARED_RATE_SHORT, FOLLOWER_RATE_LABEL, FOLLOWER_RATE_NOTE, FOLLOWER_RATE_SHORT, competitiveFigureWords } from "@/lib/rateLabels";
import { basisOf, formatRate, rateNumber } from "../../supabase/functions/_shared/competitive/rateFormat";
import { shareOfVoice } from "../../supabase/functions/_shared/competitive/shareOfVoice";
import { competitiveReportQuality } from "../../supabase/functions/_shared/competitive/reportEvidence";
// Renders one competitive_reports row (project step 11's in-app half).
//
// Open to client members for status='complete' rows via RLS, exactly like the
// social report view: the router does not guard this route, the policies do.
// The data shape is produced by the n8n workflow's Assemble Report Data node.
// One platform filter drives the field, the rhythm strips, the gaps and the
// top posts. Reports run before per-platform aggregation existed have no
// by_channel data, so the filter only appears when it can do something.

import { useEffect, useMemo, useRef, useState } from "react";
import { competitiveRecovery } from "@/lib/competitiveFlow";
import { cleanText, compactNumber, competitiveRunStatus, countOf, formatDate, formatDateTime, heldRunsOfPeriod, newerRowOfPeriod, NO_DATA, timeZoneName } from "@/lib/display";
import { StatCard, StatGrid, formatPercentChange } from "@/components/ui/stat-card";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { PageHeader } from "@/components/ui/page-header";
import { Segment, SegmentedGroup } from "@/components/ui/segmented";
import { displayCompanyName, nameifyDomains } from "@/lib/companyName";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadRetry } from "@/components/ui/load-error";
import { landscapeLabel } from "@/lib/competitiveStatus";
import { watchExpired, watchInterval } from "@/lib/runWatch";
import { useToast } from "@/hooks/use-toast";
import { mediaKind, mediaLabel, PostVisual, usePostPreviews, normalizePlatform, platformLabel } from "@/components/competitive/PostVisual";
import { PlatformIcon } from "@/lib/platform-config";
import { partitionGaps, useCompetitiveLearnings, useInsightFeedback } from "@/hooks/useInsightFeedback";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";
import { useReportInsights } from "@/hooks/useReportInsights";
import { shownCompetitive } from "../../supabase/functions/_shared/reports/shownFields";
import { toast as sonnerToast } from "sonner";
import { formatRange } from "@/lib/dateRange";
import { ReportActions } from "@/components/reports/ReportActions";
import { ExportPdfButton } from "@/components/reports/ExportPdfButton";
import { ReportSlidesButton } from "@/components/reports/ReportSlidesButton";
import { ReportDecks } from "@/components/reports/ReportDecks";
import { Prose, SummaryPoints } from "@/components/ui/prose";
import { PostCaption } from "@/components/reports/PostCaption";
import { BasedOn } from "@/components/reports/BasedOn";
import { Section, SectionNav } from "@/components/ui/section";
import { RankedBars } from "@/components/ui/bars";
import { ChangeCards } from "@/components/competitive/ChangeCards";
import { companiesFromReport, diffCompanies, pickComparableReport, reportPeriod as periodOf } from "@/lib/competitiveChanges";
import { comparisonScale, postReach } from "@/lib/competitiveMetrics";
import { editedSuggestion } from "../../supabase/functions/_shared/competitive/suggestionEdits";
import { SuggestionEditor } from "@/components/competitive/SuggestionEditor";
import { ArrowLeft, Crosshair, ExternalLink, Gauge, Lightbulb, Clock, Trophy, Hash, Layers, ThumbsUp, ThumbsDown, History, CalendarCheck, Eye, RotateCcw, Rss, Images, Users } from "lucide-react";

type TopPost = {
  authorship?: string;
  engagement: number; engagement_rate: number | null; est_impressions?: number | null; actual_impressions?: number | null; reach?: number; followers_at_publication?: number | null; views: number | null;
  applause?: number | null; conversation?: number | null; amplification?: number | null;
  text: string; url: string | null; image?: string | null; created: string | null; media_type: string; channel: string;
  /** RivalIQ's paid-promotion signal, Facebook posts only. */
  likely_boosted?: boolean;
};
/** A RivalIQ period total with the previous equal-length period beside it. */
type Both = { current: number | null; previous: number | null };
/**
 * A company's comparison figures: the client's from Sprout on every platform
 * Sprout covers (RivalIQ on one it does not), competitors' from RivalIQ and
 * the public LinkedIn source. `impressions` is what the engagement rate
 * divides by; metric_scopes.impressions says whether Sprout measured it.
 */
type RivalIQMetrics = {
  impressions?: Both;
  metric_scopes?: { impressions?: string };
  audience_as_of?: string;
  period?: { start: string; end: string };
  previous_period?: { start: string; end: string } | null;
  audience?: Both; engagement?: Both; estimated_impressions?: Both; posts?: Both; engagement_rate?: Both; likely_boosted_facebook_posts?: Both;
  by_network?: Record<string, { audience_as_of?: string; followers?: Both; posts?: Both; engagement?: Both; impressions?: Both; views?: Both; engagement_rate?: Both; likely_boosted?: Both; source?: string }>;
  daily?: Array<{ date: string; posts: number; engagement: number; audience: number }>;
};
type Bucket = {
  post_count: number; cadence_per_week: number; engagement_avg: number; engagement_rate_avg: number; impressions_avg?: number;
  views_total: number | null; impressions_total: number; reach_total?: number;
  by_weekday: Record<string, number>; by_hour: Record<string, number>;
  top_hashtags: Array<{ key: string; count: number }>; media_type_mix: Array<{ key: string; count: number }>;
  top_posts: TopPost[];
};
type Company = Bucket & {
  company_id: string; name: string; url: string | null; is_client: boolean; in_confirmed_top3: boolean;
  channel_mix: Array<{ key: string; count: number }>; by_channel?: Record<string, Bucket>;
  rivaliq_metrics?: RivalIQMetrics | null;
  comparison_metrics?: RivalIQMetrics | null;
  linkedin_metrics?: { provider: string; profile_url: string; posts: number; coverage: string };
};

const EMPTY: Bucket = { post_count: 0, cadence_per_week: 0, engagement_avg: 0, engagement_rate_avg: 0, impressions_avg: 0, views_total: 0, impressions_total: 0, by_weekday: {}, by_hour: {}, top_hashtags: [], media_type_mix: [], top_posts: [] };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** How often a run past the watch limit is checked: it should be closed by now, so once a minute is plenty. */
const LATE_RUN_CHECK_MS = 60_000;
/** Quick tries (5 s apart) of a held report's period read before the page shows the held state from the report's own row. */
const PERIOD_QUICK_TRIES = 6;
const HOURS = Array.from({ length: 24 }, (_, i) => String(i));
/** Heat and bar colors come from the theme tokens: the lime accent, and the second chart color for recommendations. */
const ACCENT = "--primary";
const RECOMMEND = "--chart-2";
const tint = (token: string, alpha = 1) => `hsl(var(${token}) / ${alpha})`;

/**
 * The busiest key in a set of counts, with its share of the total.
 *
 * The analysis used to write this out in prose ("extremely concentrated at
 * 18:00: 30/54 posts (56%)") for a grid the page is already drawing. Reading it
 * off the same counts puts the number where the grid is, and it stays true
 * when the platform filter changes, which a sentence written once does not.
 */
function peakOf(counts: Record<string, number> | undefined): { key: string; count: number; share: number } | null {
  const entries = Object.entries(counts || {}).filter(([, n]) => Number(n) > 0);
  if (entries.length === 0) return null;
  const total = entries.reduce((s, [, n]) => s + Number(n), 0);
  const [key, count] = entries.reduce((best, e) => (Number(e[1]) > Number(best[1]) ? e : best));
  return { key, count: Number(count), share: total ? Number(count) / total : 0 };
}

/** The dates an audience figure was read on ("2026-10-06 / 2026-10-07"), as words. */
const asOf = (value: string) => value.split(" / ").map((d) => formatDate(d.trim())).filter(Boolean).join(" and ");
const fmt = (n: number | null | undefined) => (n == null ? NO_DATA : Math.round(n).toLocaleString());

function bucketFor(c: Company, plat: string): Bucket {
  if (plat === "all") return c;
  const entry = Object.entries(c.by_channel || {}).find(([k]) => normalizePlatform(k) === plat);
  return entry ? entry[1] : EMPTY;
}

/**
 * Heat cells for a set of buckets (weekdays, hours). The track is a grid capped
 * at `cell` px rather than a row of fixed-width boxes, so a 24-hour strip shrinks
 * to fit its card instead of running past the edge and being clipped by the glass
 * surface on laptop widths.
 */
function HeatStrip({ counts, keys, labelEvery = 1, cell = 24, color = ACCENT }: { counts: Record<string, number>; keys: string[]; labelEvery?: number; cell?: number; color?: string }) {
  const max = Math.max(1, ...keys.map((k) => Number(counts?.[k]) || 0));
  return (
    <div className="grid gap-[3px] w-full min-w-0" style={{ gridTemplateColumns: `repeat(${keys.length}, minmax(0, ${cell}px))` }}>
      {keys.map((k, i) => {
        const v = Number(counts?.[k]) || 0;
        return (
          <div key={k} className="flex flex-col items-center gap-1 min-w-0" title={`${k}: ${v} post${v === 1 ? "" : "s"}`}>
            <div className="h-6 w-full rounded-[8px]" style={{ backgroundColor: tint(color, v ? 0.18 + 0.82 * (v / max) : 0.06) }} />
            {i % labelEvery === 0 && <span className="t-secondary leading-none">{k}</span>}
          </div>
        );
      })}
    </div>
  );
}

function Kpi({ label, value, sub, accent = false }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return <StatCard label={label} value={value} sub={sub} accent={accent} />;
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[rgba(255,255,255,0.06)] t-body">{children}</span>;
}

const Seg = Segment;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="t-body font-semibold leading-tight">{value}</p>
      <p className="t-subhead leading-tight">{label}</p>
    </div>
  );
}

/** One figure in a company tile. `exact` goes in the tooltip when the shown value is rounded. */
function TileStat({ value, label, exact }: { value: string; label: string; exact?: string }) {
  return (
    <div className="min-w-0">
      <p className="t-h1 tabular-nums break-words" title={exact && exact !== value ? exact : undefined}>{value}</p>
      <p className="t-secondary">{label}</p>
    </div>
  );
}

/** A labelled note in a company tile: the label over the passage, not inside it. */
function TileNote({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <dt className="t-subhead">{label}</dt>
      <dd className="t-body mt-0.5">{text}</dd>
    </div>
  );
}

const deltaPct = (v: Both | null | undefined): number | null => (v && v.current != null && v.previous != null && v.previous > 0 ? ((v.current - v.previous) / v.previous) * 100 : null);
const fmtDelta = formatPercentChange;

/**
 * A period total with its change against the previous period.
 *
 * Only the client's own rows carry a sign colour. A competitor's engagement
 * halving is not bad news for the client, so colouring it red would read the
 * wrong way round; competitor movement stays neutral, as it does on the change
 * cards. A change that rounds to zero wears no colour either.
 */
const FORMAT_LABELS: Record<string, string> = { photo: "Image", image: "Image", video: "Video", reel: "Video", carousel: "Carousel", album: "Carousel", document: "Document", text: "Text", link: "Link", poll: "Poll" };

/** The format mix in plain labels, with photo and image counted together and unrecognized types as Other. */
function formatMix(mix: Array<{ key: string; count: number }>): Array<{ label: string; count: number }> {
  const totals = new Map<string, number>();
  for (const m of mix) {
    const label = FORMAT_LABELS[String(m.key).toLowerCase()] ?? "Other";
    totals.set(label, (totals.get(label) ?? 0) + m.count);
  }
  return [...totals].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || (a.label === "Other" ? 1 : b.label === "Other" ? -1 : 0));
}


function MetricRow({ label, value, format = compactNumber, signed = false }: { label: string; value: Both | null | undefined; format?: (v: number) => string; signed?: boolean }) {
  if (!value || value.current == null) return null;
  const change = deltaPct(value);
  const rounded = change == null ? null : Number(fmtDelta(change).replace(/[+%]/g, ""));
  const tone = !signed || !rounded ? "" : change! > 0 ? "text-success" : "text-destructive";
  return (
    <div className="min-w-0">
      <p className="t-body font-semibold leading-tight">
        {format(value.current)}
        {change != null && <span className={`t-label ml-1.5 ${tone}`}>{fmtDelta(change)}</span>}
      </p>
      <p className="t-subhead leading-tight">{label}</p>
    </div>
  );
}

export default function CompetitiveReportView() {
  const { id: clientId, reportId } = useParams();
  const navigate = useNavigate();
  const { isMoburstStaff } = useAuth();
  const { toast } = useToast();
  const [plat, setPlat] = useState("all");
  const [showHidden, setShowHidden] = useState(false);
  // The suggestion whose last vote was refused, and whether the last Remove on a learning was.
  const [notVoted, setNotVoted] = useState<string | null>(null);
  const [notRemoved, setNotRemoved] = useState(false);
  const [now, setNow] = useState(Date.now);
  const printRef = useRef<HTMLDivElement>(null);
  const { rows: feedback, verdictFor, vote, editFor, saveEdit, resetEdit } = useInsightFeedback(clientId);
  const { learnings, remove: removeLearning } = useCompetitiveLearnings(clientId, isMoburstStaff);

  const { data: report, isLoading, isError, error: reportError, refetch } = useQuery({
    queryKey: ["competitive-report", clientId, reportId],
    queryFn: async () => {
      // The URL's client is part of the question: another client's report is a missing one here.
      const { data, error } = await supabase.from("competitive_reports").select("*").eq("id", reportId!).eq("client_id", clientId!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!reportId && !!clientId,
    // Polls a running report every 5 seconds inside the watch limit. Past it
    // the abandoned-run sweep should have closed the run, so the page checks
    // once a minute and shows where the run stands when the sweep has acted;
    // a person is never asked to reload.
    refetchInterval: (query) => {
      const running = query.state.data?.status === "running";
      return watchInterval(running, query.state.data?.created_at, 5000) || (running ? LATE_RUN_CHECK_MS : false);
    },
    refetchIntervalInBackground: true,
  });

  const { data: client } = useQuery({
    queryKey: ["client", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id, name").eq("id", clientId!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!clientId,
  });

  // Change detection: the complete report on the same competitor set covering the latest
  // period before this one is the baseline for "Since the last report".
  const { data: priorReports } = useQuery({
    queryKey: ["competitive-report-prior", clientId, report?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("competitive_reports")
        .select("id, created_at, date_range_start, date_range_end, report_data")
        .eq("client_id", clientId!)
        .eq("status", "complete")
        .neq("id", report!.id)
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return data || [];
    },
    enabled: !!clientId && !!report?.id,
  });

  // The runs of this report's period: a newer complete row means its redo came; a row with no redo decision (made before the dispatch wrote one) is read by its period's held count, as the history list reads it.
  const periodReadable = !!clientId && !!report?.id && !!report?.date_range_start && !!report?.date_range_end;
  const heldReport = !!report && ["complete", "completed", "done"].includes(String(report.status ?? "").toLowerCase()) && !competitiveReportQuality(report.report_data).ready;
  const { data: periodRuns, isSuccess: periodRead, isError: periodFailed, errorUpdateCount: periodTries } = useQuery({
    queryKey: ["competitive-report-period-runs", clientId, report?.date_range_start, report?.date_range_end],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("competitive_reports")
        .select("id, status, created_at, duration_minutes, date_range_start, date_range_end, report_data")
        .eq("client_id", clientId!)
        .eq("date_range_start", report!.date_range_start)
        .eq("date_range_end", report!.date_range_end)
        .eq("status", "complete")
        .order("created_at", { ascending: false })
        .limit(8);
      if (error) throw error;
      return data || [];
    },
    // Only a held report needs its period's runs; a ready one says everything on its own row.
    enabled: periodReadable && heldReport,
    // A read that did not answer keeps trying; the held label waits for it,
    // for PERIOD_QUICK_TRIES tries, then reads again once a minute.
    refetchInterval: (q) => (q.state.status !== "error" ? false : q.state.errorUpdateCount < PERIOD_QUICK_TRIES ? 5000 : 60_000),
  });
  // QA 22 Nov 2026 (P19-1): a period read that kept failing left the page on
  // "Loading report" for good, read every 5 s. After the quick tries the held
  // state is shown from the report's own row (heldRunsOfPeriod counts it alone).
  const periodAnswered = periodRead || (periodFailed && periodTries >= PERIOD_QUICK_TRIES);

  // The report's insights, worked out from its figures (report_insights), in place of the model-written summary and gaps.
  const { data: insightsRow } = useReportInsights("competitive_reports", report?.id);
  // Read as every reader reads it: its insights where it has them, its own fields otherwise, through the evidence limits (shownFields.ts).
  const shown = useMemo(() => shownCompetitive(report?.report_data, insightsRow, { staff: isMoburstStaff }), [report?.report_data, insightsRow, isMoburstStaff]);
  const rd: any = shown.report;
  useEffect(() => {
    if (!report || !['failed', 'running'].includes(report.status)) return;
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [report?.status]);
  const heldRuns = report ? heldRunsOfPeriod(report as any, periodRuns as any[]) : 1;
  const newerRow = report ? newerRowOfPeriod(report as any, periodRuns as any[]) : false;
  const recovery = competitiveRecovery(report?.report_data, isMoburstStaff, report?.created_at, heldRuns, { durationMinutes: report?.duration_minutes, newerRow });
  // A report made from the public profile reads compares engagements per post per 1,000 followers (rateFormat.ts);
  // every other report keeps its percent per impression. It has no impressions at all.
  const basis = basisOf(rd);
  const byFollowers = basis === "followers";
  const rate = (n: number | null | undefined, views = false) => (n == null ? NO_DATA : formatRate(n, basis, { views }));
  const views = (channel: unknown) => byFollowers && /tiktok|youtube/i.test(String(channel || ""));
  // Beside a label that says "per 1,000 followers" the figure stands alone; in a sentence it carries its words (rateFormat.ts).
  const figure = (n: number | null | undefined) => (n == null ? NO_DATA : rateNumber(n, basis));
  const rateLabel = byFollowers ? FOLLOWER_RATE_LABEL : COMPARED_RATE_LABEL;
  const rateShort = byFollowers ? FOLLOWER_RATE_SHORT : COMPARED_RATE_SHORT;
  const ai = rd.ai_analysis || {};
  const companies: Company[] = rd.aggregates?.companies || [];
  const previous = useMemo(() => (report ? pickComparableReport(report as any, (priorReports || []) as any[]) : null), [report, priorReports]);
  const changes = useMemo(() => (previous ? diffCompanies(companiesFromReport(previous.report_data), companiesFromReport(rd)) : []), [previous, rd]);
  // Chapter numerals follow the sections actually present: each band takes the next number in render order.

  // Every post the report carries, keyed by URL, for example-post lookups and previews.
  const allPosts = useMemo(() => {
    const map = new Map<string, TopPost & { company: string }>();
    for (const c of companies) {
      const lists = [c.top_posts || [], ...Object.values(c.by_channel || {}).map((b) => b.top_posts || [])];
      for (const list of lists) for (const p of list) if (p.url && !map.has(p.url)) map.set(p.url, { ...p, company: c.name });
    }
    return map;
  }, [companies]);
  // Every post goes through post-preview: posts without a creative get one
  // resolved, posts with an expiring CDN link get a durable copy.
  const previewItems = useMemo(() => Array.from(allPosts.values()).map((p) => ({ url: p.url, image: p.image || null, mediaType: p.media_type })), [allPosts]);
  const { previews } = usePostPreviews(previewItems);

  const platforms = useMemo(() => {
    const totals = new Map<string, number>();
    for (const c of companies) {
      for (const [k, b] of Object.entries(c.by_channel || {})) {
        const key = normalizePlatform(k);
        if (key) totals.set(key, (totals.get(key) || 0) + (b.post_count || 0));
      }
    }
    return Array.from(totals.entries()).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }, [companies]);
  const hasChannels = platforms.length > 0;
  const effectivePlat = plat !== "all" && platforms.includes(plat) ? plat : "all";

  if (isLoading) return <AppLayout title="Competitive analysis"><Loading label="Loading report" /></AppLayout>;
  // A failed request is not a missing report: say it failed and offer a retry.
  if (isError) {
    return (
      <AppLayout title="Competitive analysis">
        <LoadRetry context="competitive report" error={reportError} onRetry={() => refetch()} />
      </AppLayout>
    );
  }
  if (!report) {
    return (
      <AppLayout title="Competitive analysis">
        <EmptyState icon={Crosshair} title="Report not available" description="It may still be running, or you may not have access to it." />
      </AppLayout>
    );
  }

  // One status per run, from the whole row: running, ready, held back, or
  // scheduled to run again. Clients see ready analyses only.
  const runStatus = competitiveRunStatus(report, { isStaff: isMoburstStaff }, Date.now(), heldRuns, { newerRow });
  // A held run reads "Being redone" or "Not shared" by its period's rows: the first thing shown is the true state, so it loads until they answer.
  if (runStatus.state === "held" && periodReadable && !periodAnswered) return <AppLayout title="Competitive analysis"><Loading label="Loading report" /></AppLayout>;
  if (runStatus.hidden) return <AppLayout title="Competitive analysis">
    <EmptyState icon={Crosshair} title="Report not available" description="It appears here when it is ready." />
  </AppLayout>;
  if (runStatus.state === "running") return <AppLayout title="Competitive analysis" description="This analysis is still being written.">
    <Card><CardContent className="space-y-3">
    <Loading label="Competitive analysis in progress" />
    {watchExpired(report.created_at, now) ? (
      <p className="t-secondary" role="status">This analysis is taking longer than usual. This page keeps checking and shows it here when it is ready.</p>
    ) : (
      <p className="t-secondary">Allow up to 90 minutes. This page updates automatically when the report is ready.</p>
    )}
    <Button variant="outline" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/reports`)}>Back to report history</Button>
    </CardContent></Card>
  </AppLayout>;
  if (runStatus.state === "held") {
    // The checks' own reasons are for the logs, never the page.
    console.info("[competitive report held]", competitiveReportQuality(report.report_data).reasons);
    return <AppLayout title={recovery.title} description="This analysis is not shared with the client.">
      <Card><CardContent className="space-y-4">
        <p className="t-body">{recovery.detail}</p>
        {report.date_range_start && report.date_range_end && <p className="t-secondary">Period: {formatRange({start: report.date_range_start, end: report.date_range_end})}</p>}
        <Button variant="outline" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/reports`)}>Back to reports</Button>
      </CardContent></Card>
    </AppLayout>;
  }
  if (runStatus.state === "scheduled") return <AppLayout title="Competitive analysis">
    <EmptyState
      icon={Crosshair}
      title="Report not available"
      description="It appears here when it is ready."
      action={<Button variant="outline" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/reports`)}>Back to report history</Button>}
    />
  </AppLayout>;
  const me = companies.find((c) => c.is_client) || null;
  const rivals = companies.filter((c) => !c.is_client).sort((a, b) => b.post_count - a.post_count);
  const meB = me ? bucketFor(me, effectivePlat) : null;
  const rivalBuckets = rivals.map((c) => ({ c, b: bucketFor(c, effectivePlat) }));
  const activeRivals = rivalBuckets.filter((x) => x.b.post_count > 0);
  const avgCadence = rivalBuckets.length ? rivalBuckets.reduce((sum, x) => sum + x.b.cadence_per_week, 0) / rivalBuckets.length : 0;
  const avg = (f: (b: Bucket) => number) => { const values = activeRivals.map(x => f(x.b)).filter(n => typeof n === "number" && Number.isFinite(n)); return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; };
  const totalPosts = (meB?.post_count || 0) + rivalBuckets.reduce((s, x) => s + x.b.post_count, 0);
  const voice = shareOfVoice(meB?.post_count, rivalBuckets.map((x) => x.b.post_count));
  const scorecard = ai.benchmark_scorecard;
  const period = rd.period?.start ? formatRange(rd.period) : report.date_range_start ? formatRange({ start: report.date_range_start, end: report.date_range_end }) : "";
  const clientName = client?.name || rd.aggregates?.client_name || "Client";
  const ordered = [...(me ? [me] : []), ...rivals];

  const gapsForPlatform = shown.gaps.filter((g: any) => effectivePlat === "all" || !g.platform || g.platform === "all" || normalizePlatform(g.platform) === effectivePlat);
  const { visible: gaps, hidden: hiddenGaps } = partitionGaps<any>(gapsForPlatform, feedback);
  const schedule = ai.recommended_schedule;
  // Posting hours were counted in the zone stored with the report (the client's); a report with none counted in UTC.
  const hourZone = rd.aggregates?.time_zone ? timeZoneName(rd.aggregates.time_zone) : "UTC";

  // RivalIQ's own period totals (runs from 2026-09-06 onward), for the whole
  // landscape or for the filtered network.
  const netKey = effectivePlat === "x" ? "twitter" : effectivePlat;
  // Whether a company's impressions here were measured (the client's Sprout figures) rather than estimated.
  const measuredImpressions = (c: Company) => effectivePlat === "all"
    ? c.comparison_metrics?.metric_scopes?.impressions === "sprout"
    : c.comparison_metrics?.by_network?.[netKey]?.source === "sprout";
  const metricsFor = (c: Company) => {
    const m = c.comparison_metrics || c.rivaliq_metrics;
    if (!m) return null;
    if (effectivePlat === "all") return { audience: m.audience, audience_as_of:m.audience_as_of, engagement: m.engagement, impressions: m.impressions ?? m.estimated_impressions, measured: measuredImpressions(c), posts: m.posts, boosted: m.likely_boosted_facebook_posts, by_network: m.by_network || {} };
    const n = m.by_network?.[netKey];
    if (!n) return null;
    return { audience: n.followers, audience_as_of:n.audience_as_of, engagement: n.engagement, impressions: n.impressions, measured: measuredImpressions(c), posts: n.posts, boosted: n.likely_boosted, by_network: {} as NonNullable<RivalIQMetrics["by_network"]> };
  };
  const withMetrics = ordered.map((c) => ({ c, m: metricsFor(c) })).filter((x) => x.m) as { c: Company; m: NonNullable<ReturnType<typeof metricsFor>> }[];
  const hasMetrics = withMetrics.length > 0;
  const meM = me ? metricsFor(me) : null;
  // Staff and admins see which networks the followers total adds up and that engagements are public ones; clients see the screen as before.
  const figureWords = competitiveFigureWords({ staff: isMoburstStaff, byFollowers, byNetwork: meM?.by_network, name: platformLabel });
  const followersRows = withMetrics.filter((x) => x.m.audience && x.m.audience.current > 0).map((x) => ({ key: x.c.company_id, label: displayCompanyName(x.c.name), name: x.c.name, value: x.m.audience!.current, emphasized: x.c.is_client }));
  const previousPeriod = (me?.comparison_metrics || me?.rivaliq_metrics)?.previous_period;
  const previousDays = previousPeriod ? Math.round((Date.parse(previousPeriod.end) - Date.parse(previousPeriod.start)) / 86400000) + 1 : null;
  // RivalIQ answers "No Prediction" for most Facebook pages, and the signal does
  // not exist off Facebook at all, so only explain it when a company actually
  // has boosted posts to show.
  const anyBoosted = withMetrics.some((x) => (x.m.boosted?.current || 0) > 0);

  /**
   * The teardowns worth showing under the current filter.
   *
   * The pattern is written across platforms but the posts that prove it carry
   * a channel, so a filter keeps only the examples on that platform and drops
   * a teardown whose proof is all somewhere else. Reading a Facebook teardown
   * while the page says TikTok was the confusing part.
   */
  const teardowns = (Array.isArray(ai.winner_teardown) ? ai.winner_teardown : [])
    .map((w: any) => {
      const all: Array<{ url: string; post?: TopPost }> = (w.example_post_urls || []).slice(0, 6).map((u: string) => ({ url: u, post: allPosts.get(u) }));
      const examples = effectivePlat === "all" ? all.slice(0, 3) : all.filter((ex) => normalizePlatform(ex.post?.channel || "") === effectivePlat).slice(0, 3);
      return { ...w, examples };
    })
    .filter((w: any) => effectivePlat === "all" || w.examples.length > 0);

  /** The analysis's note for this company on the filtered platform, when it wrote one. */
  const platformNoteFor = (name: string) =>
    effectivePlat === "all"
      ? undefined
      : (breakdownFor(name)?.platform_notes || []).find((n: any) => normalizePlatform(n.platform) === effectivePlat)?.note;

  /**
   * Every section says what it is showing, once a filter is on.
   *
   * Marking only the four sections a filter cannot narrow still left the
   * reader working out the rest by elimination. Now each section carries its
   * own scope: the platform in the accent, or "All platforms" in grey for the
   * parts the analysis writes once for the whole account.
   */
  const scopeTag = (scoped: boolean) => {
    if (effectivePlat === "all") return undefined;
    return scoped ? (
      <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 t-label !text-[#b9e045] bg-[rgba(185,224,69,0.12)] border border-[rgba(185,224,69,0.3)] whitespace-nowrap">
        <PlatformIcon platform={effectivePlat} className="h-3 w-3" /> {platformLabel(effectivePlat)} only
      </span>
    ) : (
      <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 t-label bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.12)] whitespace-nowrap">
        All platforms
      </span>
    );
  };
  const acrossAll = scopeTag(false);

  // Every creative a company ran in the period (all channels, or the filtered
  // one), for the mood board grids.
  const moodPosts = (c: Company): TopPost[] => {
    const seen = new Set<string>();
    const out: TopPost[] = [];
    const lists = [bucketFor(c, effectivePlat).top_posts || [], ...(effectivePlat === "all" ? Object.values(c.by_channel || {}).map((b) => b.top_posts || []) : [])];
    for (const list of lists) for (const p of list) { const k = p.url || p.text; if (!k || seen.has(k)) continue; seen.add(k); out.push(p); }
    return out.slice(0, 16);
  };

  /**
   * Which sections this report has, and the order they read in.
   *
   * With a platform selected the page splits in two: everything the filter
   * narrows comes first, then a divider, then the parts the analysis writes
   * once for the whole account. Mixing the two down one column is what made
   * the filter hard to trust, and a tag on each header was not enough on its
   * own. Numbering, the rail and the layout all read from this list, so they
   * cannot disagree.
   */
  const present: Record<string, boolean> = {
    summary: shown.summary.length > 0,
    changes: !!previous,
    scorecard: (scorecard?.dimensions?.length || 0) > 0,
    field: companies.length > 0,
    audience: hasMetrics,
    rhythm: ordered.some((c) => bucketFor(c, effectivePlat).post_count > 0),
    // A client has nothing to read when every suggestion was hidden, so the section is staff-only then (QA 15 Dec 2026, C-R4).
    gaps: gaps.length > 0 || (isMoburstStaff && hiddenGaps.length > 0),
    wins: teardowns.length > 0 || (effectivePlat !== "all" && Array.isArray(ai.winner_teardown) && ai.winner_teardown.length > 0),
    moodboards: ordered.some((c) => moodPosts(c).length > 0),
    posts: ordered.some((c) => bucketFor(c, effectivePlat).top_posts?.length),
  };
  const SCOPED_IDS = ["rhythm", "field", "audience", "gaps", "wins", "moodboards", "posts"];
  const WIDE_IDS = ["summary", "changes", "scorecard"];
  // Posting rhythm sits right after the standing (Lital, 13 Oct).
  const NATURAL_IDS = ["summary", "changes", "scorecard", "rhythm", "field", "audience", "gaps", "wins", "moodboards", "posts"];
  const displayIds = (effectivePlat === "all" ? NATURAL_IDS : [...SCOPED_IDS, ...WIDE_IDS]).filter((id) => present[id]);
  /** The section's number in the order it is read. */
  const num = (id: string) => displayIds.indexOf(id) + 1;
  /** Its place in the flex column, so a filter can reorder without moving the markup. */
  const orderOf = (id: string) => (displayIds.indexOf(id) + 1) * 10;
  const firstWideId = displayIds.find((id) => WIDE_IDS.includes(id));
  const showZoneBreak = effectivePlat !== "all" && !!firstWideId;


  const castVote = async (g: any, verdict: "up" | "down") => {
    setNotVoted(null);
    try {
      await vote({ gapText: g.gap, platform: g.platform || null, verdict, reportId: report.id });
      if (verdict === "down" && verdictFor(g.gap) !== "down") {
        toast({ title: "Suggestion hidden", description: `It will not be proposed again for ${clientName}. Restore it from "hidden suggestions" if you change your mind.` });
      } else if (verdict === "up" && verdictFor(g.gap) !== "up") {
        toast({ title: "Marked to implement", description: "The next monthly report and the weekly calendar plans will address this gap." });
      }
    } catch (e: any) {
      // Sent again quietly already; the suggestion shows the verdict that is stored, and says this one is not saved.
      console.warn("[suggestion feedback] not saved yet", e);
      setNotVoted(g.gap);
    }
  };

  const hasContent = (p: TopPost) => !!(p.url || p.text || p.image);
  const postCard = (p: TopPost, key: string) => (
    <div key={key} data-pdf-unit className="glass-inner p-4 space-y-2.5 h-full flex flex-col">
      {p.authorship === "collaboration" && <Badge variant="secondary" className="self-start">Company collaboration</Badge>}
      <PostVisual url={p.url} image={p.image} preview={p.url ? previews[p.url] : null} mediaType={p.media_type} platform={p.channel} maxHeight="26rem" />
      <PostCaption text={p.text ? cleanText(p.text) : ""} empty={normalizePlatform(p.channel) === "x" || normalizePlatform(p.channel) === "twitter" ? "X posts arrive without a caption or link." : "No caption provided."} />
      {/* Ranked by engagements, so that number leads; the rate is engagements
          divided by the impressions (or views) shown beside it, or not shown. */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        {p.engagement != null && <Stat label="Engagements" value={fmt(p.engagement)} />}
        {(() => {
          const reach = postReach(p);
          return reach ? <Stat label={reach.kind === "views" ? "Views" : reach.kind === "impressions" ? "Impressions" : "Est. impressions"} value={fmt(reach.value)} /> : null;
        })()}
        {p.engagement_rate != null && <Stat label={views(p.channel) ? "Per 1,000 views" : rateShort} value={figure(p.engagement_rate)} />}
        {(p.followers_at_publication ?? p.reach) != null && <Stat label="Followers at publication" value={fmt((p.followers_at_publication ?? p.reach)!)} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 t-secondary mt-auto">
        {(p.applause || p.conversation || p.amplification) ? (
          <span title="Likes and reactions · comments · shares">{fmt(p.applause || 0)} likes · {fmt(p.conversation || 0)} comments · {fmt(p.amplification || 0)} shares</span>
        ) : <span />}
        <span className="flex items-center gap-2">
          {p.likely_boosted && <Badge variant="secondary" title="Estimated to be paid promotion on Facebook">Likely boosted</Badge>}
          {formatDate(p.created ? String(p.created).slice(0, 10) : null)}
        </span>
      </div>
    </div>
  );

  /** The analysis's written notes for one company, matched by name. */
  const breakdownFor = (name: string) =>
    (ai.competitor_breakdowns || []).find((x: any) => (x.name || "").toLowerCase() === name.toLowerCase());

  /** The dimensions the analysis describes in words, one row each. */
  const breakdownRows = (
    [
      { label: "Copy", key: "copy_style" },
      { label: "Look", key: "design_look" },
      { label: "Mix", key: "content_type_mix" },
    ] as const
  )
    .map((row) => ({
      label: row.label,
      // Under a filter the platform note wins where the analysis wrote one;
      // otherwise the overall read stands, marked as such in the caption.
      valueFor: (name: string) =>
        (effectivePlat !== "all" && row.key === "content_type_mix"
          ? platformNoteFor(name)
          : undefined) ?? (breakdownFor(name)?.[row.key] as string | undefined),
    }))
    .filter((row) => ordered.some((c) => row.valueFor(c.name)));

  // The running order for the rail. It drops whatever this report does not
  // have, so every section can be listed unconditionally.
  const SECTION_LABELS: Record<string, string> = {
    summary: "Summary",
    changes: "Since last report",
    scorecard: "Standing",
    field: "Company comparison",
    audience: "Audience",
    rhythm: "Posting rhythm",
    gaps: "Suggested tests",
    wins: "Content examples",
    moodboards: "Mood boards",
    posts: "Top posts",
  };
  // Same order the page reads in, so the rail matches a filtered page too.
  const navItems = displayIds.map((id) => ({ id, label: SECTION_LABELS[id] }));

  return (
    <AppLayout nav={<SectionNav items={navItems} />}>
      <div ref={printRef} className="flex flex-col gap-section">

        {/* The line where the filtered half of the report ends. Everything above
            it is the platform you picked; everything below is written once for
            the whole account and cannot be narrowed. */}
        {showZoneBreak && (
          <div
            className="flex items-center gap-4 pt-2"
            style={{ order: (displayIds.indexOf(firstWideId!) + 1) * 10 - 5 }}
          >
            <div className="h-px flex-1 bg-[rgba(255,255,255,0.10)]" />
            <p className="t-subhead whitespace-nowrap">
              Below this line: written across all platforms
            </p>
            <div className="h-px flex-1 bg-[rgba(255,255,255,0.10)]" />
          </div>
        )}

        {/* Hero: the shared page header, kept inside the exported area so the
            PDF opens with it. */}
        <PageHeader
          back={
            <Button data-print="hide" variant="ghost" size="sm" className="-ml-2 border-0 bg-transparent" onClick={() => navigate(isMoburstStaff ? `/clients/${clientId}/competitive/run` : "/")}>
              <ArrowLeft /> Back
            </Button>
          }
          title={`${clientName} vs. the field`}
          meta={
          <div className="w-full space-y-2">
            <div className="flex items-center gap-2 flex-wrap t-secondary">
              <Badge variant={runStatus.variant}>{runStatus.label}</Badge>
              {period && <Chip>{period}{rd.period?.days ? ` · ${rd.period.days} days` : ""}</Chip>}
              {/* Sources and the tracking setup's name are for the account team,
                  and stay out of a PDF they export for the client. */}
              {isMoburstStaff && rd.landscape?.name && <span data-print="hide"><Chip>{rd.source === "public" ? "Public profiles" : `Competitor tracking · ${landscapeLabel(rd.landscape.name)}`}</Chip></span>}
              {isMoburstStaff && companies.some((c: Company) => c.linkedin_metrics) && <span data-print="hide"><Chip>LinkedIn collected</Chip></span>}
              {effectivePlat !== "all" && <Chip>{platformLabel(effectivePlat)} only</Chip>}
            </div>
            {/* The competitors, by name, before anything else is read. */}
            {rivals.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <span className="t-label uppercase tracking-wider">Compared with</span>
                {rivals.map((r) => (
                  <button
                    key={r.company_id}
                    type="button"
                    title={`${r.name}: jump to it`}
                    // QA 22 Nov 2026 (P19-2): a rival with no top posts (none at all, or none on the platform
                    // filtered to) has no posts section; the chip goes to its card in Company comparison then.
                    onClick={() => (document.getElementById(`company-posts-${r.company_id}`) ?? document.getElementById(`company-card-${r.company_id}`))?.scrollIntoView({ behavior: "smooth", block: "start" })}
                    className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 t-body font-semibold text-white hover:border-[#b9e045]/50"
                  >
                    {displayCompanyName(r.name)}
                  </button>
                ))}
              </div>
            )}
            <p className="t-label">Analyzed {formatDateTime(report.created_at)}.{byFollowers ? " Every company is measured from its public profiles." : " Client impressions are measured; competitor impressions are estimates."}</p>
          </div>
          }
          actions={
          <div data-print="hide" className="flex gap-2 flex-wrap">
            <Button variant="ghost" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/reports`)}><History /> All runs</Button>
            {isMoburstStaff && (
              <Button variant="ghost" size="sm" onClick={() => navigate(`/clients/${clientId}/competitive/feed`)}><Rss /> Latest posts</Button>
            )}
            {isMoburstStaff && <ReportSlidesButton reportId={report.id} kind="competitive" />}
            <ExportPdfButton contentRef={printRef} filename={`${clientName.replace(/[^a-z0-9]+/gi, "_")}_competitive_${period ? period.replace(/[^a-z0-9]+/gi, "_") : report.id.slice(0, 8)}`} title={`${clientName} vs. the field${period ? ` (${period})` : ""}`} />
            <ReportActions
              report={report as any}
              kind="competitive"
              onDeleted={() => navigate(`/clients/${clientId}/competitive/reports`)}
            />
          </div>
          }
        />

        {/* Finished decks saved from Claude, for anyone who sees the report. */}
        <ReportDecks reportId={report.id} kind="competitive" />

        {/* Platform filter */}
        {hasChannels && (
          <div data-print="hide" className="glass px-card py-3 flex items-center gap-3 flex-wrap">
            <SegmentedGroup label="Platform">
              <Seg active={effectivePlat === "all"} onClick={() => setPlat("all")}>All platforms</Seg>
              {platforms.map((k) => <Seg key={k} active={effectivePlat === k} onClick={() => setPlat(k)}>{platformLabel(k)}</Seg>)}
            </SegmentedGroup>
            {effectivePlat !== "all" && (
              <span className="t-secondary">
                Every section below says which it is: <span className="!text-[#b9e045]">{platformLabel(effectivePlat)} only</span> where the
                numbers are filtered, <span className="text-white">All platforms</span> where the analysis was written once for the whole account.
              </span>
            )}
          </div>
        )}


        {/* KPI tiles */}
        {meB && (
          // Columns follow the number of tiles (five or six), so none is left as a hole.
          <StatGrid>
            <Kpi
              accent
              label="Companies compared"
              value={`${ordered.length}`}
              sub={`${clientName} and ${countOf(rivals.length, "competitor")}`}
            />
            {meM?.audience && meM.audience.current != null && (
              <StatCard label="Followers" value={compactNumber(meM.audience.current)} delta={{ percent: deltaPct(meM.audience), label: "vs. previous period" }} sub={`${effectivePlat === "all" ? figureWords.followersSub : `on ${platformLabel(effectivePlat)}`}${meM.audience_as_of ? ` · as of ${asOf(meM.audience_as_of)}` : ""}`} />
            )}
            {voice !== null && <Kpi label="Share of voice" value={`${Math.round(voice * 100)}%`} sub={`${meB.post_count} of ${totalPosts} tracked posts`} />}
            <Kpi label="Cadence" value={`${meB.cadence_per_week}/wk`} sub={`competitor avg ${avgCadence.toFixed(1)}/wk`} />
            {/* Engagements divided by impressions (views on video), the same for every company. No impressions figure, no tile. */}
            {meB.post_count > 0 && meB.engagement_rate_avg != null && <Kpi label={rateLabel} value={figure(meB.engagement_rate_avg)} sub={byFollowers
              ? (avg((b) => b.engagement_rate_avg) == null ? "engagements per post" : `active peers avg ${rate(avg((b) => b.engagement_rate_avg))}`)
              : `${effectivePlat === "all" ? "Excluding LinkedIn · " : ""}${avg((b) => b.engagement_rate_avg) == null ? "engagements per impression" : `active peers avg ${rate(avg((b) => b.engagement_rate_avg))}`}`} />}
            {meB.post_count > 0 && meB.engagement_avg != null && <Kpi label={figureWords.avgEngagement} value={fmt(meB.engagement_avg)} sub={avg((b) => b.engagement_avg) == null ? undefined : `active peers avg ${fmt(avg((b) => b.engagement_avg))}`} />}
          </StatGrid>
        )}



        {/* Executive summary */}
        {shown.summary.length > 0 && (
            <Section id="summary" index={num("summary")} style={{ order: orderOf("summary") }} title={<>Executive summary</>} action={acrossAll}>
            {/* Plain card: glass-elevated is the opaque grey surface used for
                things that float (the user chip, the progress card), and it
                read as a different material next to every other section. */}
            <Card>
              <CardContent>
                {/* Each paragraph a headline over its points, its Based on line last (SummaryPoints): read as Prose, the four paragraphs and their Based on lines ran together as one block (Lital, 2 Dec 2026). */}
                <SummaryPoints items={shown.summary} />
              </CardContent>
            </Card>
            </Section>
        )}

        {/* Since the last report: movements against the previous comparable report on this landscape */}
        {previous && (
          <Section
            id="changes"
            index={num("changes")}
            style={{ order: orderOf("changes") }}
            title={<><History className="h-5 w-5" /> Since the last report</>}
            description={<>Against the previous report, covering {formatRange(periodOf(previous))}. Cadence is per week, so periods of different lengths compare fairly.</>}
            action={acrossAll}
          >
            {changes.length > 0 ? (
              <ChangeCards changes={changes} />
            ) : (
              <EmptyState compact icon={Crosshair} title="No notable movement" description="Cadence, engagement, channels and formats all held for every company." />
            )}
          </Section>
        )}

        {/* Scorecard */}
        {scorecard?.dimensions?.length > 0 && (
            <Section id="scorecard" index={num("scorecard")} style={{ order: orderOf("scorecard") }} title={<><Gauge className="h-5 w-5" /> Where {clientName} stands</>} description={<>Measured totals across all platforms for {period}. Each row is scaled to its larger value; the marker is the average of competitors with available data.</>} action={acrossAll}>
            <Card>
              <CardContent className="pt-5 space-y-5">
                {scorecard.dimensions.map((d: any, i: number) => (
                  <div key={i} className="space-y-2">
                    <div className="flex justify-between items-baseline gap-4">
                      <span className="font-medium">{d.dimension}</span>
                      <span className="t-secondary text-right">{compactNumber(Number(d.client))} <span className="opacity-60">vs</span> {compactNumber(Number(d.competitor_avg))} {d.unit}</span>
                    </div>
                    <div className="relative h-3 rounded-full bg-[rgba(255,255,255,0.06)]">
                      <div className="absolute left-0 top-0 h-3 rounded-full" style={{ width: `${comparisonScale(d.client, d.competitor_avg).client}%`, backgroundColor: tint(ACCENT) }} />
                      <div className="absolute top-[-4px] h-5 w-[3px] -translate-x-1/2 rounded bg-white/80" style={{ left: `${comparisonScale(d.client, d.competitor_avg).competitor}%` }} title="competitor average" />
                    </div>
                    {d.note && <p className="t-secondary">{nameifyDomains(d.note)}</p>}
                  </div>
                ))}
              </CardContent>
            </Card>
            </Section>
        )}

        {/* The field */}
        {companies.length > 0 && (
          <Section
            id="field"
            index={num("field")}
            style={{ order: orderOf("field") }}
            title={<>Company comparison</>}
            action={scopeTag(true)}
            description="Compare tracked publishing activity for the selected period. Open a company’s top posts to see the examples behind its figures."
          >
            <Card>
              <CardContent className="pt-5 grid gap-8 lg:grid-cols-2">
                <div className="space-y-3">
                  <p className="t-subhead">Posts per week</p>
                  <RankedBars emphasis legend={{ subject: clientName, others: "Competitors" }} format={(v) => v.toFixed(1)} rows={ordered.map((c) => ({ key: c.company_id, name: c.name, label: displayCompanyName(c.name), value: Number(bucketFor(c, effectivePlat).cadence_per_week || 0), emphasized: !!c.is_client }))} />
                </div>
                <div className="space-y-3">
                    <p className="t-subhead">{rateLabel}</p><p className="t-secondary">{byFollowers ? `${FOLLOWER_RATE_NOTE}.` : <>Likes, comments and shares divided by impressions (views on video), the same for every company, for companies with an impressions figure.{effectivePlat === "all" ? " Tracked networks, excluding LinkedIn." : ""}</>}</p>
                  <RankedBars emphasis legend={{ subject: clientName, others: "Competitors" }} format={(v) => rate(v)} rows={ordered.filter(c => { const b = bucketFor(c, effectivePlat); return b.post_count > 0 && b.engagement_rate_avg != null; }).map((c) => ({ key: c.company_id, name: c.name, label: displayCompanyName(c.name), value: Number(bucketFor(c, effectivePlat).engagement_rate_avg || 0), emphasized: !!c.is_client }))} />
                </div>
              </CardContent>
            </Card>
            <div className="grid gap-4 xl:grid-cols-2">
              {ordered.map((c) => {
                const b = bucketFor(c, effectivePlat);
                const platformNote = platformNoteFor(c.name);
                return (
                  <Card key={c.company_id} id={`company-card-${c.company_id}`} className={c.is_client ? "glass-accent scroll-mt-[156px]" : "scroll-mt-[156px]"}>
                    <CardHeader className="pb-3">
                      <CardTitle className="t-h3 flex items-center gap-2 flex-wrap" title={c.name}>
                        {displayCompanyName(c.name)}
                        {c.is_client && <Badge>client</Badge>}
                        {!c.is_client && <Badge variant="secondary">Competitor</Badge>}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {b.post_count === 0 ? (
                        <p className="t-secondary">0 tracked posts{effectivePlat !== "all" ? ` on ${platformLabel(effectivePlat)}` : ""} for this period.</p>
                      ) : (
                        // Compact figures: "3,044,225" ran straight out of a
                        // third of a card. The exact number is on the tile.
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          <TileStat value={String(b.post_count)} label="Tracked posts" />
                          <TileStat value={String(b.cadence_per_week)} label="Posts / week" />
                          {b.engagement_rate_avg != null && <TileStat value={figure(b.engagement_rate_avg)} label={rateShort} />}
                          {b.engagement_avg != null && <TileStat value={compactNumber(b.engagement_avg)} exact={fmt(b.engagement_avg)} label="Engagements / post" />}
                          {b.impressions_avg != null && <TileStat
                            value={compactNumber(b.impressions_avg)}
                            exact={fmt(b.impressions_avg)}
                            label={measuredImpressions(c) ? "Impressions / post" : effectivePlat === "all" ? "Est. impressions / tracked post" : "Est. impressions / post"}
                          />}
                          {b.views_total != null && <TileStat value={compactNumber(b.views_total)} exact={fmt(b.views_total)} label="Reported video views" />}
                        </div>
                      )}
                      {/* QA 22 Nov 2026 (P19-3): only platforms the filter knows (from by_channel); on a report
                          made before per-platform figures every button here did nothing. */}
                      {effectivePlat === "all" && (c.channel_mix || []).some((m) => platforms.includes(normalizePlatform(m.key))) && (
                        <div data-print="hide" className="space-y-2">
                          <p className="t-label">Filter report by platform</p>
                          <div className="flex flex-wrap gap-2">{(c.channel_mix || []).filter((m) => platforms.includes(normalizePlatform(m.key))).map((m) => <Button key={m.key} variant="outline" size="sm" onClick={() => setPlat(normalizePlatform(m.key))}>{platformLabel(m.key)} · {m.count} analyzed</Button>)}</div>
                        </div>
                      )}
                      {(b.media_type_mix || []).length > 0 && (
                        <div><p className="t-label mb-1">Formats in analyzed posts</p><p className="t-secondary">{formatMix(b.media_type_mix).slice(0, 4).map(m => `${m.label} ${m.count}`).join(" · ")}</p></div>
                      )}
                      {(b.top_posts || []).some(hasContent) && <Button asChild size="sm" variant="outline"><a href={`#company-posts-${c.company_id}`}>View {displayCompanyName(c.name)} posts</a></Button>}
                      {platformNote && (
                        <div className="border-t border-[rgba(255,255,255,0.06)] pt-3">
                          <TileNote label={platformLabel(effectivePlat)} text={platformNote} />
                        </div>
                      )}
                      {b.top_hashtags?.length > 0 && (
                        <details className="t-secondary"><summary className="cursor-pointer">Most-used hashtags</summary><p className="mt-2">Number of tracked posts using each hashtag:</p><p className="mt-1 break-words">{b.top_hashtags.slice(0, 6).map(h => `${h.key} (${h.count})`).join(", ")}</p></details>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            {/* How they write and how they look, side by side.
                These read as three paragraphs stacked in every tile, four
                tiles across, which is twelve passages to hold in your head at
                once. Comparing one dimension across the field is the actual
                job, and a row does that in a glance. */}
            {breakdownRows.length > 0 && (
              <Card>
                <CardContent className="pt-5">
                  {/* A row per company and a column per dimension, so the
                      grid is as wide as the window however many companies
                      the report tracks. It was a table with a 240px column
                      per company, which scrolled sideways at 1280 with five
                      of them (Lital, 2 Dec 2026). On a phone each company is
                      a block with its dimensions under it. */}
                  <div data-testid="breakdown-grid" className="divide-y divide-[rgba(255,255,255,0.06)]" style={{ ["--breakdown-cols" as string]: breakdownRows.length }}>
                    {ordered.map((c) => (
                      <div key={c.company_id} data-pdf-unit className="grid gap-4 py-5 first:pt-0 last:pb-0 lg:gap-8 lg:[grid-template-columns:minmax(0,160px)_repeat(var(--breakdown-cols),minmax(0,1fr))]">
                        <p className="t-h4 break-words">
                          {displayCompanyName(c.name)}
                          {c.is_client && <span data-pdf-client-label className="t-label !text-[#b9e045] ml-2">client</span>}
                        </p>
                        {breakdownRows.map((row) => {
                          const value = row.valueFor(c.name);
                          return (
                            <div key={row.label} className="min-w-0 space-y-1">
                              <p className="t-subhead">{row.label}</p>
                              {value ? <Prose text={value} cards={false} /> : <p className="t-label">{NO_DATA}</p>}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </Section>
        )}

        {/* Audience and momentum: RivalIQ's own period totals against the previous period */}
        {hasMetrics && (
          <Section
            id="audience"
            index={num("audience")}
            style={{ order: orderOf("audience") }}
            title={<><Users className="h-5 w-5" /> Audience and momentum</>}
            action={scopeTag(true)}
            description={<>Totals for the period{previousDays ? ` against the ${previousDays} days before it` : ""}. Followers are the latest count.{effectivePlat === "all" ? (byFollowers ? " The follower total leaves out LinkedIn; the engagement rate includes it." : " Followers, impressions and engagement rates leave out LinkedIn, and YouTube impressions are video views.") : ""}{anyBoosted ? " \"Likely boosted\" is an estimate of paid promotion on Facebook." : ""}</>}
          >
            <Card>
              <CardContent className="pt-5 space-y-6">
                {followersRows.length > 0 && (
                  <div className="space-y-2">
                    <p className="t-subhead">Followers{effectivePlat === "all" ? " · tracked networks" : ""}</p>
                    <RankedBars rows={followersRows} emphasis legend={{ subject: clientName, others: "Competitors" }} />
                  </div>
                )}
                <div className="grid gap-inner grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))]">
                  {withMetrics.map(({ c, m }) => {
                    const nets = Object.entries(m.by_network).filter(([, n]) => n.followers && n.followers.current > 0);
                    const boosted = m.boosted?.current || 0;
                    return (
                      <article key={c.company_id} data-pdf-unit className={`glass-inner p-4 space-y-3 min-w-0 ${c.is_client ? "is-selected" : ""}`}>
                        <p className="t-h3 pb-3 border-b border-[rgba(255,255,255,0.08)]" title={c.name}>
                          {displayCompanyName(c.name)}
                          {c.is_client && <span className="t-label !text-[#b9e045] ml-2 align-middle">client</span>}
                        </p>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                          <MetricRow label={effectivePlat === "all" && (m.by_network?.linkedin?.followers?.current ?? 0) > 0 ? "Followers excl. LinkedIn" : "Followers"} value={m.audience} signed={c.is_client} />
                          <MetricRow label={figureWords.engagement} value={m.engagement} signed={c.is_client} />
                          {m.impressions && <MetricRow label={m.measured ? "Impressions" : "Est. impressions"} value={m.impressions} signed={c.is_client} />}
                          <MetricRow label="Posts" value={m.posts} format={(v) => String(Math.round(v))} signed={c.is_client} />
                        </div>
                        {m.audience_as_of && <p className="t-secondary">Audience measured {asOf(m.audience_as_of)}. Activity above covers the selected report dates.</p>}
                        {nets.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="t-subhead">Followers by network</p>
                            <div className="flex flex-wrap gap-1.5">
                              {nets.map(([net, n]) => <Chip key={net}>{platformLabel(net)} <span className="text-muted-foreground ml-1">{compactNumber(n.followers!.current)}</span></Chip>)}
                            </div>
                          </div>
                        )}
                        {boosted > 0 && (
                          <p className="t-secondary">{boosted} likely boosted Facebook post{boosted === 1 ? "" : "s"} this period{m.boosted?.previous != null ? ` (${m.boosted.previous} before)` : ""}.</p>
                        )}
                      </article>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </Section>
        )}

        {/* Posting rhythm */}
        {ordered.some((c) => bucketFor(c, effectivePlat).post_count > 0) && (
            <Section id="rhythm" index={num("rhythm")} style={{ order: orderOf("rhythm") }} title={<><Clock className="h-5 w-5" /> Posting rhythm: you vs. the field</>} description={`Observed posting times by weekday and hour, in ${hourZone}. These describe the collected posts, not proven best times to publish.`} action={scopeTag(true)}>
            <Card>
              <CardContent className="pt-5 space-y-6">
                {/* No summary paragraph here: the analysis wrote out each
                    company's peak hour and its share, which is what the grids
                    below draw. The number now sits on the grid it describes. */}
                <div className="grid gap-6 xl:grid-cols-2">
                {ordered.map((c) => ({ c, b: bucketFor(c, effectivePlat) })).filter((x) => x.b.post_count > 0).map(({ c, b }) => {
                  const peakHour = peakOf(b.by_hour);
                  const peakDay = peakOf(b.by_weekday);
                  return (
                  <div key={c.company_id} data-pdf-unit className="space-y-3 glass-inner p-4">
                    <div className="t-h3 flex items-center gap-2 flex-wrap pb-3 border-b border-[rgba(255,255,255,0.08)]" title={c.name}>{displayCompanyName(c.name)}{c.is_client && <Badge>client · current rhythm</Badge>}</div>
                    {(peakHour || peakDay) && (
                      <div className="flex flex-wrap gap-x-8 gap-y-2">
                        {peakHour && (
                          <div>
                            <p className="t-h3 tabular-nums text-white">{peakHour.key.padStart(2, "0")}:00 <span className="t-label">{hourZone}</span></p>
                            <p className="t-label">peak hour · {Math.round(peakHour.share * 100)}% of posts</p>
                          </div>
                        )}
                        {peakDay && (
                          <div>
                            <p className="t-h3 text-white">{peakDay.key}</p>
                            <p className="t-label">busiest day · {peakDay.count} post{peakDay.count === 1 ? "" : "s"}</p>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-8 gap-y-4">
                      <div className="min-w-0 shrink-0"><p className="t-subhead mb-1.5">Weekday</p><HeatStrip counts={b.by_weekday} keys={WEEKDAYS} cell={28} /></div>
                      <div className="min-w-0 grow basis-[420px]"><p className="t-subhead mb-1.5">Hour, {hourZone}</p><HeatStrip counts={b.by_hour} keys={HOURS} labelEvery={3} cell={20} /></div>
                    </div>
                  </div>
                  );
                })}
                </div>

                {schedule && (schedule.by_weekday || schedule.by_hour) && (
                  <div className="glass-inner p-4 space-y-3">
                    <div className="t-h3 flex items-center gap-2 flex-wrap pb-3 border-b border-[rgba(255,255,255,0.08)]">
                      <CalendarCheck className="h-4 w-4" /> Recommended schedule for {clientName}
                      {acrossAll}
                    </div>
                    {/* The reasoning sits beside the schedule it explains. Under
                        it, the block ran half empty: the strips stop at 830px
                        and the prose stops at its measure, leaving a third of
                        the card blank. */}
                    <div className="grid gap-x-10 gap-y-4 2xl:grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-start">
                      <div className="flex flex-wrap gap-x-8 gap-y-4">
                        {schedule.by_weekday && <div className="min-w-0 shrink-0"><p className="t-subhead mb-1.5">Posts per weekday</p><HeatStrip counts={schedule.by_weekday} keys={WEEKDAYS} cell={28} color={RECOMMEND} /></div>}
                        {schedule.by_hour && <div className="min-w-0 grow basis-[420px]"><p className="t-subhead mb-1.5">Posts per hour, {hourZone}</p><HeatStrip counts={schedule.by_hour} keys={HOURS} labelEvery={3} cell={20} color={RECOMMEND} /></div>}
                      </div>
                      {schedule.rationale && <Prose text={schedule.rationale} className="t-body" />}
                    </div>
                  </div>
                )}

                {ai.posting_time_insights?.empty_airtime && (
                  // The callout hugs its text. Stretched to the full card it held a
                  // readable measure beside 680px of empty accent panel.
                  <div className="glass-accent p-4 w-fit max-w-full">
                    <p className="t-subhead mb-1">Empty airtime</p>
                    <Prose text={ai.posting_time_insights.empty_airtime} className="t-body" />
                  </div>
                )}
              </CardContent>
            </Card>
            </Section>
        )}

        {/* Gaps */}
        {(gaps.length > 0 || (isMoburstStaff && hiddenGaps.length > 0)) && (
          <Section
            id="gaps"
            index={num("gaps")}
            style={{ order: orderOf("gaps") }}
            title={<><Lightbulb className="h-5 w-5" /> Suggested tests for {clientName}</>}
            description={
              <span data-print={isMoburstStaff ? "hide" : undefined}>
                {isMoburstStaff ? "Proposed experiments; targets are goals to test. Implement sends a suggestion into the next monthly report and the weekly calendar plans. Not for us hides it and stops it being proposed again. Edit changes it by hand or from your feedback, and what you change is remembered for this client's future suggestions." : "Proposed experiments based on observed posts. Targets are goals to test."}
              </span>
            }
            action={
              <>
                {scopeTag(true)}
                {isMoburstStaff && hiddenGaps.length > 0 && (
                  <Button data-print="hide" variant="ghost" size="sm" onClick={() => setShowHidden((v) => !v)}>
                    <Eye className="h-4 w-4 mr-1" /> {showHidden ? "Hide" : "Show"} {hiddenGaps.length} hidden suggestion{hiddenGaps.length === 1 ? "" : "s"}
                  </Button>
                )}
              </>
            }
          >
            {gaps.length === 0 && <EmptyState compact icon={Crosshair} title="No suggestions to show" />}
            <div className="grid gap-4 md:grid-cols-2">
              {gaps.map((g: any, i: number) => {
                const v = verdictFor(g.gap);
                // The team's edit, if any, in place of the report's wording; votes stay keyed on the original.
                const shown = editedSuggestion(g, editFor(g.gap));
                return (
                  <Card key={i} className={v === "up" ? "glass-accent" : ""}>
                    <CardContent className="pt-5 space-y-3">
                      <div className="flex items-start gap-3">
                        <span className="flex-shrink-0 h-7 w-7 rounded-full bg-primary text-primary-foreground t-badge flex items-center justify-center mt-0.5">{i + 1}</span>
                        <div className="min-w-0 space-y-1.5">
                          <p className="t-h3 leading-snug">{nameifyDomains(shown.gap)}</p>
                          <div className="flex gap-1.5 flex-wrap">
                            {g.platform && <Badge variant="outline">{g.platform === "all" ? "All platforms" : platformLabel(g.platform)}</Badge>}
                            {v === "up" && <Badge className="gap-1"><ThumbsUp className="h-3 w-3" /> In the content plan</Badge>}
                            {isMoburstStaff && shown.edited && <span data-print="hide"><Badge variant="secondary">Edited by the team</Badge></span>}
                          </div>
                        </div>
                      </div>
                      {shown.why_it_matters && <Prose text={nameifyDomains(shown.why_it_matters)} cards={false} />}
                      {shown.suggested_play && (
                        <div className="glass-accent p-inner space-y-1.5">
                          <p className="t-subhead">Proposed test</p>
                          <Prose text={nameifyDomains(shown.suggested_play)} cards={false} />
                        </div>
                      )}
                      {g.based_on && <BasedOn text={g.based_on} />}
                      {isMoburstStaff && (
                        <div data-print="hide" className="flex flex-wrap items-center gap-2 pt-1">
                          <Button size="sm" variant={v === "up" ? "default" : "outline"} onClick={() => castVote(g, "up")} aria-pressed={v === "up"}>
                            <ThumbsUp className="h-4 w-4 mr-1.5" /> {v === "up" ? "Implementing" : "Implement"}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => castVote(g, "down")} aria-label="Hide this suggestion">
                            <ThumbsDown className="h-4 w-4 mr-1.5" /> Not for us
                          </Button>
                          {notVoted === g.gap && <NotYet className="basis-full">{NOT_YET.feedback}</NotYet>}
                          <SuggestionEditor
                            reportId={report.id}
                            originalGap={g.gap}
                            shown={{ gap: shown.gap || "", why_it_matters: shown.why_it_matters || "", suggested_play: shown.suggested_play || "" }}
                            edited={shown.edited}
                            onSave={async (edit, fb) => {
                              const learned = await saveEdit({ gapText: g.gap, platform: g.platform ?? null, reportId: report.id, edit, feedback: fb, before: { gap: shown.gap, why_it_matters: shown.why_it_matters, suggested_play: shown.suggested_play } });
                              if (learned.length) sonnerToast.success(`Learned for ${clientName}`, { description: learned.map((l) => l.text).join(" ") });
                            }}
                            onReset={() => resetEdit(g.gap)}
                          />
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            {isMoburstStaff && learnings.length > 0 && (
              <div data-print="hide" className="glass-inner p-4 space-y-2">
                <p className="t-subhead">What it has learned for {clientName}</p>
                <p className="t-secondary">From the team's edits. The next competitive run, rewrites, the monthly report and content briefs follow these.</p>
                <ul className="space-y-1.5">
                  {learnings.map((l) => (
                    <li key={l.id} className="flex items-start justify-between gap-3 t-body">
                      <span><span className="font-semibold">{l.kind === "avoid" ? "Avoid: " : "Prefer: "}</span>{l.text}</span>
                      <Button size="sm" variant="ghost" className="shrink-0" onClick={async () => { setNotRemoved(false); if (!(await removeLearning(l.id))) setNotRemoved(true); }}>Remove</Button>
                    </li>
                  ))}
                </ul>
                {notRemoved && <NotYet>{NOT_YET.remove}</NotYet>}
              </div>
            )}
            {isMoburstStaff && showHidden && hiddenGaps.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="t-h3 flex items-center gap-2">Hidden suggestions</CardTitle>
                    <CardDescription>Excluded from future runs and from the monthly report brief.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {hiddenGaps.map((g: any, i: number) => (
                      <div key={i} className="flex items-center justify-between gap-3 t-body">
                        <span className="text-muted-foreground line-through">{editedSuggestion(g, editFor(g.gap)).gap}</span>
                        <span className="flex shrink-0 items-center gap-2">
                          {notVoted === g.gap && <span data-print="hide"><NotYet>{NOT_YET.feedback}</NotYet></span>}
                          <Button size="sm" variant="ghost" onClick={() => castVote(g, "down")}><RotateCcw className="h-3.5 w-3.5 mr-1" /> Restore</Button>
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
            )}
          </Section>
        )}

        {/* Winner teardown */}
        {/* Kept on screen when a filter empties it: a section that vanishes is
            its own kind of confusing, and the rail loses its place too. */}
        {(teardowns.length > 0 || (effectivePlat !== "all" && Array.isArray(ai.winner_teardown) && ai.winner_teardown.length > 0)) && (
            <Section id="wins" index={num("wins")} style={{ order: orderOf("wins") }} title={<><Trophy className="h-5 w-5" /> Competitor content examples</>}
            action={scopeTag(true)} description={<>The repeatable pattern behind each competitor's best posts, with the posts that prove it.</>}>
            <Card>
              <CardContent className={teardowns.length > 0 ? "pt-5 grid gap-4 md:grid-cols-3" : "pt-5"}>
                {teardowns.length === 0 && (
                  <p className="t-body">
                    None of the posts behind these patterns are on {platformLabel(effectivePlat)}. Switch to all platforms to read them.
                  </p>
                )}
                {teardowns.map((w: any, i: number) => {
                  const examples: Array<{ url: string; post?: TopPost }> = w.examples;
                  return (
                    <div key={i} data-pdf-unit className="glass-inner p-4 space-y-3">
                      <p data-pdf-heading className="t-h3 pb-3 border-b border-[rgba(255,255,255,0.08)]" title={w.competitor}>{displayCompanyName(w.competitor)}</p>
                      {/* The pattern is the claim, and the only prose here. */}
                      <Prose text={w.pattern} cards={false} className="pt-0.5" />
                      {/* The proof, as the numbers rather than a paragraph
                          reciting them. The analysis used to write out "hit
                          41,317 engagements … 3,000 comments … 261 shares" for
                          posts the report already holds in full, which is a
                          wall of text saying what a row of figures says. */}
                      {examples.length > 0 && (
                        <div className="space-y-2 pt-1">
                          {examples.map((ex, j) => (
                            <a
                              key={j}
                              href={ex.url}
                              target="_blank"
                              rel="noreferrer"
                              className="group flex gap-3 rounded-[12px] p-1.5 -m-1.5 hover:bg-[rgba(255,255,255,0.04)] transition-colors"
                            >
                              <PostVisual
                                url={null}
                                image={ex.post?.image}
                                preview={previews[ex.url]}
                                mediaType={ex.post?.media_type}
                                platform={ex.post?.channel}
                                className="w-16 shrink-0"
                                compact
                              />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-baseline gap-2 flex-wrap">
                                  {ex.post?.engagement != null && <>
                                    <span className="t-body font-semibold text-white tabular-nums">{fmt(ex.post.engagement)}</span>
                                    <span className="t-label">engagements</span>
                                  </>}
                                  {ex.post?.engagement_rate != null ? <span className="t-label">· {rate(ex.post.engagement_rate, views(ex.post.channel))}{byFollowers ? "" : ` ${rateShort.toLowerCase()}`}</span> : null}
                                </span>
                                <span className="t-label block mt-0.5">
                                  {ex.post?.channel ? platformLabel(ex.post.channel) : "Post"}
                                  {ex.post?.media_type ? ` · ${mediaLabel(mediaKind(ex.post.media_type, ex.url))}` : ""}
                                  {ex.post?.likely_boosted ? " · likely boosted" : ""}
                                </span>
                                {ex.post && (ex.post.applause || ex.post.conversation || ex.post.amplification) ? (
                                  <span className="t-label block mt-0.5 tabular-nums">
                                    {fmt(ex.post.applause || 0)} likes · {fmt(ex.post.conversation || 0)} comments · {fmt(ex.post.amplification || 0)} shares
                                  </span>
                                ) : null}
                              </span>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-white transition-colors" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
            </Section>
        )}

        {/* Mood boards */}
        {ordered.some((c) => moodPosts(c).length > 0) && (
            <Section id="moodboards" index={num("moodboards")} style={{ order: orderOf("moodboards") }} action={scopeTag(true)} title={<><Images className="h-5 w-5" /> Mood boards</>} description={<>The creative each company actually ran in the period, side by side. Click any tile to open the post.</>}>
            <Card>
              <CardContent className="pt-5 space-y-6">
                {ordered.map((c) => {
                  const posts = moodPosts(c).filter(hasContent);
                  if (!posts.length) return null;
                  return (
                    <div key={c.company_id} data-pdf-company className="space-y-2">
                      <p className="t-h3 flex items-center gap-2 flex-wrap" title={c.name}>{displayCompanyName(c.name)}{c.is_client && <Badge>client</Badge>}</p>
                      <div data-pdf-moodboard className="grid gap-2 grid-cols-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
                        {posts.map((p, i) => <PostVisual key={i} url={p.url} image={p.image} preview={p.url ? previews[p.url] : null} mediaType={p.media_type} platform={p.channel} compact />)}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
            </Section>
        )}

        {/* Top posts */}
        {ordered.some((c) => bucketFor(c, effectivePlat).top_posts?.length) && (
            <Section id="posts" index={num("posts")} style={{ order: orderOf("posts") }} action={scopeTag(true)} title={<><Layers className="h-5 w-5" /> Top 5 posts per company</>} description={<>Ranked by total engagement in the period. {byFollowers ? "Every company's posts come from its public profiles." : "Client posts come from the client's connected social profiles. Other posts come from the companies' public profiles and reviewed public LinkedIn pages. Competitor impressions are estimates."}</>}>
            <Card>
              <CardContent className="pt-5 space-y-8">
                {ordered.map((c) => ({ c, b: bucketFor(c, effectivePlat) })).filter((x) => x.b.top_posts?.length).map(({ c, b }) => (
                  <div key={c.company_id} data-pdf-company id={`company-posts-${c.company_id}`} className="space-y-3 scroll-mt-[156px]" tabIndex={-1}>
                    <p data-pdf-heading className="t-h3 flex items-center gap-2 flex-wrap" title={c.name}>{displayCompanyName(c.name)}{c.is_client && <Badge>client</Badge>}</p>
                    <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] items-start">
                      {b.top_posts.filter(hasContent).slice(0, 5).map((p, i) => postCard(p, `${c.company_id}-${i}`))}
                      {b.top_posts.filter((p) => !hasContent(p)).length > 0 && (
                        <p className="t-label col-span-full">{b.top_posts.filter((p) => !hasContent(p)).length} X {b.top_posts.filter((p) => !hasContent(p)).length === 1 ? "post is" : "posts are"} counted in the totals only: {"X posts come without a link, caption or image."}</p>
                      )}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
            </Section>
        )}
      </div>
    </AppLayout>
  );
}
