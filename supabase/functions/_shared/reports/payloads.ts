// supabase/functions/_shared/reports/payloads.ts
//
// What a report run sends to n8n, built once.
//
// This payload used to be assembled in three places — the monthly run page,
// the competitive run page, and the scheduler — and they had already drifted:
// the pages sent a richer competitive_context than the scheduler, and the two
// sides slugged gap keys differently ("no-repeatable-reels" against "no
// repeatable reels"), so a gap the team endorsed never reached a scheduled
// run. Every run now goes through here: manual, scheduled, and retried.

import { readsPublicly } from "../competitive/publicFeed.ts";
import { basisOf, formatRate, rateName } from "../competitive/rateFormat.ts";
import { shareOfVoice } from "../competitive/shareOfVoice.ts";
import { defaultSproutCustomerId } from "../sprout/customer.ts";
import { competitiveReportQuality, fetchNewestReadyCompetitive } from "../competitive/reportEvidence.ts";
import { readShownInsights, shownCompetitive, type ShownInsightsRow } from "./shownFields.ts";
import { type CompetitiveLearning, editedSuggestion, learningLines, type SuggestionEdit } from "../competitive/suggestionEdits.ts";
/**
 * How long a run may sit on "running" before it is treated as dead.
 *
 * A workflow that crashes before its writeback node leaves the row running
 * for ever, and nothing else distinguishes that from a run in progress.
 * Mirrored by STUCK_AFTER_MINUTES in src/lib/reportRun.ts, which decides
 * when the app offers the button; a test asserts the two agree.
 */
export const STUCK_AFTER_MINUTES = 90;

/** True when a row claims to be running but has stopped saying anything. */
export function isStuckRun(status: string | null | undefined, createdAt: string | null | undefined, now = Date.now()): boolean {
  if (status !== "running") return false;
  const started = createdAt ? new Date(createdAt).getTime() : NaN;
  if (!Number.isFinite(started)) return false;
  return now - started >= STUCK_AFTER_MINUTES * 60000;
}

export interface ReportRange {
  start: string;
  end: string;
}

/**
 * Stable key for one suggestion. Must stay identical to insightKey() in
 * src/hooks/useInsightFeedback.ts — the app writes these keys and this reads
 * them back.
 */
export function insightKey(text: string | null | undefined): string {
  const slug = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return slug || "untitled";
}

export interface InsightFeedbackRow {
  insight_key: string;
  /** Null when the row only carries an edit. */
  verdict: string | null;
  gap_text?: string | null;
  edited?: SuggestionEdit | null;
}

/**
 * The client's latest competitive analysis, distilled for the content
 * calendar: how they stand, what the field does, which gaps the team has
 * endorsed and which they have rejected. Read as every reader reads it
 * (shownFields.ts): its insights where it has them, through the evidence
 * limits.
 */
export function competitiveContext(
  reportRow: { created_at: string; report_data: unknown } | null | undefined,
  feedback: InsightFeedbackRow[] = [],
  learnings: CompetitiveLearning[] = [],
  insights: ShownInsightsRow | null = null,
): Record<string, unknown> | null {
  if (!reportRow?.report_data || !competitiveReportQuality(reportRow.report_data).ready) return null;
  const rd: any = shownCompetitive(reportRow.report_data, insights).report;
  const ai = rd.ai_analysis || {};
  const companies: any[] = rd.aggregates?.companies || [];
  const me = companies.find((c) => c.is_client);
  const rivals = companies.filter((c) => !c.is_client && c.post_count > 0);
  const share = shareOfVoice(me?.post_count, rivals.map((c) => c.post_count));
  const verdict = new Map(feedback.map((r) => [r.insight_key, r.verdict]));
  const gaps: any[] = Array.isArray(ai.gaps_for_client) ? ai.gaps_for_client : [];
  const edits = new Map(feedback.map((r) => [r.insight_key, r.edited]));
  const visible = gaps.filter((g) => verdict.get(insightKey(g.gap)) !== "down");
  // QA 10 Dec 2026 (BetterBee): a followers-basis rate handed over as a bare fraction (0.0478) came back in the
  // report as "4.8%", and Wysa's 0.00099 as "0.1%". Each rate goes to the writer as the screens write it
  // (rateFormat.ts), with the platforms it comes from, so it is quoted and compared as it is.
  const basis = basisOf(rd);
  const rateText = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? formatRate(v, basis) : null);
  const ratePlatforms = (c: { comparison_metrics?: { engagement_rate_networks?: unknown } } | null | undefined): string[] => {
    const networks = c?.comparison_metrics?.engagement_rate_networks;
    return Array.isArray(networks) ? networks.filter((n): n is string => typeof n === "string") : [];
  };
  const channelSummary = (c: any) =>
    Object.entries(c.by_channel || {}).map(([channel, b]: [string, any]) => ({
      channel,
      post_count: b.post_count,
      cadence_per_week: b.cadence_per_week,
      engagement_rate: rateText(b.engagement_rate_avg),
      impressions_avg: b.impressions_avg ?? null,
    }));

  return {
    analyzed_at: reportRow.created_at,
    landscape: rd.landscape?.name || null,
    period: rd.period || null,
    // The zone the posting hours below are in; null for a report that names none (UTC).
    time_zone: rd.aggregates?.time_zone ?? null,
    // What each engagement_rate below is (rateFormat.ts rateName): per impression, or per post per 1,000 followers
    // for a report made from the public profile reads (reportMetrics.ts MetricBasis).
    engagement_rate_meaning: rateName(basis),
    benchmark_score: ai.benchmark_scorecard?.client_score ?? null,
    benchmark_dimensions: (ai.benchmark_scorecard?.dimensions || []).map((d: any) => ({
      dimension: d.dimension,
      client: d.client,
      competitor_avg: d.competitor_avg,
    })),
    share_of_voice_pct: share === null ? null : Math.round(share * 100),
    client: me
      ? {
          cadence_per_week: me.cadence_per_week,
          engagement_rate: rateText(me.engagement_rate_avg),
          engagement_rate_platforms: ratePlatforms(me),
          channel_mix: me.channel_mix,
          by_channel: channelSummary(me),
        }
      : null,
    competitors: rivals.map((c) => ({
      name: c.name,
      cadence_per_week: c.cadence_per_week,
      engagement_rate: rateText(c.engagement_rate_avg),
      engagement_rate_platforms: ratePlatforms(c),
      channel_mix: c.channel_mix,
      by_channel: channelSummary(c),
      top_hashtags: (c.top_hashtags || []).slice(0, 5).map((h: any) => h.key),
    })),
    executive_summary: ai.executive_summary || null,
    // The team's edits replace the report's wording; the verdict stays keyed on the original.
    gaps: visible.map((g) => {
      const e = editedSuggestion(g, edits.get(insightKey(g.gap)));
      return { gap: e.gap, platform: g.platform || "all", suggested_play: e.suggested_play, endorsed: verdict.get(insightKey(g.gap)) === "up" };
    }),
    endorsed_gaps: feedback.filter((r) => r.verdict === "up").map((r) => r.edited?.gap || r.gap_text || r.insight_key),
    suppressed_gaps: feedback.filter((r) => r.verdict === "down").map((r) => r.gap_text || r.insight_key),
    // What the team's edits taught about this client's suggestions.
    team_preferences: learningLines(learnings),
    winner_patterns: (ai.winner_teardown || []).map((w: any) => ({
      competitor: w.competitor,
      pattern: w.pattern,
      example_post_urls: w.example_post_urls || [],
    })),
    posting_time: ai.posting_time_insights || null,
    recommended_schedule: ai.recommended_schedule || null,
  };
}

/** The brand voice is stored as a [VOICE:x] prefix on the notes. */
export function splitBrandVoice(brandNotes: string | null | undefined): { voice: string; notes: string } {
  const notes = String(brandNotes || "");
  const match = notes.match(/^\[VOICE:(.+?)]\n?/);
  return match ? { voice: match[1], notes: notes.slice(match[0].length) } : { voice: "", notes };
}

const splitList = (value: string | null | undefined, fallback: string[]): string[] =>
  value ? value.split(",").map((s) => s.trim()).filter(Boolean) : fallback;

/** A read that failed, as an Error the run's retry reads (QA 22 Nov 2026, P47-01). */
const readFailed = (what: string, error: { message?: string }) => new Error(`Could not read ${what}: ${error.message ?? "unknown error"}`);

/** The monthly performance run. */
export async function buildSocialPayload(args: {
  supabase: any;
  client: any;
  reportId: string;
  range: ReportRange;
  competitiveReportId?: string;
  scheduled?: boolean;
  staggerSeconds?: number;
}): Promise<Record<string, unknown>> {
  const { supabase, client, reportId, range } = args;
  // QA 22 Nov 2026 (P47-01): every read's error is thrown, so the run is
  // tried again. Ignored, a failed read went out as "nothing there": a client
  // with no Sprout profile, a run with no competitors, no rejected suggestions.
  const { data: profiles, error: profilesError } = await supabase
    .from("sprout_profiles")
    .select("*")
    .eq("client_id", client.id)
    .neq("is_active", false);
  if (profilesError) throw readFailed("the client's Sprout profiles", profilesError);
  // The newest finished analysis that passed its checks. A held one is never
  // context (clients never see it), so the report reads the previous good one.
  // QA 2 Dec 2026, R1-04: read page by page until a ready one, as every page
  // does; a fixed 12 newest rows could all be held and hide the ready one.
  type CompleteRun = { id: string; created_at: string; report_data: unknown };
  const completeRuns = () => supabase.from("competitive_reports").select("id, created_at, report_data").eq("client_id", client.id).eq("status", "complete");
  const passed = (r: { report_data: unknown }) => competitiveReportQuality(r.report_data).ready;
  let pinned: CompleteRun[] | null = null;
  if (args.competitiveReportId) {
    const { data, error } = await completeRuns().eq("id", args.competitiveReportId).limit(1);
    if (error) throw error;
    pinned = data || [];
    if (!pinned!.length) throw new Error("The required competitive report is not complete for this client.");
  }
  const latestCompetitive: CompleteRun | null = (pinned ?? []).find(passed)
    ?? (await fetchNewestReadyCompetitive<CompleteRun>((from, to) => completeRuns().order("created_at", { ascending: false }).order("id").range(from, to))).row;
  const { data: feedback, error: feedbackError } = await supabase
    .from("competitive_insight_feedback")
    .select("insight_key, verdict, gap_text, edited")
    .eq("client_id", client.id);
  if (feedbackError) throw readFailed("the team's verdicts on suggestions", feedbackError);
  const { data: learnings, error: learningsError } = await supabase
    .from("competitive_learnings")
    .select("kind, text")
    .eq("client_id", client.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (learningsError) throw readFailed("what the team taught the analysis", learningsError);

  const competitiveInsights = await readShownInsights(supabase, "competitive_reports", latestCompetitive?.id);
  const { voice, notes } = splitBrandVoice(client.brand_notes);
  return {
    report_id: reportId,
    client_name: client.name,
    sprout_customer_id: client.sprout_customer_id || defaultSproutCustomerId(),
    profile_ids: (profiles || []).map((p: any) => p.sprout_profile_id),
    profiles: (profiles || []).map((p: any) => ({
      id: p.sprout_profile_id,
      name: p.profile_name,
      native_name: p.native_name,
      network: p.network_type,
      url: p.native_link,
    })),
    social_keywords: client.social_keywords || [],
    // Empty, from no column (dropped in 20261111100000): n8n's social workflow, kept unpublished as a fallback until the
    // 7 Dec reports run clean, still reads the field. Trends come from each client's trend profile now.
    trends_keywords: "",
    content_pillars: client.content_pillars || [],
    primary_platforms: (client.primary_platforms || []).join(","),
    geo: splitList(client.geo, ["US"]),
    languages: splitList(client.language, ["en"]),
    brand_voice: voice,
    brand_notes: notes,
    brand_book_text: client.brand_book_text || "",
    // The brief as text the app holds. The linked Drive file is never sent:
    // the workflow could not always open it (a sharing setting, a scanned PDF),
    // and a file it cannot open must never stop or weaken a report.
    brief_text: client.brief_text || "",
    design_style_synthesis: client.design_style_synthesis || null,
    design_references: client.design_references || [],
    brand_book_file_path: client.brand_book_file_path || null,
    date_range_start: range.start || "",
    date_range_end: range.end || "",
    timezone: client.timezone || "UTC",
    competitive_report_id: latestCompetitive?.id || null,
    competitive_context: competitiveContext(latestCompetitive, (feedback || []) as InsightFeedbackRow[], (learnings || []) as CompetitiveLearning[], competitiveInsights),
    ...(args.scheduled ? { scheduled: true } : {}),
    ...(args.staggerSeconds ? { stagger_seconds: args.staggerSeconds } : {}),
  };
}

/** The RivalIQ competitive run. */
export async function buildCompetitivePayload(args: {
  supabase: any;
  client: any;
  reportId: string;
  attemptStartedAt: string;
  set: any;
  range: ReportRange;
  scheduled?: boolean;
  staggerSeconds?: number;
}): Promise<Record<string, unknown>> {
  const { supabase, client, reportId, set, range } = args;
  // QA 22 Nov 2026 (P47-01): as in buildSocialPayload, a failed read is thrown for a retry, never sent as empty.
  const { data: comps, error: compsError } = await supabase
    .from("competitors")
    .select("*, competitor_handles(*)")
    .eq("set_id", set.id)
    .eq("is_selected", true)
    .order("selected_rank");
  if (compsError) throw readFailed("the selected competitors", compsError);
  const { data: down, error: downError } = await supabase
    .from("competitive_insight_feedback")
    .select("gap_text, insight_key")
    .eq("client_id", client.id)
    .eq("verdict", "down");
  if (downError) throw readFailed("the rejected suggestions", downError);
  const { data: learned, error: learnedError } = await supabase
    .from("competitive_learnings")
    .select("kind, text")
    .eq("client_id", client.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (learnedError) throw readFailed("what the team taught the analysis", learnedError);

  const { data: ownProfiles, error: ownError } = await supabase.from("sprout_profiles")
    .select("sprout_profile_id,network_type,native_link,native_name,profile_name").eq("client_id", client.id).neq("is_active", false);
  if (ownError) throw ownError;
  return {
    owned_source: "sprout",
    client_profiles: (ownProfiles || []).map((p: any) => ({ id: p.sprout_profile_id, platform: p.network_type, name:p.profile_name, url:p.native_link, handle:p.native_name })),
    report_id: reportId,
    attempt_started_at: args.attemptStartedAt,
    client_id: client.id,
    client_name: client.name,
    company_slug: client.company_slug,
    website_url: client.website_url,
    set_id: set.id,
    rivaliq_landscape_id: set.rivaliq_landscape_id || undefined,
    // A set with no RivalIQ landscape is reported from Socialytics' own public profile reads (pipelines/competitive/publicSources.ts).
    source: readsPublicly(set) ? "public" : "rivaliq",
    date_range_start: range.start,
    date_range_end: range.end,
    suppressed_insights: (down || []).map((f: any) => f.gap_text || f.insight_key).filter(Boolean),
    // Standing preferences learned from the team's edits; the analysis follows them when it writes suggestions.
    team_preferences: learningLines((learned || []) as CompetitiveLearning[]),
    competitors: (comps || []).map((c: any) => ({
      id: c.id,
      rank: c.selected_rank,
      name: c.name,
      website_url: c.website_url,
      rivaliq_company_id: c.rivaliq_company_id,
      handles: (c.competitor_handles || [])
        .filter((h: any) => h.is_active)
        .map((h: any) => ({ platform: h.platform, handle: h.handle, url: h.profile_url })),
    })),
    ...(args.scheduled ? { scheduled: true } : {}),
    ...(args.staggerSeconds ? { stagger_seconds: args.staggerSeconds } : {}),
  };
}
