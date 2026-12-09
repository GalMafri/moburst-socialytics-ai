/**
 * What the API says about each thing Socialytics holds. Pure: rows in, JSON
 * out, so every shape is unit-tested. Internal identifiers (Sprout profile
 * and customer ids, RivalIQ landscape and company ids, media provider
 * request ids) never appear in any output.
 */
import { shownWarnings } from "../reports/shownWarnings.ts";
import { reportCompanyNames, shownCompetitive, shownSocial, type ShownInsightsRow } from "../reports/shownFields.ts";
import { FINISHED_TREND_WEEKS } from "../trends/reportWeeks.ts";
import { designWaitingFor, designWaitingLine, type DesignStepRow, type DesignWaitingFor } from "../design/setup.ts";
import type { SatelliteBrandRow, SatelliteLastWeek, SatellitePostRow, SatelliteSiteRow } from "./satellite-store.ts";
import type { SatellitePostStatus } from "../satellite/status.ts";
declare const Deno: { env: { get(k: string): string | undefined } } | undefined;
/**
 * The host the API puts in `links.app`. gOS users reach the tool through its branded
 * URL (<tool_id>.moburst.ai), so links must not escape to the Lovable origin: set
 * PUBLIC_APP_URL in the project to the branded host. The Lovable origin is the default.
 */
export function appUrl(get: (key: string) => string | undefined): string {
  const v = (get("PUBLIC_APP_URL") ?? "").trim().replace(/\/+$/, "");
  return v || "https://moburst-socialytics-ai.lovable.app";
}
export const APP_URL = appUrl((k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined));
const SUPABASE_URL = (typeof Deno !== "undefined" ? Deno.env.get("SUPABASE_URL") : undefined) ?? "https://rwouwxqggjjacbpbhqsn.supabase.co";
export const STORAGE_URL = `${SUPABASE_URL}/storage/v1/object/public`;

// ── Row types (the columns read from the tables) ──
export interface BrandIdentity { primary_color?: string; secondary_color?: string; accent_color?: string; font_family?: string; visual_style?: string; tone_of_voice?: string; logo_description?: string; design_elements?: string; background_style?: string; [k: string]: unknown }
export interface ClientRow {
  id: string; name: string; website_url: string | null; company_slug: string | null; primary_platforms: string[] | null; geo: string | null; language: string | null; timezone: string | null;
  content_pillars: unknown; social_keywords: string[] | null; brand_identity: BrandIdentity | null; brand_notes?: string | null; brief_text: string | null; logo_url: string | null;
  design_style_synthesis: unknown; harvested_design_references: unknown; design_references: unknown; sprout_customer_id?: string | null; hub_company_name?: string | null; media_backend?: string | null;
  archived_at: string | null; created_at: string; updated_at?: string | null; created_by?: string | null; demo_job_id: string | null; pillars_source?: string | null; pillars_derived_at?: string | null;
  /** Buys only thought leadership (20261203130000): no social work runs for it. */
  tl_only?: boolean | null;
  /** The Satellites site this client is (20261210090000): only its calendar and Satellite work run. */
  satellite_site_id?: number | null;
}
export interface SproutProfileRow { id: string; client_id: string; sprout_profile_id: number | string; profile_name: string | null; native_name: string | null; network_type: string | null; native_link: string | null; is_active: boolean | null }
export interface CompetitorSetRow { id: string; client_id: string; status: string; notes: string | null; source: string | null; rivaliq_landscape_id: string | null; confirmed_by?: string | null; confirmed_at: string | null; created_at: string; updated_at?: string | null; demo_job_id: string | null }
export interface CompetitorRow { id: string; set_id: string; client_id: string; name: string; website_url: string | null; rationale: string | null; similarity_score: number | null; source: string | null; is_selected: boolean | null; selected_rank: number | null; rivaliq_company_id?: string | null; profile_detection: unknown; created_at: string }
export interface HandleRow { id: string; competitor_id: string; client_id: string; platform: string; handle: string; profile_url: string | null; is_active: boolean | null; followers: number | null; detection_confidence: number | null; source: string | null; detected_at: string | null }
/** `insights`: the report's shown insights (reports/shownFields.ts), read with a single report. */
export interface ReportRow { id: string; client_id: string; report_type: string | null; status: string; date_range_start: string | null; date_range_end: string | null; gamma_url: string | null; duration_minutes: number | null; report_data: unknown; created_at: string; created_by?: string | null; demo_job_id: string | null; insights?: ShownInsightsRow | null }
export interface CompetitiveReportRow { id: string; client_id: string; set_id: string | null; report_data: unknown; status: string; gamma_url: string | null; duration_minutes: number | null; date_range_start: string | null; date_range_end: string | null; created_by?: string | null; created_at: string; demo_job_id: string | null; insights?: ShownInsightsRow | null }
export interface PostRow {
  id: string; client_id: string; report_id: string | null; recommendation_index: number | null; version: number | null; platform: string; post_copy: string | null; hashtags: unknown; cta: string | null; concept: string | null; visual_direction: string | null;
  format: string | null; source: string | null; created_at: string; created_by?: string | null; media_urls: string[] | null; video_edits?: unknown; variant_group_id: string | null; is_selected: boolean | null; variant_angle: string | null;
  is_approved: boolean | null; approved_at: string | null; approved_by?: string | null; rejected_at: string | null; rejection_reason: string | null; rejection_note?: string | null; archived_at: string | null; calendar_post_key?: string | null; finishing: string | null; demo_job_id: string | null;
}
export interface MediaJobRow { id: string; client_id: string; post_iteration_id: string | null; kind: string; provider: string | null; request_id?: string | null; model_path?: string | null; status: string; input?: unknown; output_url: string | null; seed_image_url: string | null; error: string | null; created_by?: string | null; created_at: string; updated_at: string | null; review: unknown; reviewed_at: string | null; demo_job_id: string | null }
export interface ScheduleRow { id: string; client_id: string; frequency: string; is_active: boolean; next_run_at: string | null; last_run_at: string | null; trends_date_range_days?: number | null; analysis_date_range_days?: number | null; created_by?: string | null; created_at: string; updated_at?: string | null; report_kind: string | null; run_day_of_month: number | null; range_mode: string | null; last_result: string | null; pending_competitive_report_id?: string | null; dispatch_claimed_at?: string | null }
export interface ScheduledPostRow { id: string; client_id: string; report_id: string | null; sprout_post_id?: string | null; profile_id?: string | null; platform: string; scheduled_time: string; status: string; post_content: string | null; media_url: string | null; created_at: string; created_by?: string | null }
export interface AlertRow { id: string; client_id: string; window_start: string; window_end: string; topic: string; topic_key?: string | null; summary: string | null; companies: string[] | null; platforms: string[] | null; post_urls: string[] | null; post_count: number | null; confidence: number | null; status: string; created_at: string }
/** design_brand_settings, as far as readiness reads it: designs start once confirmed_at is set. */
export interface DesignSettingsRow { client_id: string; confirmed_at: string | null }
export interface DesignSystemRow { id: string; client_id: string; version: number; status: string; system: unknown; previews: unknown; built_from?: unknown; approved_by?: string | null; approved_at: string | null; created_by?: string | null; created_at: string; updated_at?: string | null }

export interface TrendWeekRow { id: string; client_id: string; week_start: string; status: string }
export interface TrendThemeRow { id: string; week_id: string; client_id: string; position: number; title: string; happening: string; why_it_matters: string; angle: string; platforms: string[] | null; post_ids: string[] | null; dismissed_at: string | null }
export interface TrendPostRow { id: string; client_id: string; platform: string; url: string; author: string; text: string; posted_at: string | null; format: string | null; kept: boolean; tripwire?: boolean }
/** The stored trend rows a report's period may draw on (store.trendRows): the weeks, themes and posts of its client. */
export interface TrendRows { weeks: TrendWeekRow[]; themes: TrendThemeRow[]; posts: TrendPostRow[] }

export type SetWithCompetitors = CompetitorSetRow & { competitors: Array<CompetitorRow & { handles: HandleRow[] }> };

// ── Output types ──
export interface Links { app: string; api: string }
export interface SetupIssue { kind: string; text: string; fix: "setup" | "competitive" }
export interface Setup { ready: boolean; issues: SetupIssue[] }
export interface HandleOut { platform: string; handle: string; url: string | null; confidence: number | null; source: string | null; followers: number | null; active: boolean }
export interface CompetitorOut { id: string; name: string; website: string | null; rationale: string | null; similarity_score: number | null; selected: boolean; rank: number | null; detection: string | null; handles: HandleOut[] }
export interface CompetitorSetOut { id: string; client_id: string; status: string; source: string | null; confirmed_at: string | null; notes: string | null; tracked: boolean; competitors: CompetitorOut[]; created_at: string; demo_job_id: string | null; links: Links }
export interface ScheduleOut { id: string; client_id: string; kind: string; frequency: string; run_day_of_month: number | null; range_mode: string | null; active: boolean; next_run_at: string | null; last_run_at: string | null; last_result: string | null; created_at: string }
export interface ClientOut {
  id: string; name: string; website: string | null; company_slug: string | null; platforms: string[]; geo: string | null; language: string | null; timezone: string | null;
  pillars: Array<{ name: string; description: string | null }>; keywords: string[]; brand_identity: Record<string, string | null> | null; brief: string | null; logo_url: string | null;
  /** system is the retired design system, kept for readers of the field; ready and waiting_for are what designs wait on today. */
  design: { synthesis_at: string | null; references: number; system: { version: number; status: string; approved_at: string | null } | null; ready: boolean; waiting_for: DesignWaitingFor | null };
  sprout: { profiles: number; networks: string[] }; competitors: { set_status: string | null; selected: string[]; tracked: boolean };
  counts: { reports: number; competitive_reports: number; posts: number; schedules: number };
  last_report: { id: string; status: string; period: { start: string | null; end: string | null }; completed_at: string | null } | null;
  setup: Setup; archived: boolean; tl_only: boolean; demo_job_id: string | null; created_at: string; links: Links;
  sprout_profiles?: Array<{ name: string | null; handle: string | null; network: string | null; url: string | null }>; competitor_sets?: CompetitorSetOut[]; schedules?: ScheduleOut[];
}
export interface ReportOut {
  id: string; client_id: string; type: string | null; status: string; period: { start: string | null; end: string | null }; previous_period: { start: string | null; end: string | null } | null; created_at: string; completed_at: string | null; duration_minutes: number | null;
  deck: { url: string | null; status: string | null }; counts: Record<string, unknown> | null; metrics_summary: Record<string, unknown> | null; warnings: string[]; trend_status: string | null; error: string | null; demo_job_id: string | null; links: Links;
  analysis?: Record<string, unknown> | null; calendar?: Array<{ day?: string; date_label?: string; posts: Array<Record<string, unknown>> }> | null; performance?: Record<string, unknown> | null; trends?: { tiktok: TrendOut; instagram: TrendOut } | null;
  /** The themes stored for the weeks of the report's period (industryTrendsOut); null when there are none. */
  industry_trends?: IndustryTrendsOut | null;
}
export interface TrendOut { posts: number; patterns: unknown }
export interface IndustryPostOut { platform: string; url: string; author: string; text: string; format: string | null; posted_at: string | null }
export interface IndustryThemeOut { title: string; happening: string; why_it_matters: string; angle: string; platforms: string[]; posts: IndustryPostOut[] }
export interface IndustryTrendsOut { themes: IndustryThemeOut[] }
export interface CompetitiveReportOut {
  id: string; client_id: string; set_id: string | null; status: string; period: { start: string | null; end: string | null; days: number | null }; created_at: string; completed_at: string | null; duration_minutes: number | null;
  deck: { url: string | null }; totals: Record<string, unknown> | null; quality_check: unknown; provider_status: string | null; demo_job_id: string | null; links: Links;
  /** What engagement rates are divided by: impressions (views on video), or followers on a report made from the public profile reads (engagements per post per follower). */
  metric_basis: "impressions" | "followers";
  analysis?: Record<string, unknown> | null; aggregates?: { client_name: string | null; metrics_available: boolean | null; /** The zone the posting hours (by_hour, by_weekday, the advised schedule) are in; null for a report that names none (UTC). */ time_zone: string | null; companies: Array<Record<string, unknown>> } | null;
}
export interface PostOut {
  id: string; client_id: string; report_id: string | null; source: string | null; platform: string; format: string | null; copy: string | null; hashtags: string[]; cta: string | null; concept: string | null; visual_direction: string | null;
  media_urls: string[]; variant_group_id: string | null; variant_angle: string | null; selected: boolean; approved: boolean; approved_at: string | null; rejected_at: string | null; rejection_reason: string | null; finishing: string | null; version: number | null;
  archived: boolean; created_at: string; demo_job_id: string | null; links: Links;
}
export interface MediaJobOut { id: string; client_id: string; post_id: string | null; kind: string; provider: string | null; status: string; output_url: string | null; seed_image_url: string | null; error: string | null; review: { dirty: boolean | null; reason: string | null } | null; reviewed_at: string | null; created_at: string; updated_at: string | null; demo_job_id: string | null }
export interface ScheduledPostOut { id: string; client_id: string; report_id: string | null; platform: string; scheduled_time: string; status: string; content: string | null; media_url: string | null; created_at: string }
export interface AlertOut { id: string; client_id: string; topic: string; summary: string | null; companies: string[]; platforms: string[]; post_urls: string[]; post_count: number | null; confidence: number | null; window: { start: string; end: string }; status: string; created_at: string }
export interface DesignSystemOut { id: string; client_id: string; version: number; status: string; approved_at: string | null; templates: Array<{ id: string; name: string; formats: string[] }>; tokens: { font_family: string | null; colors: Record<string, unknown> | null } | null; previews: Array<{ template_id: string | null; format: string | null; url: string | null }>; notes: string | null; created_at: string }

// ── Helpers ──
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" && v ? v.split(/[\s,]+/).filter(Boolean) : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A copy of a JSON value without the named keys, at any depth. */
export function omitDeep<T>(value: T, keys: string[]): T {
  if (Array.isArray(value)) return value.map((v) => omitDeep(v, keys)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!keys.includes(k)) out[k] = omitDeep(v, keys);
    return out as T;
  }
  return value;
}
/** Per-company keys that hold Sprout profile ids or the client's raw source records. */
const COMPANY_INTERNAL_KEYS = ["owned_metrics", "owned_profile_scope", "profiles", "source_profile_id"];
const INTERNAL_KEYS = ["post_id", "post_ids", "profile_id", "profile_ids", "sprout_profile_id", "sprout_customer_id", "company_id", "company_ids", "focus_company_id", "landscape_id", "landscape", "rivaliq_landscape_id", "rivaliq_company_id", "rivaliq_metrics", "rivaliq_calls", "post_windows", "request_id", "model_path"];

const BRAND_FIELDS = ["primary_color", "secondary_color", "accent_color", "font_family", "visual_style", "tone_of_voice", "logo_description", "design_elements", "background_style"];
function brandOut(b: BrandIdentity | null): Record<string, string | null> | null {
  if (!b || typeof b !== "object") return null;
  const out: Record<string, string | null> = {};
  for (const k of BRAND_FIELDS) out[k] = str(b[k]);
  return out;
}

export function pillarsOut(v: unknown): Array<{ name: string; description: string | null }> {
  if (!Array.isArray(v)) return [];
  return v.map((p) => (typeof p === "string" ? { name: p, description: null } : { name: str(obj(p).name) ?? str(obj(p).title) ?? "", description: str(obj(p).description) })).filter((p) => p.name);
}

export const CONFIRMED_SET = ["confirmed", "analyzing", "complete"];
const newestFirst = <T extends { created_at: string }>(rows: T[]) => [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
/** The set the reports run on: the newest confirmed one; a newer draft in progress does not hide it. */
export const activeSet = (sets: SetWithCompetitors[]): SetWithCompetitors | null => newestFirst(sets).find((s) => CONFIRMED_SET.includes(s.status)) ?? newestFirst(sets)[0] ?? null;

/** Whether designs can start for the client and, when they cannot, what its setup waits for (_shared/design/setup.ts). */
export function designReadiness(settings: DesignSettingsRow | null, steps: DesignStepRow[]): { ready: boolean; waiting_for: DesignWaitingFor | null } {
  return settings?.confirmed_at ? { ready: true, waiting_for: null } : { ready: false, waiting_for: designWaitingFor(steps) };
}

export function clientSetup(row: ClientRow, i: { sproutProfiles: SproutProfileRow[]; sets: SetWithCompetitors[]; designSettings: DesignSettingsRow | null; designSteps: DesignStepRow[]; schedules: number }): Setup {
  const issues: SetupIssue[] = [];
  if (!row.brand_identity || !Object.keys(row.brand_identity).length) issues.push({ kind: "brand_identity_missing", text: "No brand identity: research the website or upload a brand book.", fix: "setup" });
  if (!pillarsOut(row.content_pillars).length) issues.push({ kind: "pillars_missing", text: "No content pillars: derive them from the website or write them.", fix: "setup" });
  if (!strs(row.social_keywords).length) issues.push({ kind: "keywords_missing", text: "No social keywords: trend research has nothing to search for.", fix: "setup" });
  if (!i.sproutProfiles.some((p) => p.is_active !== false)) issues.push({ kind: "sprout_missing", text: "No Sprout Social profile: performance analytics and scheduled posting are not available.", fix: "setup" });
  const set = activeSet(i.sets);
  if (!set || !CONFIRMED_SET.includes(set.status)) issues.push({ kind: "competitors_missing", text: "No confirmed competitor set: competitive reports cannot run.", fix: "competitive" });
  // Design systems were retired (Lital, 23 Sep 2026); designs start once the design settings are confirmed.
  const design = designReadiness(i.designSettings, i.designSteps);
  if (!design.ready) issues.push({ kind: "design_style_missing", text: designWaitingLine(design.waiting_for, row.name), fix: "setup" });
  if (i.schedules <= 0) issues.push({ kind: "schedule_missing", text: "No report schedule: reports run only when started by hand.", fix: "setup" });
  return { ready: issues.length === 0, issues };
}

export function clientOut(row: ClientRow, extras: { sproutProfiles: SproutProfileRow[]; sets: SetWithCompetitors[]; designSystems: DesignSystemRow[]; designSettings: DesignSettingsRow | null; designSteps: DesignStepRow[]; counts: { reports: number; competitive_reports: number; posts: number; schedules: number }; lastReport: ReportRow | null; schedules?: ScheduleRow[]; detail?: boolean }): ClientOut {
  const set = activeSet(extras.sets);
  const approved = extras.designSystems.filter((d) => d.status === "approved").sort((a, b) => b.version - a.version)[0] ?? newestFirst(extras.designSystems)[0] ?? null;
  const synthesis = obj(row.design_style_synthesis);
  // Each reference once: the library the lifecycle keeps holds the uploads a person kept.
  const refPaths = [...(Array.isArray(row.harvested_design_references) ? row.harvested_design_references : []), ...(Array.isArray(row.design_references) ? row.design_references : [])]
    .map((r) => (typeof r === "string" ? r : String((r as { path?: unknown } | null)?.path ?? ""))).filter(Boolean);
  const refs = new Set(refPaths).size;
  const active = extras.sproutProfiles.filter((p) => p.is_active !== false);
  // QA 22 Nov 2026 (P48-01): a schedule someone turned off runs no report, so
  // readiness counts active ones only, on every route (client_counts does the same).
  const activeSchedules = (extras.schedules ?? []).filter((s) => s.is_active !== false).length;
  const last = extras.lastReport;
  const lastData = obj(last?.report_data);
  const out: ClientOut = {
    id: row.id, name: row.name, website: row.website_url, company_slug: row.company_slug, platforms: strs(row.primary_platforms), geo: row.geo, language: row.language, timezone: row.timezone,
    pillars: pillarsOut(row.content_pillars), keywords: strs(row.social_keywords), brand_identity: brandOut(row.brand_identity), brief: row.brief_text, logo_url: row.logo_url,
    design: { synthesis_at: str(synthesis.synthesized_at), references: refs, system: approved ? { version: approved.version, status: approved.status, approved_at: approved.approved_at } : null, ...designReadiness(extras.designSettings, extras.designSteps) },
    sprout: { profiles: active.length, networks: [...new Set(active.map((p) => p.network_type).filter((n): n is string => !!n))] },
    competitors: { set_status: set?.status ?? null, selected: set ? set.competitors.filter((c) => c.is_selected).sort((a, b) => (a.selected_rank ?? 99) - (b.selected_rank ?? 99)).map((c) => c.name) : [], tracked: !!set?.rivaliq_landscape_id },
    counts: extras.counts,
    last_report: last ? { id: last.id, status: last.status, period: { start: last.date_range_start ?? str(obj(obj(lastData.report_period).current_month).start), end: last.date_range_end ?? str(obj(obj(lastData.report_period).current_month).end) }, completed_at: str(lastData.completed_at) } : null,
    setup: clientSetup(row, { sproutProfiles: extras.sproutProfiles, sets: extras.sets, designSettings: extras.designSettings, designSteps: extras.designSteps, schedules: Math.max(extras.counts.schedules, activeSchedules) }),
    archived: !!row.archived_at, tl_only: row.tl_only === true, demo_job_id: row.demo_job_id, created_at: row.created_at, links: { app: `${APP_URL}/clients/${row.id}/setup`, api: `/v1/clients/${row.id}` },
  };
  if (extras.detail) {
    out.sprout_profiles = active.map((p) => ({ name: p.profile_name ?? p.native_name, handle: p.native_name, network: p.network_type, url: str(p.native_link) }));
    out.competitor_sets = newestFirst(extras.sets).map(competitorSetOut);
    out.schedules = (extras.schedules ?? []).map(scheduleOut);
  }
  return out;
}

export function competitorSetOut(set: SetWithCompetitors): CompetitorSetOut {
  const competitors = [...set.competitors].sort((a, b) => (a.is_selected === b.is_selected ? (a.selected_rank ?? 99) - (b.selected_rank ?? 99) || (b.similarity_score ?? 0) - (a.similarity_score ?? 0) : a.is_selected ? -1 : 1));
  return {
    id: set.id, client_id: set.client_id, status: set.status, source: set.source, confirmed_at: set.confirmed_at, notes: set.notes, tracked: !!set.rivaliq_landscape_id,
    competitors: competitors.map((c) => ({
      id: c.id, name: c.name, website: c.website_url, rationale: c.rationale, similarity_score: c.similarity_score, selected: !!c.is_selected, rank: c.selected_rank, detection: str(obj(c.profile_detection).status),
      handles: (c.handles ?? []).map((h) => ({ platform: h.platform, handle: h.handle, url: h.profile_url, confidence: h.detection_confidence, source: h.source, followers: h.followers, active: h.is_active !== false })),
    })),
    created_at: set.created_at, demo_job_id: set.demo_job_id, links: { app: `${APP_URL}/clients/${set.client_id}/competitive`, api: `/v1/competitor-sets/${set.id}` },
  };
}

const trendOut = (v: unknown): TrendOut => ({ posts: Array.isArray(obj(v).posts) ? (obj(v).posts as unknown[]).length : 0, patterns: obj(v).patterns ?? null });

/**
 * A report's trends summary, the trend posts it holds on TikTok and on Instagram: the scrapers' posts as n8n or an in-app run before 9 Nov 2026
 * stored them (tiktok_trends, instagram_trends), or, for a report made on the stored trends (industry_trends, Trends Task 16), its example posts on
 * each, with no patterns. Null when the report holds neither.
 */
function trendsSummary(rd: Record<string, unknown>): { tiktok: TrendOut; instagram: TrendOut } | null {
  if (rd.tiktok_trends || rd.instagram_trends) return { tiktok: trendOut(rd.tiktok_trends), instagram: trendOut(rd.instagram_trends) };
  const posts = obj(rd.industry_trends).posts;
  if (!Array.isArray(posts)) return null;
  const on = (platform: string): TrendOut => ({ posts: posts.filter((p) => obj(p).platform === platform).length, patterns: null });
  return { tiktok: on("tiktok"), instagram: on("instagram") };
}

/** A trend week counts once it has finished (trends/reportWeeks.ts). */
export { FINISHED_TREND_WEEKS };

/**
 * The industry trends of a report: the themes the weekly collection stored for its client, whichever engine wrote the report. The rule is the one
 * every reader of a report uses (trends/reportWeeks.ts; the in-app report, its deck and its insights read the same): finished weeks whose Monday falls
 * from the period's first day to its last, both included; dismissed themes left out; newest week first, then by position; each theme's posts are the
 * kept ones it lists, in the order it lists them, never one the tripwire flagged. Only the fields below leave: the weighted engagement, the fit score,
 * the filter's reasons and the tripwire flag stay with the team. Null when no theme falls in the period, or the report has no period.
 */
export function industryTrendsOut(rows: TrendRows | null, report: Pick<ReportRow, "client_id" | "date_range_start" | "date_range_end">): IndustryTrendsOut | null {
  const { client_id: client, date_range_start: from, date_range_end: to } = report;
  if (!rows || !from || !to) return null;
  const weekStart = new Map(rows.weeks.filter((w) => w.client_id === client && FINISHED_TREND_WEEKS.includes(w.status) && w.week_start >= from && w.week_start <= to).map((w) => [w.id, w.week_start]));
  const kept = new Map(rows.posts.filter((p) => p.client_id === client && p.kept && p.tripwire !== true).map((p) => [p.id, p]));
  const startOf = (t: TrendThemeRow) => weekStart.get(t.week_id)!;
  const themes = rows.themes.filter((t) => t.client_id === client && weekStart.has(t.week_id) && !t.dismissed_at)
    .sort((a, b) => (startOf(a) === startOf(b) ? a.position - b.position : startOf(a) < startOf(b) ? 1 : -1));
  if (!themes.length) return null;
  return {
    themes: themes.map((t) => ({
      title: t.title, happening: t.happening, why_it_matters: t.why_it_matters, angle: t.angle, platforms: strs(t.platforms),
      posts: [...new Set(t.post_ids ?? [])].flatMap((id) => { const p = kept.get(id); return p ? [{ platform: p.platform, url: p.url, author: p.author, text: p.text, format: p.format, posted_at: p.posted_at }] : []; }),
    })),
  };
}

/** `trendRows` is what store.trendRows read; a caller that reads none (the demo's output builder, the Claude connector) gets no `industry_trends` field at all. */
export function reportOut(row: ReportRow, opts: { detail?: boolean; trendRows?: TrendRows | null } = {}): ReportOut {
  const rd = obj(row.report_data);
  const period = obj(rd.report_period);
  const cur = obj(period.current_month), prev = obj(period.previous_month);
  const counts = rd.data_counts && typeof rd.data_counts === "object" ? (rd.data_counts as Record<string, unknown>) : null;
  const out: ReportOut = {
    id: row.id, client_id: row.client_id, type: row.report_type, status: row.status,
    period: { start: row.date_range_start ?? str(cur.start), end: row.date_range_end ?? str(cur.end) }, previous_period: str(prev.start) || str(prev.end) ? { start: str(prev.start), end: str(prev.end) } : null,
    created_at: row.created_at, completed_at: str(rd.completed_at), duration_minutes: row.duration_minutes ?? num(rd.duration_minutes),
    deck: { url: row.gamma_url ?? str(rd.gamma_url), status: str(rd.gamma_status) }, counts, metrics_summary: rd.metrics_summary && typeof rd.metrics_summary === "object" ? (rd.metrics_summary as Record<string, unknown>) : null,
    warnings: shownWarnings(rd.warnings), trend_status: str(rd.trend_status), error: str(rd.error), demo_job_id: row.demo_job_id,
    links: { app: `${APP_URL}/clients/${row.client_id}/reports/${row.id}`, api: `/v1/reports/${row.id}` },
  };
  if (opts.detail) {
    // Read as every reader reads it: the report's insights where it has them, its own fields otherwise (shownFields.ts).
    const analysis = shownSocial(rd.ai_analysis, row.insights, { companyNames: reportCompanyNames(rd) }).analysis;
    out.analysis = analysis && typeof analysis === "object" ? omitDeep(analysis as Record<string, unknown>, INTERNAL_KEYS) : null;
    out.calendar = Array.isArray(rd.content_calendar) ? (rd.content_calendar as ReportOut["calendar"]) : null;
    out.performance = rd.sprout_performance && typeof rd.sprout_performance === "object" ? omitDeep(rd.sprout_performance as Record<string, unknown>, INTERNAL_KEYS) : null;
    out.trends = trendsSummary(rd);
    if (opts.trendRows !== undefined) out.industry_trends = industryTrendsOut(opts.trendRows, row);
  }
  return out;
}

export function competitiveReportOut(row: CompetitiveReportRow, opts: { detail?: boolean } = {}): CompetitiveReportOut {
  // The same view every screen reads (shownFields.ts): one engagement rate
  // (engagements divided by impressions) for every company, never the rate
  // stored by the workflow that wrote the report, through the evidence
  // limits, with the report's insights where it has them.
  const raw = obj(row.report_data);
  const rd = raw.aggregates ? obj(shownCompetitive(raw, row.insights).report) : raw;
  const period = obj(rd.period);
  const out: CompetitiveReportOut = {
    id: row.id, client_id: row.client_id, set_id: row.set_id, status: row.status,
    period: { start: row.date_range_start ?? str(period.start), end: row.date_range_end ?? str(period.end), days: num(period.days) }, created_at: row.created_at, completed_at: str(rd.generated_at), duration_minutes: row.duration_minutes,
    deck: { url: row.gamma_url ?? str(rd.gamma_url) }, totals: rd.totals && typeof rd.totals === "object" ? omitDeep(rd.totals as Record<string, unknown>, INTERNAL_KEYS) : null, quality_check: rd.quality_check ?? null, provider_status: str(rd.provider_status), demo_job_id: row.demo_job_id,
    links: { app: `${APP_URL}/clients/${row.client_id}/competitive/reports/${row.id}`, api: `/v1/competitive-reports/${row.id}` },
    metric_basis: obj(rd.aggregates).metric_basis === "followers" ? "followers" : "impressions",
  };
  if (opts.detail) {
    out.analysis = rd.ai_analysis && typeof rd.ai_analysis === "object" ? omitDeep(rd.ai_analysis as Record<string, unknown>, INTERNAL_KEYS) : null;
    const agg = obj(rd.aggregates);
    out.aggregates = rd.aggregates ? { client_name: str(agg.client_name), metrics_available: typeof agg.metrics_available === "boolean" ? agg.metrics_available : null, time_zone: str(agg.time_zone), companies: Array.isArray(agg.companies) ? agg.companies.map((c) => omitDeep(obj(c), [...INTERNAL_KEYS, ...COMPANY_INTERNAL_KEYS])) : [] } : null;
  }
  return out;
}

export function postOut(row: PostRow): PostOut {
  return {
    id: row.id, client_id: row.client_id, report_id: row.report_id, source: row.source, platform: row.platform, format: row.format, copy: row.post_copy, hashtags: strs(row.hashtags), cta: row.cta, concept: row.concept, visual_direction: row.visual_direction,
    media_urls: strs(row.media_urls), variant_group_id: row.variant_group_id, variant_angle: row.variant_angle, selected: !!row.is_selected, approved: !!row.is_approved, approved_at: row.approved_at, rejected_at: row.rejected_at, rejection_reason: row.rejection_reason,
    finishing: row.finishing, version: row.version, archived: !!row.archived_at, created_at: row.created_at, demo_job_id: row.demo_job_id,
    links: { app: row.report_id ? `${APP_URL}/clients/${row.client_id}/reports/${row.report_id}` : `${APP_URL}/clients/${row.client_id}/reports`, api: `/v1/posts/${row.id}` },
  };
}

export function mediaJobOut(row: MediaJobRow): MediaJobOut {
  const review = row.review && typeof row.review === "object" ? obj(row.review) : null;
  return {
    id: row.id, client_id: row.client_id, post_id: row.post_iteration_id, kind: row.kind, provider: row.provider, status: row.status, output_url: row.output_url, seed_image_url: row.seed_image_url, error: row.error,
    review: review ? { dirty: typeof review.dirty === "boolean" ? review.dirty : null, reason: str(review.reason) } : null, reviewed_at: row.reviewed_at, created_at: row.created_at, updated_at: row.updated_at, demo_job_id: row.demo_job_id,
  };
}

export function scheduleOut(row: ScheduleRow): ScheduleOut {
  return { id: row.id, client_id: row.client_id, kind: row.report_kind ?? "social", frequency: row.frequency, run_day_of_month: row.run_day_of_month, range_mode: row.range_mode, active: row.is_active, next_run_at: row.next_run_at, last_run_at: row.last_run_at, last_result: row.last_result, created_at: row.created_at };
}

export function scheduledPostOut(row: ScheduledPostRow): ScheduledPostOut {
  return { id: row.id, client_id: row.client_id, report_id: row.report_id, platform: row.platform, scheduled_time: row.scheduled_time, status: row.status, content: row.post_content, media_url: row.media_url, created_at: row.created_at };
}

export function alertOut(row: AlertRow): AlertOut {
  return { id: row.id, client_id: row.client_id, topic: row.topic, summary: row.summary, companies: strs(row.companies), platforms: strs(row.platforms), post_urls: strs(row.post_urls), post_count: row.post_count, confidence: row.confidence, window: { start: row.window_start, end: row.window_end }, status: row.status, created_at: row.created_at };
}

export function designSystemOut(row: DesignSystemRow): DesignSystemOut {
  const sys = obj(row.system);
  const tokens = obj(sys.tokens);
  const previews = Array.isArray(row.previews) ? row.previews.map((p) => obj(p)) : [];
  return {
    id: row.id, client_id: row.client_id, version: row.version, status: row.status, approved_at: row.approved_at,
    templates: Array.isArray(sys.templates) ? sys.templates.map((t) => ({ id: str(obj(t).id) ?? "", name: str(obj(t).name) ?? "", formats: strs(obj(t).formats) })) : [],
    tokens: sys.tokens ? { font_family: str(obj(tokens.font).family), colors: tokens.colors && typeof tokens.colors === "object" ? (tokens.colors as Record<string, unknown>) : null } : null,
    previews: previews.map((p) => ({ template_id: str(p.template_id), format: str(p.format), url: str(p.url) ?? (str(p.path) ? `${STORAGE_URL}/design-previews/${p.path}` : null) })),
    notes: str(sys.notes), created_at: row.created_at,
  };
}

/** The sprout-analytics body without Sprout profile ids. */
export function analyticsOut(body: Record<string, unknown>): Record<string, unknown> {
  const { profiles, by_profile, top_posts, ...rest } = body;
  return {
    ...omitDeep(rest, INTERNAL_KEYS),
    profiles: Array.isArray(profiles) ? profiles.map((p) => ({ name: str(obj(p).name), network: str(obj(p).network) })) : [],
    by_profile: Array.isArray(by_profile) ? by_profile.map((p) => omitDeep(obj(p), INTERNAL_KEYS)) : [],
    top_posts: Array.isArray(top_posts) ? top_posts.map((p) => omitDeep(obj(p), INTERNAL_KEYS)) : [],
  };
}

// ── Satellite sites (/v1/satellite/*) ──
export type SatelliteSiteStatus = "setting_up" | "ready" | "needs_attention" | "paused";
export interface SatelliteSiteOut {
  site_id: number; client_id: string; domain: string; name: string; language: string | null; status: SatelliteSiteStatus; setup_error: string | null;
  platforms: string[]; posts_per_week: number; review_required: boolean; timezone: string | null; callback_url: string | null; linked_at: string;
  last_week: SatelliteLastWeek | null;
}
export interface SatelliteBrandOut {
  logo_url: string | null; colors: { primary: string | null; secondary: string | null; accent: string | null }; font: string | null; tone_of_voice: string | null;
  pillars: Array<{ name: string; description: string | null }>; reference_images: string[];
}

/** paused when the site is paused; else its setup: setting_up while queued or running, needs_attention when it failed, ready when done. */
export function satelliteSiteStatus(row: Pick<SatelliteSiteRow, "paused" | "setup_status">): SatelliteSiteStatus {
  if (row.paused) return "paused";
  if (row.setup_status === "failed") return "needs_attention";
  if (row.setup_status === "ready") return "ready";
  return "setting_up";
}

export function satelliteSiteOut(row: SatelliteSiteRow, lastWeek: SatelliteLastWeek | null): SatelliteSiteOut {
  return {
    site_id: row.site_id, client_id: row.client_id, domain: row.domain, name: row.client.name, language: row.client.language, status: satelliteSiteStatus(row),
    setup_error: row.setup_status === "failed" ? row.setup_error : null, platforms: row.platforms, posts_per_week: row.posts_per_week, review_required: row.review_required,
    timezone: row.client.timezone, callback_url: row.callback_url, linked_at: row.linked_at, last_week: lastWeek ? { week_start: lastWeek.week_start, status: lastWeek.status, reason: lastWeek.reason ?? null } : null,
  };
}

export function satelliteBrandOut(b: SatelliteBrandRow): SatelliteBrandOut {
  const id = obj(b.brand_identity);
  return {
    logo_url: str(b.logo_url), colors: { primary: str(id.primary_color), secondary: str(id.secondary_color), accent: str(id.accent_color) }, font: str(id.font_family),
    tone_of_voice: str(id.tone_of_voice), pillars: pillarsOut(b.content_pillars), reference_images: b.reference_images,
  };
}

// ── Satellite posts (/v1/satellite/posts) ──
export interface SatelliteArticleOut { article_id: number; title: string | null; url: string | null }
export interface SatellitePostOut {
  id: string; site_id: number; client_id: string; week_start: string; post_date: string; posting_time: string | null; timezone: string | null;
  platform: string; format: string | null; copy: string; hashtags: string[]; cta: string | null; link: string | null; media_urls: string[]; status: SatellitePostStatus;
  article: SatelliteArticleOut | null;
  review: { decision: "approved" | "rejected"; note: string | null; decided_at: string } | null;
  result: { status: "posted" | "failed" | "skipped"; post_url: string | null; posted_at: string | null; error: string | null } | null;
  updated_at: string;
}

/** The Monday of a post's day: the week it is planned in. */
function mondayOf(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** The article the planner stored on the post (raw.article); null when it names none. */
function articleOut(v: unknown): SatelliteArticleOut | null {
  const a = obj(v);
  const id = typeof a.article_id === "number" ? a.article_id : typeof a.article_id === "string" && /^\d+$/.test(a.article_id) ? Number(a.article_id) : null;
  return id === null ? null : { article_id: id, title: str(a.title), url: str(a.url) };
}

/** A post as the API gives it: its link is its article's, its media the design in use; review and result as recorded. */
export function satellitePostOut(p: SatellitePostRow): SatellitePostOut {
  const article = articleOut(p.article);
  return {
    id: p.id, site_id: p.site_id, client_id: p.client_id, week_start: mondayOf(p.post_date), post_date: p.post_date, posting_time: p.posting_time, timezone: p.timezone,
    platform: p.platform, format: p.format, copy: p.copy, hashtags: strs(p.hashtags), cta: p.cta, link: article?.url ?? null, media_urls: p.selected?.media_urls ?? [], status: p.status,
    article,
    review: p.review ? { decision: p.review.decision, note: p.review.note, decided_at: p.review.decided_at } : null,
    result: p.result ? { status: p.result.status, post_url: p.result.post_url, posted_at: p.result.posted_at, error: p.result.error } : null,
    updated_at: p.updated_at,
  };
}
