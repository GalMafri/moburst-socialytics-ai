// The social report workflow's nodes, ported from n8n "Socialytics - AI
// Social Media Trend Analysis + Insights Agent" (SZbRTV7yOdXTNHHf, live
// version 5f8d3abc; mirrored in n8n/social-workflow.json). One function per
// node, given what the node read through $() and $input, returning what the
// node returned. social/n8nParity.test.ts runs each next to the node's own
// code on the inputs n8n read in two real runs, and both must give what n8n
// gave.
//
// Differences from n8n, each deliberate:
//   * Dates are calendar arithmetic on the period's days. n8n's Set node does
//     the same (Luxon); its Code nodes use the server's clock, which gives the
//     same days except when a period runs across a daylight-saving change.
//   * The brief comes as text. The app has not sent a Drive file since 19 Oct
//     2026, so no node here reads Drive.
//   * Format Report Content is not ported: nothing n8n stores or sends reads
//     its output (Build Presentation Content and Generate Run Summary leave it
//     unread), and parity tests show the deck and the report without it.
//   * The deck prompt (buildPresentationContent) has no em or en dashes, no
//     weekly calendar slides (the analysis has written no calendar since 19 Oct
//     2026), and states no false lines: the post counts behind a fall in
//     reach, a fall only when impressions fell, an underrepresented pillar
//     only when there is one. DECK_EDITS lists every change in the text.
//   * Aggregate Sprout Social Data also stores top_posts_by_platform_impressions
//     (the top 5 per network by impressions, beside n8n's top 5 by
//     engagement), so the report page can rank a network's posts by reach.
//     Parity tests compare everything else key for key.
//   * The run summary's start time and duration are the run's own; n8n's
//     summary node used its own finish time as the start.
//   * Trends (Trends plan, Task 16): the report reads the weeks the weekly
//     trend collection stored (storedTrends.ts), so Prepare Trend Inputs,
//     the two scrapers and their normalizers are not ported. The client
//     object, the prompts, the deck and the run summary carry the industry
//     trends where n8n's carried TikTok's and Instagram's posts
//     (prompt.ts TREND_EDITS, DECK_TREND_EDITS, generateRunSummary).

import { REPORT_TREND_THEMES, strongestThemes, themeKey, trendsForModel, type IndustryTrends, type ReportTrendPost, type ReportTrendTheme } from "./storedTrends.ts";
import { isWholeMonth, periodWords } from "../../reports/facts.ts";
import { recommendationCount, reportTrends } from "../../reports/reportTrends.ts";
import { clientSafeAnalysis, reportCompanyNames, type ShownInsightsRow } from "../../reports/shownFields.ts";
import { BRIEF_NOT_SUMMARIZED_WARNING, BRIEF_UNREAD_NO_TEXT, BRIEF_UNREAD_USED_SAVED, BRIEF_UNREAD_WARNING, DECK_INCOMPLETE_WARNING, DECK_TIMED_OUT_WARNING } from "../../reports/shownWarnings.ts";
import { POST_COUNT_RULE, publishedPosts } from "../../sprout/postTypes.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const dayMs = (day: unknown) => Date.parse(`${String(day).slice(0, 10)}T00:00:00.000Z`);

/** The zone n8n's $now reads (the instance's, Israel). Only the fallbacks for a request without a period use it. */
export const N8N_TIMEZONE = "Asia/Jerusalem";

/** The calendar day in a zone. */
export function zonedDay(now: Date, timeZone = N8N_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// ── Workflow Configuration ─────────────────────────────────────────────────

/**
 * The period a report compares against. A whole calendar month is compared
 * with the whole calendar month before it; any other range with the range of
 * the same length that ends the day before it starts.
 */
export function previousPeriod(start: unknown, end: unknown): { start: string; end: string } {
  const s = dayMs(start);
  const e = dayMs(end);
  if (isWholeMonth(isoDay(s), isoDay(e))) {
    const first = new Date(s);
    return { start: isoDay(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1)), end: isoDay(s - DAY) };
  }
  const days = Math.max(1, Math.round((e - s) / DAY) + 1);
  return { start: isoDay(s - days * DAY), end: isoDay(s - DAY) };
}

/** The Set node: the request (as body) and the periods, as strings. */
export function workflowConfiguration(request: Any, now: Date): Any {
  const body = request && typeof request === "object" ? request : {};
  const s = body.date_range_start;
  const e = body.date_range_end;
  const today = zonedDay(now);
  const [y, m] = today.split("-").map(Number);
  let previousStart: string;
  let previousEnd: string;
  if (s && e) {
    ({ start: previousStart, end: previousEnd } = previousPeriod(s, e));
  } else {
    previousStart = isoDay(Date.UTC(y, m - 2, 1));
    previousEnd = isoDay(Date.UTC(y, m - 1, 0));
  }
  return {
    body,
    current_month_start: String(s || `${today.slice(0, 8)}01`),
    current_month_end: String(e || today),
    previous_month_start: previousStart,
    previous_month_end: previousEnd,
    trends_start_date: isoDay(dayMs(today) - 8 * DAY),
    trends_end_date: isoDay(dayMs(today) - DAY),
    client_name: String(body.client_name || ""),
    report_id: String(body.report_id || ""),
    date_range_start: String(body.date_range_start || ""),
    date_range_end: String(body.date_range_end || ""),
  };
}

// ── Prepare Brief Text ─────────────────────────────────────────────────────

/** The brief's text: a read file's text when there is one (none since 19 Oct 2026), else the brief saved in client setup. */
export function prepareBriefText(config: Any, file: { text?: unknown } = {}): Any {
  const body = config.body || config;
  const fallback = String(body.brief_text || config.brief_text || "").trim();
  const hasFile = !!(body.brief_file_id || config.brief_file_id);
  const text = typeof file.text === "string" ? file.text.trim() : "";
  const warning = hasFile && !text ? BRIEF_UNREAD_WARNING : "";
  return {
    brief_text: text || fallback,
    brief_source: text ? "file" : fallback ? "client_setup" : "none",
    brief_warning: warning ? warning + (fallback ? BRIEF_UNREAD_USED_SAVED : BRIEF_UNREAD_NO_TEXT) : "",
  };
}

// ── Combine Brief Context with Client Data ─────────────────────────────────

const BRIEF_KEYS = ["brand_voice", "target_audience", "content_themes", "brand_values", "competitive_positioning", "content_restrictions", "campaign_objectives"];

/**
 * The client, the periods and the brief context. briefAnalysis is what the
 * brief analysis answered ({ output } or { error }), or Prepare Brief Text's
 * output when there was no brief to analyze.
 */
export function combineBrief(briefAnalysisIn: Any, config: Any, prepared: Any): Any {
  const briefAnalysis = briefAnalysisIn || {};
  let clientData: Any = {};
  const wfBody = config.body || config;
  const wfClientName = config.client_name || wfBody.client_name;
  if (config && wfClientName) {
    clientData = { ...wfBody, ...config };
    clientData.client_name = wfClientName;
    const currentStart = wfBody.date_range_start || clientData.date_range_start || clientData.current_month_start;
    const currentEnd = wfBody.date_range_end || clientData.date_range_end || clientData.current_month_end;
    if (currentStart && currentEnd) {
      clientData.current_month_start = currentStart;
      clientData.current_month_end = currentEnd;
      const previous = previousPeriod(currentStart, currentEnd);
      clientData.previous_month_start = previous.start;
      clientData.previous_month_end = previous.end;
    }
  }
  clientData.brief_text = prepared?.brief_text || clientData.brief_text || "";
  const cfg = clientData;

  const contentPillarsRaw = clientData.content_pillars || "";
  let contentPillars: string[] = [];
  if (Array.isArray(contentPillarsRaw)) {
    contentPillars = contentPillarsRaw.map((p: Any) => (typeof p === "string" ? p : p && typeof p === "object" && p.name ? p.name : "")).filter(Boolean);
  } else if (typeof contentPillarsRaw === "string" && contentPillarsRaw.trim()) {
    contentPillars = contentPillarsRaw.split(",").map((p) => p.trim()).filter(Boolean);
  }
  let contentPillarsFull: Any[] = [];
  if (Array.isArray(clientData.content_pillars)) {
    contentPillarsFull = clientData.content_pillars.map((p: Any) => {
      if (typeof p === "string") return { name: p, description: "" };
      if (p && typeof p === "object") return { name: p.name || "", description: p.description || "" };
      return null;
    }).filter(Boolean);
  }

  const socialKeywordsRaw = clientData.social_keywords || "";
  const socialKeywords = Array.isArray(socialKeywordsRaw)
    ? socialKeywordsRaw
    : typeof socialKeywordsRaw === "string" ? socialKeywordsRaw.split(",").map((k) => k.trim()).filter(Boolean) : [];
  const trendsKeywordsRaw = clientData.trends_keywords || "";
  const trendsKeywords = typeof trendsKeywordsRaw === "string" ? trendsKeywordsRaw.trim() : Array.isArray(trendsKeywordsRaw) ? trendsKeywordsRaw.join(", ") : "";

  let profileIds = clientData.profile_ids || [];
  if (typeof profileIds === "string") profileIds = profileIds.split(",").map((id: string) => parseInt(id.trim(), 10)).filter((id: number) => !isNaN(id));
  const profiles = clientData.profiles || [];

  let geoArr = clientData.geo || ["US"];
  if (typeof geoArr === "string") geoArr = geoArr.split(",").map((s: string) => s.trim()).filter(Boolean);
  if (!Array.isArray(geoArr)) geoArr = [geoArr];
  if (geoArr.length === 0) geoArr = ["US"];

  let languagesArr = clientData.languages || clientData.language || ["en"];
  if (typeof languagesArr === "string") languagesArr = languagesArr.split(",").map((s: string) => s.trim()).filter(Boolean);
  if (!Array.isArray(languagesArr)) languagesArr = [languagesArr];
  if (languagesArr.length === 0) languagesArr = ["en"];

  const brandVoice = clientData.brand_voice || "";
  const brandBookText = clientData.brand_book_text || "";

  let briefContext: Any = {
    brand_voice: null, target_audience: null, content_themes: [], brand_values: [],
    competitive_positioning: null, content_restrictions: [], campaign_objectives: null,
  };
  const analyzed = briefAnalysis.output || briefAnalysis;
  const hasBriefAnalysis = BRIEF_KEYS.some((key) => (Array.isArray(analyzed[key]) ? analyzed[key].length > 0 : typeof analyzed[key] === "string" && analyzed[key].trim().length > 0));
  const briefWarning = prepared?.brief_warning || (!hasBriefAnalysis && clientData.brief_text ? BRIEF_NOT_SUMMARIZED_WARNING : "");
  if (hasBriefAnalysis) {
    briefContext = {
      brand_voice: briefAnalysis.output?.brand_voice || briefAnalysis.brand_voice || null,
      target_audience: briefAnalysis.output?.target_audience || briefAnalysis.target_audience || null,
      content_themes: briefAnalysis.output?.content_themes || briefAnalysis.content_themes || [],
      brand_values: briefAnalysis.output?.brand_values || briefAnalysis.brand_values || [],
      competitive_positioning: briefAnalysis.output?.competitive_positioning || briefAnalysis.competitive_positioning || null,
      content_restrictions: briefAnalysis.output?.content_restrictions || briefAnalysis.content_restrictions || [],
      campaign_objectives: briefAnalysis.output?.campaign_objectives || briefAnalysis.campaign_objectives || null,
    };
  } else if (clientData.brief_text && clientData.brief_text.trim()) {
    briefContext = { ...briefContext, raw_brief: clientData.brief_text };
  }

  return {
    report_id: clientData.report_id || "",
    client_name: clientData.client_name || "",
    sprout_customer_id: clientData.sprout_customer_id || "",
    profile_ids: profileIds,
    profiles,
    keywords: clientData.keywords || "",
    social_keywords: socialKeywords,
    trends_keywords: trendsKeywords,
    primary_platforms: clientData.primary_platforms || "Instagram,TikTok,Facebook",
    geo: geoArr,
    languages: languagesArr,
    timezone: clientData.timezone || "UTC",
    brand_voice: brandVoice,
    brand_book_text: brandBookText,
    brand_notes: clientData.brand_notes || "",
    brief_file_id: clientData.brief_file_id || "",
    brief_text: clientData.brief_text || "",
    content_pillars: contentPillars,
    content_pillars_full: contentPillarsFull,
    date_ranges: {
      current_month: { start: cfg.current_month_start, end: cfg.current_month_end },
      previous_month: { start: cfg.previous_month_start, end: cfg.previous_month_end },
    },
    skip_trends: !!clientData.skip_trends,
    brief_context: briefContext,
    brief_warning: briefWarning,
    design_style_synthesis: clientData.design_style_synthesis || null,
    design_references: clientData.design_references || [],
    brand_book_file_path: clientData.brand_book_file_path || null,
  };
}

// ── Code in JavaScript (the Sprout setup) ──────────────────────────────────

/** The profiles and periods the Sprout reads use. customerId is the account every client's profiles live under. */
export function sproutSetup(combined: Any, config: Any, customerId: string): Any {
  const clientData: Any = combined?.client_name ? combined : config?.client_name ? config : (config?.body?.client_name ? config.body : {});
  let profileIds = clientData.profile_ids || [];
  if (typeof profileIds === "string") profileIds = profileIds.split(",").map((id: string) => parseInt(id.trim(), 10)).filter((id: number) => !isNaN(id));
  profileIds = profileIds.map((id: Any) => (typeof id === "number" ? id : parseInt(id, 10))).filter((id: number) => !isNaN(id));
  if (profileIds.length === 0) {
    const fallback = clientData.sprout_profile_ids || "";
    if (typeof fallback === "string" && fallback.trim()) profileIds = fallback.split(",").map((id: string) => parseInt(id.trim(), 10)).filter((id: number) => !isNaN(id));
  }
  const profiles = clientData.profiles || [];
  let currentStart: string, currentEnd: string, previousStart: string, previousEnd: string;
  if (clientData.date_ranges && clientData.date_ranges.current_month) {
    currentStart = clientData.date_ranges.current_month.start;
    currentEnd = clientData.date_ranges.current_month.end;
    previousStart = clientData.date_ranges.previous_month.start;
    previousEnd = clientData.date_ranges.previous_month.end;
  } else {
    currentStart = clientData.current_month_start;
    currentEnd = clientData.current_month_end;
    previousStart = clientData.previous_month_start;
    previousEnd = clientData.previous_month_end;
  }
  return {
    profile_ids: profileIds,
    profiles,
    sprout_customer_id: customerId,
    client_name: clientData.client_name || "",
    report_id: clientData.report_id || "",
    current_month_start: currentStart,
    current_month_end: currentEnd,
    previous_month_start: previousStart,
    previous_month_end: previousEnd,
  };
}

/** Has Sprout Profiles. */
export const hasSproutProfiles = (setup: Any) => Array.isArray(setup?.profile_ids) && setup.profile_ids.length > 0;

/** Skip Sprout Analytics: the aggregate's shape with nothing in it, for a brand with no Sprout profile. */
export function skipSproutAnalytics(setup: Any): Any {
  return {
    profiles: [],
    platform_metrics: {},
    platform_breakdown: [],
    overall_totals: {},
    metric_scope: "reporting_period",
    top_post_metric_scope: "lifetime",
    top_posts: [],
    top_posts_by_platform: {},
    reporting_period: {
      current_month: { start: setup.current_month_start || "", end: setup.current_month_end || "" },
      previous_month: { start: setup.previous_month_start || "", end: setup.previous_month_end || "" },
    },
    month_comparison: {},
    _empty: true,
    _skipped: true,
    reason: "no_sprout_profiles",
    performance_note: "No Sprout Social profile is connected for this brand yet, so there is no performance data in this report. Performance sections fill in once the brand's social accounts are connected.",
  };
}

// ── Aggregate Sprout Social Data ───────────────────────────────────────────

/** The four Sprout reads, each as the pages it answered (one page body per item, as n8n's pagination gives them). */
export interface SproutPages {
  current: Any[];
  previous: Any[];
  posts: Any[];
  previous_posts: Any[];
}

const NETWORK_TO_DISPLAY: Record<string, string> = {
  twitter: "Twitter/X", facebook: "Facebook", instagram: "Instagram",
  fb_instagram_account: "Instagram", linkedin: "LinkedIn",
  linkedin_company: "LinkedIn", tiktok: "TikTok", youtube: "YouTube",
  pinterest: "Pinterest", threads: "Threads",
};
export function displayNetwork(s: unknown): string {
  if (!s) return "Unknown";
  return NETWORK_TO_DISPLAY[String(s).toLowerCase()] || String(s);
}

/**
 * A metric by its flat key or a dotted path; 0 when absent. Not clamped: a day
 * of profile figures can hold a negative correction (+3 and -1 shares make 2
 * for the month), so days are summed as Sprout answers and the total is
 * clamped once, with floorAtZero.
 */
function getMetric(metricsObj: Any, ...keys: string[]): number {
  if (!metricsObj) return 0;
  for (const key of keys) {
    const flatVal = metricsObj[key];
    if (flatVal !== undefined && flatVal !== null) return Number(flatVal) || 0;
    if (key.includes(".")) {
      let current: Any = metricsObj;
      for (const part of key.split(".")) {
        if (current && typeof current === "object") current = current[part];
        else { current = undefined; break; }
      }
      if (current !== undefined && current !== null) return Number(current) || 0;
    }
  }
  return 0;
}

/** A count is never below zero, whatever Sprout's corrections add up to. */
const floorAtZero = (n: number): number => Math.max(0, n);

const METRIC_KEYS = ["impressions", "reactions", "link_clicks", "video_views", "comments", "shares", "engagements"] as const;

/** Rounded to a tenth of a percent; null when the previous period was zero and this one is not. */
export function calcChange(current: number, previous: number): number | null {
  if (previous === 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** One metric's month-over-month change, as a report stores it. */
export interface MetricChange { current: number; previous: number; absolute: number; percent: number | null }
export function metricChange(current: number, previous: number): MetricChange {
  return { current, previous, absolute: current - previous, percent: calcChange(current, previous) };
}

/** The comparison's summary line for one metric ("shares: ↓ 50% (-1)"). */
export function changeSummaryLine(metric: string, change: MetricChange): string {
  const pct = change.percent;
  const dir = (pct as number) > 0 ? "↑" : (pct as number) < 0 ? "↓" : "→";
  return `${metric.replace(/_/g, " ")}: ${pct === null ? "new activity (previous period was zero)" : dir + " " + Math.abs(pct) + "%"} (${change.absolute >= 0 ? "+" : ""}${change.absolute})`;
}

/** The metrics the run summary carries a change for, as metrics_summary.<metric>_change. */
export const SUMMARY_CHANGE_METRICS = ["impressions", "reactions", "link_clicks", "video_views", "comments", "shares"] as const;
/**
 * The run summary's change figures, read from the comparison's changes. A
 * metric whose previous period was zero has no percent change: null, as the
 * comparison says ("new activity"). QA 22 Nov 2026: it was written as 0, read
 * as "no change" by the API and MCP report lists.
 */
export function metricsSummaryChanges(changes: Any): Record<string, number | null> {
  return Object.fromEntries(SUMMARY_CHANGE_METRICS.map((m) => [`${m}_change`, changeOf(changes?.[m])]));
}

/** One metric's percent change: null when its previous period was zero, 0 when there is no figure at all. */
function changeOf(change: Any): number | null {
  if (change && change.percent === null) return null;
  return Number(change?.percent) || 0;
}

/** The period totals, per platform and overall, the month-over-month changes, and the top posts. Throws on an incomplete or out-of-period answer. */
export function aggregateSprout(a: { pages: SproutPages; combined: Any; config: Any; setup: Any }): Any {
  let config: Any = {};
  const cbc = a.combined;
  if (cbc && cbc.date_ranges) {
    config = {
      current_month_start: cbc.date_ranges.current_month?.start || "",
      current_month_end: cbc.date_ranges.current_month?.end || "",
      previous_month_start: cbc.date_ranges.previous_month?.start || "",
      previous_month_end: cbc.date_ranges.previous_month?.end || "",
    };
  }
  if (!config.current_month_start) config = { ...a.config };
  const profileMetadata: Any[] = a.setup?.profiles || [];

  const readRows = (name: string, pages: Any[], start: string, end: string, posts = false): Any[] => {
    const rows: Any[] = [];
    const seen = new Set<string>();
    let expectedPages = 1;
    for (const response of pages ?? []) {
      if (response?.error || !Array.isArray(response?.data)) throw new Error(name + ": no valid analytics response");
      expectedPages = Math.max(expectedPages, Number(response.paging?.total_pages || 1));
      for (const row of response.data) {
        const dims = row.dimensions || {};
        const field = Object.keys(dims).find((key) => key.startsWith("reporting_period"));
        const date = posts ? String(row.created_time || "").slice(0, 10) : String(dims[field as string] || "").slice(0, 10);
        if (!posts && (!date || date < start || date > end)) throw new Error(name + ": returned a date outside the requested reporting period");
        const key = posts ? (row.guid || row.perma_link || JSON.stringify([dims.customer_profile_id, row.created_time, row.text])) : String(dims.customer_profile_id) + ":" + date;
        if (!seen.has(key)) { seen.add(key); rows.push(row); }
      }
    }
    if ((pages ?? []).length < expectedPages) throw new Error(name + ": not all API pages were retrieved");
    return rows;
  };
  const currentMonthData = readRows("Get Sprout Social Analytics Data", a.pages.current, config.current_month_start, config.current_month_end);
  const previousMonthData = readRows("Get Previous Month Sprout Analytics", a.pages.previous, config.previous_month_start, config.previous_month_end);
  // Ad creatives Sprout lists beside the posts are not posts the brand published (sprout/postTypes.ts).
  const postAnalyticsData = publishedPosts(readRows("Get Sprout Social Post Analytics", a.pages.posts, config.current_month_start, config.current_month_end, true));
  const prevPostAnalyticsData = publishedPosts(readRows("Get Previous Month Post Analytics", a.pages.previous_posts, config.previous_month_start, config.previous_month_end, true));

  const profileIdToNetwork: Record<string, string> = {};
  for (const p of profileMetadata) {
    const pid = String(p.id || p.customer_profile_id || "");
    if (pid) profileIdToNetwork[pid] = displayNetwork(p.network || p.network_type || "");
  }
  for (const post of postAnalyticsData.concat(prevPostAnalyticsData)) {
    const pid = String((post.dimensions || {}).customer_profile_id || post.customer_profile_id || "");
    const net = post.network_type || post.network || "";
    if (pid && net && !profileIdToNetwork[pid]) profileIdToNetwork[pid] = displayNetwork(net);
  }
  const networkOf = (item: Any) => profileIdToNetwork[String(item.dimensions?.customer_profile_id || item.customer_profile_id || "")];

  const mapPost = (post: Any) => {
    // A post's lifetime figures are one reading each, not a sum of days: a count below zero reads as zero.
    const lifetime = (...keys: string[]) => floorAtZero(getMetric(post.metrics || {}, ...keys));
    // A post the brand or the client paid to promote (Sprout's is_boosted, Facebook and TikTok): its counts may hold the paid
    // reach, so it is marked. Its figures stay Sprout's totals: organic impressions beside engagements that include the boost
    // would overstate its engagement rate.
    const boosted = post.is_boosted === true || post.is_boosted === "true";
    const impressions = lifetime("lifetime.impressions", "impressions");
    // Sprout's organic share of the post's impressions (Facebook gives it with the paid share; Instagram gives it equal to the total).
    const organicRaw = (post.metrics || {})["lifetime.impressions_organic"];
    const impressionsOrganic = organicRaw === undefined || organicRaw === null ? null : floorAtZero(Number(organicRaw) || 0);
    const reactions = lifetime("lifetime.reactions", "reactions", "likes");
    const comments = lifetime("lifetime.comments_count", "comments_count", "comments", "lifetime.comments");
    const shares = lifetime("lifetime.shares_count", "shares_count", "shares", "lifetime.shares");
    const linkClicks = lifetime("lifetime.post_link_clicks", "post_link_clicks", "link_clicks");
    const videoViews = lifetime("lifetime.video_views", "video_views");
    const engagements = lifetime("lifetime.engagements", "engagements");
    const likes = lifetime("lifetime.likes", "likes");
    const pid = String((post.dimensions || {}).customer_profile_id || post.customer_profile_id || "");
    const networkFromPost = post.network_type || post.network || "";
    const dn = networkFromPost ? displayNetwork(networkFromPost) : (profileIdToNetwork[pid] || "Unknown");
    return {
      permalink: post.perma_link || post.url || "",
      url: post.perma_link || post.url || "",
      text: post.text || post.caption || post.message || "",
      content: post.text || post.caption || post.message || "",
      network_type: dn.toUpperCase(),
      platform: dn.toUpperCase(),
      platform_display: dn,
      post_type: post.post_type || "",
      content_category: post.content_category || "",
      impressions, ...(impressionsOrganic !== null ? { impressions_organic: impressionsOrganic } : {}), reactions, likes, comments, shares,
      link_clicks: linkClicks, video_views: videoViews, engagements,
      engagement: lifetime("lifetime.engagements") || (reactions + comments + shares + linkClicks),
      metric_scope: "lifetime",
      posted_at: post.created_time || "",
      ...(boosted ? { boosted: true } : {}),
    };
  };

  const extractProfileMetrics = (metrics: Any, network: string | undefined) => {
    const reactions = getMetric(metrics, "reactions", "likes");
    const comments = getMetric(metrics, "comments_count", "comments");
    const shares = getMetric(metrics, "shares_count", "shares");
    const engagements = network === "Instagram"
      ? getMetric(metrics, "likes", "reactions") + comments + shares + getMetric(metrics, "saves") + getMetric(metrics, "story_replies")
      : network === "LinkedIn"
      ? reactions + comments + shares + getMetric(metrics, "post_content_clicks", "post_link_clicks")
      : reactions + comments + shares + getMetric(metrics, "post_link_clicks") + getMetric(metrics, "post_content_clicks_other");
    return {
      engagements,
      impressions: getMetric(metrics, "impressions", "lifetime.impressions"),
      reactions: getMetric(metrics, "reactions", "lifetime.reactions", "likes"),
      link_clicks: getMetric(metrics, "post_link_clicks", "lifetime.post_link_clicks", "link_clicks", "clicks"),
      video_views: getMetric(metrics, "video_views", "lifetime.video_views"),
      comments: getMetric(metrics, "comments_count", "comments"),
      shares: getMetric(metrics, "shares_count", "shares"),
    } as Record<(typeof METRIC_KEYS)[number], number>;
  };

  const aggregateMetrics = (dataArray: Any[]) => {
    const totals = Object.fromEntries(METRIC_KEYS.map((key) => [key, 0])) as Record<string, number>;
    for (const item of dataArray) {
      const m = extractProfileMetrics(item.metrics || item || {}, networkOf(item));
      for (const k of METRIC_KEYS) totals[k] += m[k];
    }
    for (const k of METRIC_KEYS) totals[k] = floorAtZero(totals[k]);
    return totals;
  };
  // QA 10 Dec 2026 (BetterBee, November): the report is the organic report ("Paid ad campaigns are not
  // included"), but the profiles endpoint's page totals carry the ads: 237,430 impressions where the posts had
  // 1,079, Instagram "likes" of 221 where the posts had 37. The period's figures are therefore the posts
  // published in it, at their lifetime figures, impressions at Sprout's organic share; they add up to Sprout's
  // own organic figures. The page totals are kept apart (page_totals) and never shown as organic.
  const currentMapped = postAnalyticsData.map(mapPost);
  const previousMapped = prevPostAnalyticsData.map(mapPost);
  const postFigures = (post: Any): Record<(typeof METRIC_KEYS)[number], number> => ({
    impressions: post.impressions_organic ?? post.impressions,
    reactions: post.reactions, link_clicks: post.link_clicks, video_views: post.video_views,
    comments: post.comments, shares: post.shares, engagements: post.engagement,
  });
  const sumPosts = (posts: Any[]) => {
    const totals = Object.fromEntries(METRIC_KEYS.map((key) => [key, 0])) as Record<string, number>;
    for (const post of posts) { const f = postFigures(post); for (const k of METRIC_KEYS) totals[k] += f[k]; }
    for (const k of METRIC_KEYS) totals[k] = floorAtZero(totals[k]);
    return totals;
  };
  const currentTotals = sumPosts(currentMapped);
  const previousTotals = sumPosts(previousMapped);

  const buildPlatformMetrics = (postRecords: Any[]) => {
    const pm: Record<string, Any> = {};
    const ensure = (dn: string) => {
      if (!pm[dn]) pm[dn] = { impressions: 0, reactions: 0, link_clicks: 0, video_views: 0, comments: 0, shares: 0, engagements: 0, post_count: 0, profile_names: [], profile_ids: [] };
      return pm[dn];
    };
    for (const p of profileMetadata) {
      const entry = ensure(displayNetwork(p.network || p.network_type || ""));
      const nm = p.native_name || p.name || "";
      const pid = p.id || p.customer_profile_id || "";
      if (nm && !entry.profile_names.includes(nm)) entry.profile_names.push(nm);
      if (pid !== "" && pid !== undefined && pid !== null && !entry.profile_ids.includes(pid)) entry.profile_ids.push(pid);
    }
    for (const post of postRecords) {
      const dn = post.platform_display || "Unknown";
      const entry = ensure(dn);
      const f = postFigures(post);
      for (const k of METRIC_KEYS) entry[k] += f[k];
      entry.post_count += 1;
    }
    for (const entry of Object.values(pm)) for (const k of [...METRIC_KEYS, "post_count"]) entry[k] = floorAtZero(entry[k]);
    return pm;
  };
  // Each network's followers (Sprout's lifetime_snapshot.followers_count): every profile's newest reading in the
  // period, added up across the network's profiles; none when a profile of it has no reading (a total over fewer
  // profiles would understate it), as competitive/ownedSource.ts newestFollowers reads them.
  const followersByNetwork = (rows: Any[]): Record<string, number | null> => {
    const newest = new Map<string, { date: string; followers: number }>();
    for (const row of rows) {
      const raw = (row.metrics || {})["lifetime_snapshot.followers_count"];
      if (raw === undefined || raw === null || !Number.isFinite(Number(raw))) continue;
      const id = String(row.dimensions?.customer_profile_id || "");
      const field = Object.keys(row.dimensions || {}).find((key) => key.startsWith("reporting_period"));
      const date = String(row.dimensions?.[field as string] || "");
      const seen = newest.get(id);
      if (!seen || date > seen.date) newest.set(id, { date, followers: Number(raw) });
    }
    const out: Record<string, number | null> = {};
    for (const p of profileMetadata) {
      const dn = displayNetwork(p.network || p.network_type || "");
      const reading = newest.get(String(p.id || p.customer_profile_id || ""));
      out[dn] = dn in out && out[dn] === null ? null : reading ? (out[dn] ?? 0) + reading.followers : null;
    }
    return out;
  };
  const currentFollowers = followersByNetwork(currentMonthData);
  const previousFollowers = followersByNetwork(previousMonthData);
  const currentPlatform = buildPlatformMetrics(currentMapped);
  const previousPlatform = buildPlatformMetrics(previousMapped);

  const platformMetrics: Record<string, Any> = {};
  for (const dn of Object.keys(currentPlatform)) {
    const e = currentPlatform[dn];
    platformMetrics[dn] = {
      impressions: e.impressions, reactions: e.reactions, link_clicks: e.link_clicks,
      video_views: e.video_views, comments: e.comments, shares: e.shares, engagements: e.engagements,
      post_count: e.post_count,
      profile_name: (e.profile_names || [])[0] || "",
      profile_id: (e.profile_ids || [])[0] || "",
      profile_names: e.profile_names || [],
      profile_ids: e.profile_ids || [],
    };
  }

  const pick = (o: Any) => {
    const out: Record<string, number> = {};
    for (const k of METRIC_KEYS) out[k] = (o && o[k]) || 0;
    return out;
  };
  const allNetworks = new Set([...Object.keys(currentPlatform), ...Object.keys(previousPlatform)]);
  const platformBreakdown: Any[] = [];
  for (const dn of allNetworks) {
    if (dn === "Unknown") continue;
    const cur = currentPlatform[dn] || {};
    const prev = previousPlatform[dn] || {};
    const changes: Record<string, Any> = {};
    for (const metric of METRIC_KEYS) {
      changes[metric] = metricChange(cur[metric] || 0, prev[metric] || 0);
    }
    platformBreakdown.push({
      network: dn,
      profile_names: cur.profile_names && cur.profile_names.length ? cur.profile_names : (prev.profile_names || []),
      profile_ids: cur.profile_ids && cur.profile_ids.length ? cur.profile_ids : (prev.profile_ids || []),
      current: pick(cur),
      previous: pick(prev),
      changes,
      post_count: cur.post_count || 0,
      previous_post_count: prev.post_count || 0,
      followers: { current: currentFollowers[dn] ?? null, previous: previousFollowers[dn] ?? null },
      has_previous: Object.keys(prev).length > 0 && previousMonthData.length > 0,
    });
  }
  platformBreakdown.sort((x, y) => (y.current.impressions || 0) - (x.current.impressions || 0));

  const monthComparison: Any = {
    current_month: currentTotals,
    previous_month: previousTotals,
    changes: {},
    summary: [],
    data_quality: { has_previous_month: previousMonthData.length > 0, current_records: currentMonthData.length, previous_records: previousMonthData.length },
  };
  for (const metric of METRIC_KEYS) {
    const change = metricChange(currentTotals[metric] || 0, previousTotals[metric] || 0);
    monthComparison.changes[metric] = change;
    monthComparison.summary.push(changeSummaryLine(metric, change));
  }

  const allMappedPosts = currentMapped.filter((post) => post.url);
  const topPosts = [...allMappedPosts].sort((x, y) => y.engagement - x.engagement).slice(0, 10);
  const TOP_N_PER_PLATFORM = 5;
  const grouped: Record<string, Any[]> = {};
  for (const post of allMappedPosts) {
    const dn = post.platform_display || "Unknown";
    if (dn === "Unknown") continue;
    (grouped[dn] ??= []).push(post);
  }
  const topPostsByPlatform: Record<string, Any[]> = {};
  // The same posts ranked by impressions (ties by engagement): the report page's "by impressions" view reads this per network, so a network the overall top 10 does not reach still has its own best posts.
  const topPostsByPlatformImpressions: Record<string, Any[]> = {};
  for (const dn of Object.keys(grouped)) {
    topPostsByPlatform[dn] = [...grouped[dn]].sort((x, y) => y.engagement - x.engagement).slice(0, TOP_N_PER_PLATFORM);
    topPostsByPlatformImpressions[dn] = [...grouped[dn]].sort((x, y) => y.impressions - x.impressions || y.engagement - x.engagement).slice(0, TOP_N_PER_PLATFORM);
  }

  return {
    profiles: profileMetadata.map((p) => ({
      id: p.id || p.customer_profile_id,
      name: p.native_name || p.name,
      network: p.network || p.network_type,
      network_display: displayNetwork(p.network || p.network_type || ""),
      url: p.native_link || "",
    })),
    platform_metrics: platformMetrics,
    platform_breakdown: platformBreakdown,
    overall_totals: currentTotals,
    metric_scope: "posts_published_organic",
    count_rule: POST_COUNT_RULE,
    top_post_metric_scope: "lifetime",
    // The page's own totals from the profiles endpoint, ads included: kept for reference, never shown as organic.
    page_totals: { current: aggregateMetrics(currentMonthData), previous: aggregateMetrics(previousMonthData) },
    top_posts: topPosts,
    top_posts_by_platform: topPostsByPlatform,
    top_posts_by_platform_impressions: topPostsByPlatformImpressions,
    boosted_posts: allMappedPosts.filter((post) => post.boosted).length,
    reporting_period: {
      current_month: { start: config.current_month_start, end: config.current_month_end },
      previous_month: { start: config.previous_month_start, end: config.previous_month_end },
    },
    month_comparison: monthComparison,
  };
}

// ── Attach Post Thumbnails ─────────────────────────────────────────────────

/** Each post with a permalink gets its Sprout thumbnail and media type, joined on the permalink. postPages: both posts reads, as pages. */
export function attachPostThumbnails(aggregate: Any, postPages: Any[]): Any {
  const out = JSON.parse(JSON.stringify(aggregate));
  const byLink = new Map<string, Any>();
  for (const page of postPages) {
    const list = page && Array.isArray(page.data) ? page.data : [];
    for (const p of list) {
      if (!p || typeof p !== "object") continue;
      const link = String(p.perma_link || p.url || "");
      const media = Array.isArray(p.visual_media) ? p.visual_media[0] : null;
      if (link && media && media.thumbnail_url) byLink.set(link, media);
    }
  }
  const stamp = (post: Any) => {
    const m = byLink.get(String(post.permalink || post.url || ""));
    if (!m) return;
    if (!post.thumbnail_url) post.thumbnail_url = m.thumbnail_url;
    if (!post.media_type) post.media_type = m.media_type || "";
  };
  const walk = (v: Any, depth: number) => {
    if (depth > 8 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (v.permalink || v.url) stamp(v);
    for (const k of Object.keys(v)) walk(v[k], depth + 1);
  };
  walk(out, 0);
  return out;
}

// ── Industry trends (Trends plan, Task 16) ─────────────────────────────────

// The report reads the trends the weekly trend collection stored for its
// period (storedTrends.ts) in place of n8n's Prepare Trend Inputs, its two
// scrapers (TikTok, Instagram) and their normalizers, which are no longer
// ported: the in-app report makes no Apify call.

/**
 * Whether a run reads the stored trends: always, except for a request that
 * asked for none. The app has sent no trend switch since 9 Nov 2026 (Trends
 * Task 12); a stored request with skip_trends: true is an earlier run's,
 * replayed as it ran.
 */
export const readsTrends = (client: Any): boolean => client?.skip_trends !== true;

/** n8n's spam signals (its trend normalizers' isSpam), kept for the weekly trend collection's rules (trends/rules.ts). */
export const SPAM_SIGNALS = [
  /\b(crypto|bitcoin|btc|ethereum|eth|nft|airdrop|binance|coinbase|token|defi|web3|blockchain|solana|memecoin)\b/i,
  /\b(casino|poker|slots?|betting|bet365|jackpot|roulette)\b/i,
  /\b(f4f|l4l|follow\s*for\s*follow|like\s*for\s*like|follow\s*back|gain\s*followers|free\s*followers)\b/i,
  /\b(onlyfans|18\+|nsfw|xxx|sex|nude|dating\s*site)\b/i,
  /\b(make\s*money\s*fast|passive\s*income\s*\d|earn\s*\$?\d{4,}|work\s*from\s*home\s*\$|financial\s*freedom\s*secret)\b/i,
  /\b(link\s*in\s*bio.*free|dm\s*for\s*price|limited\s*offer|act\s*now)\b/i,
];

// ── Build Normalized Client Object, Attach Competitive Context ─────────────

/**
 * Merge All Data Sources and Build Normalized Client Object: the Sprout item
 * among the items, and the period's stored industry trends as the synthesis
 * reads them (storedTrends.ts trendsForModel) where n8n put its TikTok and
 * Instagram posts (trends, with their counts in _meta).
 */
export function buildNormalizedClient(allItems: Any[], config: Any, clientData: Any, now: Date, industryTrends: IndustryTrends | null = null): Any {
  let sproutData: Any = { profiles: [], platform_metrics: {}, platform_breakdown: [], top_posts: [], top_posts_by_platform: {}, overall_totals: {}, reporting_period: {}, month_comparison: {} };
  for (const json of allItems) {
    if (json.profiles !== undefined || json.month_comparison !== undefined || json.overall_totals !== undefined) { sproutData = json; break; }
  }
  const clientProfileIds = (clientData.sprout_profile_ids || "").toString().split(",").map((id: string) => parseInt(id.trim(), 10)).filter((id: number) => !isNaN(id));
  let clientProfiles = sproutData.profiles || [];
  if (clientProfileIds.length > 0) clientProfiles = clientProfiles.filter((profile: Any) => clientProfileIds.includes(profile.id));

  let geoArr = clientData.geo || ["US"];
  if (typeof geoArr === "string") geoArr = geoArr.split(",").map((s: string) => s.trim()).filter(Boolean);
  if (!Array.isArray(geoArr)) geoArr = [geoArr];
  let languagesArr = clientData.languages || clientData.language || ["en"];
  if (typeof languagesArr === "string") languagesArr = languagesArr.split(",").map((s: string) => s.trim()).filter(Boolean);
  if (!Array.isArray(languagesArr)) languagesArr = [languagesArr];

  return {
    client_name: clientData.client_name || "Unknown Client",
    report_window: {
      current_month: clientData.date_ranges?.current_month || sproutData.reporting_period?.current_month || { start: config.current_month_start, end: config.current_month_end },
      previous_month: clientData.date_ranges?.previous_month || sproutData.reporting_period?.previous_month || { start: config.previous_month_start, end: config.previous_month_end },
    },
    context: {
      geo: geoArr,
      languages: languagesArr,
      timezone: clientData.timezone || "UTC",
      brand_voice: clientData.brand_voice || "",
      brand_book_text: clientData.brand_book_text || "",
      primary_platforms: typeof clientData.primary_platforms === "string"
        ? clientData.primary_platforms.split(",").map((p: string) => p.trim())
        : clientData.primary_platforms || ["Instagram", "TikTok", "LinkedIn"],
      brand_notes: clientData.brand_notes || "",
      brief_context: clientData.brief_context || {},
      content_pillars: clientData.content_pillars || [],
      design_style_synthesis: clientData.design_style_synthesis || null,
      has_design_references: Array.isArray(clientData.design_references) && clientData.design_references.length > 0,
      has_brand_book: !!clientData.brand_book_file_path,
    },
    skip_trends: !!clientData.skip_trends,
    sprout: {
      profiles: clientProfiles,
      platform_metrics: sproutData.platform_metrics || {},
      overall_totals: sproutData.overall_totals || {},
      top_posts: sproutData.top_posts || [],
      month_comparison: sproutData.month_comparison || {},
      platform_breakdown: sproutData.platform_breakdown || [],
      top_posts_by_platform: sproutData.top_posts_by_platform || {},
      // What the totals are (posts' organic figures or profile activity): the deck's scope note says it.
      metric_scope: sproutData.metric_scope || "reporting_period",
    },
    industry_trends: trendsForModel(industryTrends),
    _meta: {
      industry_themes: industryTrends?.themes?.length ?? 0,
      industry_posts: industryTrends?.posts?.length ?? 0,
      profiles_count: clientProfiles.length,
      generated_at: now.toISOString(),
    },
  };
}

/** The latest competitive report the request carried, compacted, or null. */
export function attachCompetitiveContext(normalized: Any, config: Any): Any {
  return { ...normalized, competitive_context: config.body?.competitive_context ?? config.competitive_context ?? null };
}

// ── Build Presentation Content ─────────────────────────────────────────────

/**
 * Every change from n8n's deck text, as [n8n's text, the port's text]; the
 * parity test applies them to n8n's output and must get the port's.
 */
export const DECK_EDITS: ReadonlyArray<readonly [RegExp, string]> = [
  [/CRITICAL CONTENT RULES \(follow exactly - do not deviate\):/g, "CRITICAL CONTENT RULES (follow exactly, do not deviate):"],
  [/^▸ (.+) \u2014 (\d+) posts$/gm, "▸ $1: $2 posts"],
  [/grouped bar chart \u2014 one row\/group per platform\./g, "grouped bar chart, one row or group per platform."],
  [/^● (.+) \u2014 TOP POSTS$/gm, "● $1: TOP POSTS"],
  [/\(EXTERNAL ACCOUNTS - NOT /g, "(EXTERNAL ACCOUNTS, NOT "],
  [/^• Sprout Social API - /gm, "• Sprout Social API: "],
  [/^• Sprout Social - not connected/gm, "• Sprout Social: not connected"],
  [/^• TikTok Trend Scraper - /gm, "• TikTok Trend Scraper: "],
  [/^• Instagram Trend Scraper - /gm, "• Instagram Trend Scraper: "],
  [/% - prioritize improvement$/gm, "%, prioritize improvement"],
];

/**
 * n8n's deck when it had no trends, against the port's when no trends are
 * stored for the period (Trends plan, Task 16): the deck reads the stored
 * themes, so n8n's slide about missing trends and its scraper lines go, and
 * the lines that name trends are said only when there are some. Applied
 * after DECK_EDITS; the parity test compares the two with these.
 */
export const DECK_TREND_EDITS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\n---\n\nSLIDE 7: TREND ANALYSIS\n\nTrend analysis was not included in this report\.[^]*?client onboarding screen\.\n/g, ""],
  [/^SLIDE 8: ACTION ITEMS & NEXT STEPS$/gm, "SLIDE 7: ACTION ITEMS & NEXT STEPS"],
  [/^SLIDE 10: DATA SOURCES & METHODOLOGY$/gm, "SLIDE 9: DATA SOURCES & METHODOLOGY"],
  [/^• Test hooks inspired by top-performing TikTok content\n/gm, ""],
  [/^• Test at least 3 new content formats from trend analysis\n/gm, ""],
  [/^• (?:TikTok|Instagram) Trend Scraper: .*\n/gm, ""],
  [/^• Engagement Scoring: .*\n/gm, ""],
  [/^• Language Filter: .*\n/gm, ""],
  [/^• Hashtags Searched: .*\n/gm, ""],
];

// Half of an emoji (a lone UTF-16 surrogate) makes Gamma fail the whole deck (USIMS, 10 Dec 2026).
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const wellFormed = (t: string) => t.replace(LONE_SURROGATE, "");

/** A caption cut at maxLen, as n8n cut it, but never inside an emoji: a half left at the cut is dropped. */
function truncate(text: unknown, maxLen = 200): string {
  if (!text) return "";
  const clean = wellFormed(String(text)).replace(/\n/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return wellFormed(clean.substring(0, maxLen)) + "...";
}
const n = (v: unknown) => Number(v || 0).toLocaleString("en-US");

/** The trend platforms and formats as a deck names them (trends/types.ts). */
const TREND_PLATFORM_NAMES: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", linkedin: "LinkedIn", youtube: "YouTube", pinterest: "Pinterest", facebook: "Facebook" };
const TREND_FORMAT_NAMES: Record<string, string> = { short_video: "Short video", long_video: "Long video", carousel: "Carousel", image: "Image", text: "Text post", pin: "Pin" };
const trendPlatformName = (p: unknown) => TREND_PLATFORM_NAMES[String(p).toLowerCase()] ?? String(p);
/** Example posts on the deck. */
export const DECK_TREND_EXAMPLES = 7;

/** The deck's example posts, from the themes it shows: each theme's first, then each one's second, and so on, every post once. */
function trendExamples(themes: ReportTrendTheme[], posts: ReportTrendPost[]): Array<{ post: ReportTrendPost; theme: string }> {
  const byUrl = new Map(posts.map((p) => [p.url, p]));
  const out: Array<{ post: ReportTrendPost; theme: string }> = [];
  const seen = new Set<string>();
  const depth = Math.max(0, ...themes.map((t) => t.post_urls.length));
  for (let i = 0; i < depth && out.length < DECK_TREND_EXAMPLES; i++) {
    for (const t of themes) {
      const post = byUrl.get(t.post_urls[i]);
      if (!post || seen.has(post.url)) continue;
      seen.add(post.url);
      out.push({ post, theme: t.title });
      if (out.length === DECK_TREND_EXAMPLES) break;
    }
  }
  return out;
}

const longDate = (now: Date) => now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * The Gamma prompt for the deck, and the counts n8n's summary reads from it.
 * ai: the analysis as the report shows it (shownFields.ts shownSocial: its
 * insights in place of the model-written fields when it has them). trends:
 * the period's stored industry trends, or null for none.
 */
export function buildPresentationContent(clientData: Any, ai: Any, now: Date, trends: IndustryTrends | null = null): Any {
  const aiOutput = ai?.output || ai || {};
  const clientName = clientData.client_name || "Client";
  const date = longDate(now);
  const momComparison = clientData.sprout?.month_comparison || {};
  const changes = momComparison.changes || {};
  const momSummary: string[] = momComparison.summary || [];
  const sproutTopPosts: Any[] = clientData.sprout?.top_posts || [];
  const overallTotals = clientData.sprout?.overall_totals || {};
  const platformBreakdown: Any[] = clientData.sprout?.platform_breakdown || [];
  const topPostsByPlatform = clientData.sprout?.top_posts_by_platform || {};
  // QA 10 Dec 2026: the scope note follows what the totals are, and names LinkedIn only for a report that has it.
  const organicPosts = clientData.sprout?.metric_scope === "posts_published_organic";
  const isLinkedIn = (v: unknown) => /linkedin/i.test(String(v ?? ""));
  const hasLinkedIn = platformBreakdown.some((p) => isLinkedIn(p?.network))
    || (Array.isArray(clientData.sprout?.profiles) && clientData.sprout.profiles.some((p: Any) => isLinkedIn(p?.network ?? p?.network_type ?? p?.network_display)));
  const linkedInClicks = hasLinkedIn ? " LinkedIn clicks include all post clicks, not only outbound link clicks." : "";
  const scopeNote = organicPosts
    ? "Totals are the organic figures of the posts published in the report dates, as of collection. Facebook/Instagram impressions use the provider's views metric." + linkedInClicks + " Top-post figures are lifetime metrics of those same posts."
    : "Profile totals cover only the report dates. Facebook/Instagram impressions use the provider's views metric." + linkedInClicks + " Top-post figures are lifetime metrics and are separate from these period totals.";
  const hasSprout = (Array.isArray(clientData.sprout?.profiles) && clientData.sprout.profiles.length > 0) || sproutTopPosts.length > 0 || Object.keys(overallTotals).length > 0;

  let platformBreakdownBlock = "";
  if (Array.isArray(platformBreakdown) && platformBreakdown.length > 0) {
    const pctStr = (ch: Any, k: string) => {
      const v = ch && ch[k] && typeof ch[k].percent === "number" ? ch[k].percent : null;
      if (v === null) return "";
      return " (" + (v > 0 ? "+" : "") + v + "% MoM)";
    };
    let body = organicPosts
      ? "Organic figures of the posts published in the report dates, compared with the posts of the preceding equal-length period:\n\n"
      : "Profile activity within the exact report dates, compared with the preceding equal-length period:\n\n";
    for (const p of platformBreakdown) {
      const c = p.current || {};
      const ch = p.changes || {};
      body += "▸ " + (p.network || "Platform").toUpperCase() + ": " + (p.post_count || 0) + " posts\n";
      body += "   Impressions: " + n(c.impressions) + pctStr(ch, "impressions") + "\n";
      body += "   Reactions: " + n(c.reactions) + pctStr(ch, "reactions") + "   |   Comments: " + n(c.comments) + pctStr(ch, "comments") + "   |   Shares: " + n(c.shares) + pctStr(ch, "shares") + "\n";
      body += "   Link Clicks: " + n(c.link_clicks) + pctStr(ch, "link_clicks") + "   |   Video Views: " + n(c.video_views) + pctStr(ch, "video_views") + "\n\n";
    }
    platformBreakdownBlock = "\n\n---\n\nSLIDE 3B: PLATFORM-BY-PLATFORM PERFORMANCE\n\n" + body + "Visualize as a comparison table or grouped bar chart, one row or group per platform.";
  }

  const industry = trends?.themes?.length ? trends : null;
  const onPlatform = (platform: string) => (industry ? industry.posts.filter((p) => p.platform === platform).length : 0);
  const contentPillars: string[] = clientData.context?.content_pillars || [];
  const sproutAnalysis = aiOutput.sprout_performance_analysis || {};
  const industryAnalysis = aiOutput.industry_trends_analysis || {};

  // The fall in reach is said with the post counts that sit behind it (the platform totals carry them).
  const postsNow = platformBreakdown.reduce((s, p) => s + (Number(p.post_count) || 0), 0);
  const postsBefore = platformBreakdown.reduce((s, p) => s + (Number(p.previous_post_count) || 0), 0);
  let keyInsight = "";
  if (changes.impressions?.percent < -50) {
    // QA 22 Nov 2026: "across all metrics" only when every measured metric fell; else the fall in impressions is named alone.
    const measured = SUMMARY_CHANGE_METRICS.filter((m) => typeof changes[m]?.percent === "number");
    const decline = measured.every((m) => changes[m].percent < 0)
      ? "Significant performance decline across all metrics requires immediate attention."
      : `Impressions fell ${Math.abs(changes.impressions.percent)}%, which requires immediate attention.`;
    keyInsight = postsBefore > postsNow
      ? `${decline} Content volume dropped from ${postsBefore} to ${postsNow} posts, directly impacting reach.`
      : decline;
  } else if (changes.impressions?.percent > 20) {
    keyInsight = `Strong growth momentum with ${changes.impressions?.percent}% increase in impressions. Top performing content themes should be expanded.`;
  } else {
    keyInsight = sproutAnalysis.month_over_month_summary || "See detailed analysis below.";
  }

  let prompt = `Create a professional Social Media Performance & Trend Analysis Report for ${clientName}.

DESIGN INSTRUCTIONS:
- Visually engaging executive presentation with modern, clean design
- Use charts/graphs for all metrics sections
- Each major section should be its own slide or slide group
- Highlight key numbers, percentages, and quotes prominently
- Include clickable links where URLs are provided
- Use brand colors if known, otherwise professional blue/gray palette

CRITICAL CONTENT RULES (follow exactly, do not deviate):
- This report contains TWO distinct kinds of posts. NEVER mix them:
  1. CLIENT OWN POSTS = posts published by ${clientName}'s OWN social accounts (their own results).
  2. TRENDING INDUSTRY POSTS = external, third-party posts from OTHER accounts, shown only as market/trend reference.
- The slide titled ${clientName}'S OWN TOP PERFORMING POSTS must use ONLY the posts listed in that section. Never replace, supplement, merge, or re-rank them with trending or industry posts.
- Replace any existing sample or placeholder posts in the template with the exact posts provided here; never keep template example posts.
- Reproduce every performance number and date EXACTLY from the supplied tables. Do not recalculate, estimate, or combine lifetime post metrics with period profile totals. Label Facebook/Instagram impressions as views${hasLinkedIn ? " and LinkedIn clicks as all post clicks" : ""}. Reproduce every post account/handle, metrics, caption text and URL EXACTLY as written. Do not invent, swap, summarize away, or reorder posts. Keep the given order.

---

SLIDE 1: TITLE

${clientName}
Social Performance Report
Reporting period: ${clientData.report_window?.current_month?.start} to ${clientData.report_window?.current_month?.end}
Generated: ${date}

---

SLIDE 2: EXECUTIVE SUMMARY

REPORT PERIOD: ${clientData.report_window?.current_month?.start || "Current Month"} to ${clientData.report_window?.current_month?.end || "Present"}

METRIC SCOPE NOTE (display visibly): ${scopeNote}

KEY METRICS AT A GLANCE:
`;
  for (const metric of momSummary) prompt += `• ${metric}\n`;
  prompt += `
⚡ KEY INSIGHT: ${keyInsight}

PLATFORMS ANALYZED: ${clientData.context?.primary_platforms?.join(", ") || "LinkedIn, Instagram, Facebook"}
CONTENT PILLARS: ${contentPillars.slice(0, 4).join(", ") || "See pillar analysis"}
`;
  if (hasSprout) {
    prompt += `
---

SLIDE 3: PERFORMANCE DASHBOARD

MONTH-OVER-MONTH COMPARISON (Visualize as bar chart or gauge):

`;
    for (const [metric, data] of Object.entries(changes) as Array<[string, Any]>) {
      if (data && typeof data.percent === "number") {
        const arrow = data.percent > 0 ? "↑" : data.percent < 0 ? "↓" : "→";
        const emoji = data.percent > 20 ? "🟢" : data.percent > 0 ? "🟡" : data.percent < -20 ? "🔴" : "⚪";
        const change = data.absolute >= 0 ? `+${n(data.absolute)}` : Number(data.absolute).toLocaleString("en-US");
        prompt += `${emoji} ${metric.replace(/_/g, " ").toUpperCase()}: ${arrow} ${Math.abs(data.percent)}% (${change})\n`;
      }
    }
    prompt += `
CURRENT PERIOD TOTALS:
• Total Impressions: ${n(overallTotals.impressions)}
• Total Reactions: ${n(overallTotals.reactions)}
• Period Engagements: ${n(overallTotals.engagements)}
• Period Comments: ${n(overallTotals.comments)}
• Period Shares: ${n(overallTotals.shares)}
• Total Link Clicks: ${n(overallTotals.link_clicks)}
• Total Video Views: ${n(overallTotals.video_views)}${platformBreakdownBlock}

---

SLIDE 4: PERFORMANCE INSIGHTS

KEY FINDINGS:
`;
    (sproutAnalysis.key_insights || ["Analysis pending"]).forEach((insight: string, i: number) => { prompt += `${i + 1}. ${insight}\n\n`; });
  } else {
    prompt += `
---

SLIDE 3: PERFORMANCE DATA

${clientName} has no social accounts connected for performance tracking yet, so this report carries no performance figures. Make this one short slide that says performance tracking starts once the brand's accounts are connected, and that this report is built from trend research, the competitive picture and the content plan. Do not show zeros, KPI tiles or charts here.

`;
  }

  if (hasSprout) {
    prompt += `
---

SLIDE 5: ${clientName}'S OWN TOP PERFORMING POSTS (CLIENT ACCOUNTS)

These are ${clientName}'s OWN best-performing posts from their OWN social accounts this period. Reproduce these EXACT posts, in this EXACT order. Do NOT replace or supplement them with the trending or industry posts shown on later slides:

`;
    const tppKeys = Object.keys(topPostsByPlatform || {});
    if (tppKeys.length > 0) {
      for (const network of tppKeys) {
        const posts: Any[] = topPostsByPlatform[network] || [];
        if (!posts.length) continue;
        prompt += `\n● ${network.toUpperCase()}: TOP POSTS\n`;
        posts.slice(0, 3).forEach((post, i) => {
          const metrics = `Lifetime metrics (not period totals). Impressions: ${n(post.impressions)} | Reactions: ${n(post.reactions)} | Comments: ${n(post.comments)} | Shares: ${n(post.shares)} | Clicks: ${n(post.link_clicks)}`;
          const postText = truncate(post.text || post.message || post.content || "No text available", 250);
          prompt += `\n📌 ${network.toUpperCase()} CLIENT POST ${i + 1}\n${metrics}\n"${postText}"\n${post.permalink || post.url || ""}\n`;
        });
      }
    } else if (sproutTopPosts.length > 0) {
      sproutTopPosts.slice(0, 5).forEach((post, i) => {
        const platform = post.network_type || post.platform || "Social";
        const metrics = `Lifetime metrics (not period totals). Impressions: ${n(post.impressions)} | Reactions: ${n(post.reactions)} | Clicks: ${n(post.link_clicks)}`;
        const postText = truncate(post.text || post.message || post.content || "No text available", 250);
        prompt += `\n📌 CLIENT OWN POST ${i + 1} [${platform.toUpperCase()}]\n${metrics}\n"${postText}"\n${post.permalink || post.url || ""}\n\n`;
      });
    } else {
      prompt += `No top posts data available for this period. This may indicate limited posting activity.\n`;
    }
  }

  prompt += `
---

SLIDE 6: CONTENT PILLAR ANALYSIS

DEFINED PILLARS: ${contentPillars.join(" | ") || "Not specified"}

✅ WELL-REPRESENTED IN CURRENT CONTENT:
`;
  for (const p of sproutAnalysis.pillar_alignment?.well_represented || ["See detailed analysis"]) prompt += `• ${p}\n`;
  prompt += `
⚠️ UNDERREPRESENTED (OPPORTUNITY AREAS):
`;
  for (const p of sproutAnalysis.pillar_alignment?.underrepresented || ["See detailed analysis"]) prompt += `• ${p}\n`;
  prompt += `
💡 PILLAR RECOMMENDATIONS:
`;
  (sproutAnalysis.pillar_alignment?.recommendations || []).slice(0, 3).forEach((rec: string, i: number) => { prompt += `${i + 1}. ${rec}\n`; });

  // The period's industry trends: one slide of themes, one of example posts
  // from other accounts, from the stored themes and what the analysis says
  // about them (the analysis's themes and notes, else the stored themes and
  // what is happening in each). At most REPORT_TREND_THEMES themes, the
  // strongest, a theme that recurs across weeks once, so a month of weekly
  // themes stays one short card. No trends stored: no trend slides.
  let slideNum = 7;
  if (industry) {
    const strongest = strongestThemes(industry);
    const named: Array<{ title: string; platforms: string[]; note: string }> = [];
    for (const t of Array.isArray(industryAnalysis.themes) ? industryAnalysis.themes : []) {
      const title = String(t?.title ?? "").trim();
      if (!title) continue;
      const platforms = (Array.isArray(t?.platforms) ? t.platforms : []).map(trendPlatformName);
      const same = named.find((n) => themeKey(n.title) === themeKey(title));
      if (same) { for (const p of platforms) if (!same.platforms.includes(p)) same.platforms.push(p); continue; }
      named.push({ title, platforms, note: String(t?.note ?? "") });
    }
    const listed = (named.length ? named : strongest.map((t) => ({ title: t.title, platforms: t.platforms.map(trendPlatformName), note: t.happening }))).slice(0, REPORT_TREND_THEMES);
    prompt += `
---

SLIDE ${slideNum}: INDUSTRY TRENDS THIS PERIOD

${industryAnalysis.overview || `The themes that ran through your industry's social posts in ${periodWords(clientData.report_window?.current_month).now}.`}

🔥 THEMES:
`;
    for (const t of listed) prompt += `• ${t.title}${t.platforms.length ? ` (${t.platforms.join(", ")})` : ""}${t.note ? `: ${t.note}` : ""}\n`;
    prompt += `
---

SLIDE ${slideNum + 1}: TRENDING CONTENT IN YOUR INDUSTRY (EXTERNAL ACCOUNTS, NOT ${clientName}'S POSTS)

These are external, third-party posts from OTHER accounts in your industry, shown for trend reference only. They are NOT ${clientName}'s posts and must never appear on the client's own top-posts slide. Study their hooks and copy:

`;
    trendExamples(strongest, industry.posts).forEach(({ post, theme }, i) => {
      const platform = trendPlatformName(post.platform).toUpperCase();
      const metrics = [post.views ? `Views: ${n(post.views)}` : "", post.likes ? `Likes: ${n(post.likes)}` : "", post.comments ? `Comments: ${n(post.comments)}` : "", post.shares ? `Shares: ${n(post.shares)}` : ""].filter(Boolean).join(" | ");
      prompt += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📱 ${platform} EXAMPLE #${i + 1} (EXTERNAL ACCOUNT)${post.author ? `: ${post.author}` : ""}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
THEME: ${theme}
${post.format ? `FORMAT: ${TREND_FORMAT_NAMES[post.format] ?? post.format}\n` : ""}${metrics ? `${metrics}\n` : ""}
CAPTION/COPY:
"${truncate(post.text, 300)}"

🔗 ${post.url}

`;
    });
    const opportunities: string[] = Array.isArray(industryAnalysis.opportunities_for_client) ? industryAnalysis.opportunities_for_client : [];
    const takeaways: string[] = Array.isArray(industryAnalysis.key_takeaways) ? industryAnalysis.key_takeaways : [];
    if (opportunities.length) {
      prompt += `
💡 OPPORTUNITIES FOR ${clientName.toUpperCase()}:
`;
      opportunities.forEach((o, i) => { prompt += `${i + 1}. ${o}\n`; });
    }
    if (takeaways.length) {
      prompt += `
💡 KEY INDUSTRY TAKEAWAYS:
`;
      takeaways.forEach((t, i) => { prompt += `${i + 1}. ${t}\n`; });
    }
    slideNum += 2;
  }

  // Action items: a fall named only when impressions fell, a pillar only when the analysis found one underrepresented.
  const underrepresented = sproutAnalysis.pillar_alignment?.underrepresented?.[0];
  prompt += `
---

SLIDE ${slideNum}: ACTION ITEMS & NEXT STEPS

🚨 IMMEDIATE PRIORITIES (This Week):
• Implement top 3 content recommendations
${changes.impressions?.percent < 0 ? "• Address performance decline with increased posting frequency\n" : ""}${underrepresented ? `• Focus on underrepresented pillar: ${underrepresented}\n` : ""}${industry ? "• Test hooks inspired by this period's industry trends\n" : ""}
📅 WEEKLY POSTS:
• Each week's posts are planned in the Socialytics calendar the Monday before, from the latest results.

📈 METRICS TO PRIORITIZE:
`;
  for (const [metric, data] of Object.entries(changes) as Array<[string, Any]>) {
    if (data && data.percent < -20) prompt += `• ${metric.replace(/_/g, " ")}: Currently ${data.percent}%, prioritize improvement\n`;
  }
  prompt += `
🎯 SUCCESS CRITERIA FOR NEXT REPORT:
${postsBefore > postsNow ? `• Post at least as often as the previous period (${postsBefore} posts)\n` : ""}• Achieve engagement rate improvement on key pillars
${industry ? "• Test at least 3 new content formats from the industry trends\n" : ""}
---

SLIDE ${slideNum + 2}: DATA SOURCES & METHODOLOGY

📊 DATA SOURCES:
${hasSprout ? "• Sprout Social API: " + sproutTopPosts.length + " top posts analyzed, full performance metrics" : "• Sprout Social: not connected for this brand yet; no performance data in this report"}
${industry ? `• Industry trends: ${industry.themes.length} themes and ${industry.posts.length} example posts from the weekly trend research in the report dates\n` : ""}
🔍 METHODOLOGY:
• Performance dates: ${clientData.report_window?.current_month?.start} to ${clientData.report_window?.current_month?.end}. Top-post metrics are lifetime values for posts published in those dates; they are not period totals.

📅 REPORT GENERATED: ${date}

---

END OF PRESENTATION
`;

  return {
    presentation_content: wellFormed(prompt),
    client_name: clientName,
    report_date: now.toISOString().split("T")[0],
    total_recommendations: 0,
    metrics_summary: {
      impressions_change: changeOf(changes.impressions),
      reactions_change: changeOf(changes.reactions),
      link_clicks_change: changeOf(changes.link_clicks),
      video_views_change: changeOf(changes.video_views),
    },
    data_included: {
      sprout_top_posts: sproutTopPosts.length,
      tiktok_posts_with_captions: onPlatform("tiktok"),
      instagram_posts_with_captions: onPlatform("instagram"),
      content_pillars: contentPillars.length,
    },
    trends_count: { tiktok: onPlatform("tiktok"), instagram: onPlatform("instagram") },
  };
}

// ── Check Gamma State ──────────────────────────────────────────────────────

/** Gamma looks before the deck counts as timed out (20 looks, 30 s apart). */
export const GAMMA_CHECKS = 20;
const GAMMA_PENDING = ["pending", "queued", "processing", "running", "in_progress"];

/** One look at the generation: whether to look again, or it timed out. attempt counts from 1. */
export function checkGammaState(result: Any, attempt: number): Any {
  const state = String(result?.status || result?.data?.status || "").toLowerCase();
  const pending = GAMMA_PENDING.includes(state);
  return { ...result, _gamma_attempt: attempt, _gamma_poll_again: pending && attempt < GAMMA_CHECKS, _gamma_timeout: pending && attempt >= GAMMA_CHECKS };
}

// ── Generate Run Summary ───────────────────────────────────────────────────

export interface SummaryInput {
  /** Check Gamma State's last output, or the failed request's output. */
  gamma: Any;
  presentation: Any;
  clientData: Any;
  combined: Any;
  config: Any;
  /** Aggregate Sprout Social Data's output, or null when it did not run (no profiles). */
  sprout: Any | null;
  /** The parsed analysis. */
  ai: Any;
  prepared: Any;
  /** The period's stored industry trends (storedTrends.ts), or null when none were read. */
  industryTrends: IndustryTrends | null;
  /** The report's insights row, once the run has it (left out before the insights step): its recommendations are counted as the page counts them. */
  insights?: ShownInsightsRow | null;
  /** When the run started and now. */
  startedAt: Date;
  now: Date;
}

/**
 * The report_data the writer stores. Where n8n stored its TikTok and
 * Instagram posts (tiktok_trends, instagram_trends) and why each scraper did
 * not run (trend_status, an object), the report keeps the period's stored
 * industry trends (industry_trends, null for none) and whether it read them
 * (trend_status, a string: stored, none, or skipped by an earlier request);
 * the analysis of trends is null when there are none. The counts of TikTok
 * and Instagram trend posts are the industry trends' posts on each.
 */
/** The pillar block with its three lists, each empty when the answer left it out. */
function pillarAlignmentOf(p: Any): { well_represented: string[]; underrepresented: string[]; recommendations: string[] } & Record<string, unknown> {
  const obj = p && typeof p === "object" && !Array.isArray(p) ? p : {};
  const list = (x: unknown) => (Array.isArray(x) ? x : []);
  return { ...obj, well_represented: list(obj.well_represented), underrepresented: list(obj.underrepresented), recommendations: list(obj.recommendations) };
}

/** A finished Gamma generation's deck link, or null while it is not finished or has no https link. */
export function gammaDeckUrl(result: Any): string | null {
  const gammaResult = result || {};
  const candidateUrl = gammaResult.gammaUrl || gammaResult.url || gammaResult.shareUrl || gammaResult.shareLink || gammaResult.share_url || gammaResult.share_link
    || gammaResult.exportUrl || gammaResult.export_url || gammaResult.viewUrl || gammaResult.view_url
    || gammaResult.data?.gammaUrl || gammaResult.data?.url || gammaResult.data?.shareUrl || gammaResult.data?.shareLink
    || gammaResult.result?.url || gammaResult.result?.shareUrl || gammaResult.link || gammaResult.generatedContentUrl
    || gammaResult.data?.link || gammaResult.data?.generatedContentUrl || gammaResult.generation?.url || gammaResult.generation?.shareUrl
    || gammaResult.generation?.link || gammaResult.output?.url || gammaResult.output?.shareUrl || null;
  const gammaState = String(gammaResult.status || gammaResult.data?.status || "").toLowerCase();
  const validUrl = typeof candidateUrl === "string" && /^https:\/\/[^\s]+$/i.test(candidateUrl);
  return gammaState === "completed" && validUrl ? candidateUrl : null;
}

export function generateRunSummary(a: SummaryInput): Any {
  const gammaResult = a.gamma || {};
  const presentationData = a.presentation || {};
  const clientData = a.clientData || {};
  const cbc = a.combined || {};
  const config: Any = {
    current_month_start: cbc.date_ranges?.current_month?.start || "",
    current_month_end: cbc.date_ranges?.current_month?.end || "",
    previous_month_start: cbc.date_ranges?.previous_month?.start || "",
    previous_month_end: cbc.date_ranges?.previous_month?.end || "",
    client_name: cbc.client_name,
    report_id: cbc.report_id,
  };
  const reportId = cbc.report_id || a.config?.report_id || a.config?.body?.report_id || config.report_id || "";
  const sproutData = a.sprout || {};
  const aiAnalysis = a.ai?.output ?? a.ai ?? {};
  const endTime = a.now.toISOString();
  const startTime = a.startedAt.toISOString();
  const durationMins = Math.round((a.now.getTime() - a.startedAt.getTime()) / 60000);

  const presentationUrl = gammaDeckUrl(gammaResult);
  const gammaSuccess = presentationUrl !== null;
  const isSuccess = !!aiAnalysis && typeof aiAnalysis === "object" && !aiAnalysis.error && ["content_calendar", "sprout_performance_analysis", "executive_summary"].some((key) => aiAnalysis[key] != null);

  const warnings: string[] = [];
  if (!gammaSuccess) {
    warnings.push(gammaResult._gamma_timeout ? DECK_TIMED_OUT_WARNING : DECK_INCOMPLETE_WARNING);
  }
  if (a.prepared?.brief_warning) warnings.push(a.prepared.brief_warning);
  if (cbc.brief_warning && !warnings.includes(cbc.brief_warning)) warnings.push(cbc.brief_warning);

  const industry = a.industryTrends?.themes?.length ? a.industryTrends : null;
  const onPlatform = (platform: string) => (industry ? industry.posts.filter((p) => p.platform === platform).length : 0);

  let geoArr = clientData.context?.geo || config.geo || ["US"];
  if (typeof geoArr === "string") geoArr = geoArr.split(",").map((s: string) => s.trim()).filter(Boolean);
  if (!Array.isArray(geoArr)) geoArr = [geoArr];
  let languagesArr = clientData.context?.languages || clientData.context?.language || config.languages || config.language || ["en"];
  if (typeof languagesArr === "string") languagesArr = languagesArr.split(",").map((s: string) => s.trim()).filter(Boolean);
  if (!Array.isArray(languagesArr)) languagesArr = [languagesArr];

  const skipped = clientData.skip_trends === true || cbc.skip_trends === true;
  // QA 22 Nov 2026: an analysis the model wrote without pillar_alignment (the
  // format check leaves it optional, as n8n's parser did) is written with the
  // block empty, so the report page always reads one shape.
  const performance = aiAnalysis?.sprout_performance_analysis;
  const withPillars = performance && typeof performance === "object" && !Array.isArray(performance)
    ? { sprout_performance_analysis: { ...performance, pillar_alignment: pillarAlignmentOf(performance.pillar_alignment) } }
    : {};
  const analysis = aiAnalysis && typeof aiAnalysis === "object" && !Array.isArray(aiAnalysis)
    ? { ...aiAnalysis, ...withPillars, industry_trends_analysis: industry ? aiAnalysis.industry_trends_analysis ?? null : null }
    : aiAnalysis;
  const calendar: Any[] = aiAnalysis.content_calendar || [];
  // What the report recommends, counted as its page counts it (reports/reportTrends.ts): the page reads the analysis
  // through clientSafeAnalysis and the report's insights where it has them. The report writes no calendar since
  // 19 Oct 2026, so calendar posts are no longer the figure.
  const companyNames = reportCompanyNames(presentationData.client_name || clientData.client_name || config.client_name);
  const recommendations = recommendationCount(analysis, a.insights ?? null, reportTrends(clientSafeAnalysis(analysis, companyNames), industry?.themes), companyNames);
  return {
    report_id: reportId,
    status: isSuccess ? "success" : "failed",
    client_name: presentationData.client_name || clientData.client_name || config.client_name || "Unknown",
    report_date: a.now.toISOString().split("T")[0],
    started_at: startTime,
    completed_at: endTime,
    duration_minutes: durationMins,
    report_period: {
      current_month: { start: String(config.current_month_start || "").trim(), end: String(config.current_month_end || "").trim() },
      previous_month: { start: String(config.previous_month_start || "").trim(), end: String(config.previous_month_end || "").trim() },
    },
    sprout_performance: {
      // What the figures count (aggregateSprout): a report since 10 Dec 2026 counts the organic figures of the posts
      // published in the period; the page totals, ads included, are kept apart and never shown as organic.
      metric_scope: sproutData.metric_scope || "reporting_period",
      ...(sproutData.count_rule ? { count_rule: sproutData.count_rule } : {}),
      ...(sproutData.page_totals ? { page_totals: sproutData.page_totals } : {}),
      top_post_metric_scope: "lifetime",
      collected_at: endTime,
      profiles: sproutData.profiles || [],
      overall_totals: sproutData.overall_totals || {},
      top_posts: sproutData.top_posts || [],
      month_comparison: sproutData.month_comparison || {},
      platform_breakdown: sproutData.platform_breakdown || [],
      platform_metrics: sproutData.platform_metrics || {},
      top_posts_by_platform: sproutData.top_posts_by_platform || {},
      // Added 12 Nov 2026; an aggregate made without it (an older run replayed) stores none and the page falls back to the engagement lists.
      ...(sproutData.top_posts_by_platform_impressions ? { top_posts_by_platform_impressions: sproutData.top_posts_by_platform_impressions } : {}),
      // Added 26 Nov 2026: how many of the month's posts Sprout says were boosted. A report from before it stores none.
      ...(typeof sproutData.boosted_posts === "number" ? { boosted_posts: sproutData.boosted_posts } : {}),
    },
    industry_trends: industry,
    ai_analysis: analysis,
    trend_status: skipped ? "skipped" : industry ? "stored" : "none",
    content_calendar: calendar,
    context: {
      timezone: clientData.context?.timezone || config.timezone || "UTC",
      geo: geoArr,
      languages: languagesArr,
      brand_voice: clientData.context?.brand_voice || config.brand_voice || "",
      brand_book_text: clientData.context?.brand_book_text || config.brand_book_text || "",
      primary_platforms: clientData.context?.primary_platforms || config.primary_platforms || [],
      content_pillars: clientData.context?.content_pillars || config.content_pillars || [],
      brief_context: clientData.context?.brief_context || clientData.brief_context || {},
    },
    report_sections: presentationData.sections || presentationData.report_sections || [],
    gamma_url: presentationUrl,
    gamma_status: gammaSuccess ? "success" : gammaResult._gamma_timeout ? "timed_out" : "failed",
    // The fingerprint of what the deck says (reports/deck.ts deckSource): the report_deck job makes the deck again only when it changed.
    ...(gammaSuccess && typeof presentationData.deck_source === "string" ? { deck_source: presentationData.deck_source } : {}),
    warnings,
    data_counts: {
      total_recommendations: recommendations,
      content_calendar_days: calendar.length,
      tiktok_trends: onPlatform("tiktok"),
      instagram_trends: onPlatform("instagram"),
      industry_trend_themes: industry?.themes.length ?? 0,
      industry_trend_posts: industry?.posts.length ?? 0,
      sprout_top_posts: (sproutData.top_posts || []).length,
      sprout_profiles: (sproutData.profiles || []).length,
    },
    metrics_summary: metricsSummaryChanges(sproutData.month_comparison?.changes),
  };
}
