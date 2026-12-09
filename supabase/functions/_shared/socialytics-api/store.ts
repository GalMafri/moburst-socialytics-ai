/**
 * The reads the API makes, behind one interface so the routes are tested
 * with an in-memory store and run against supabase-js in production. Every
 * query is scoped: a list adds the key's client ids, a single read checks
 * the row's client against the scope and reports "not found" otherwise.
 * Lists read light columns (JSON sub-fields of report_data by alias); a
 * single report reads the whole row.
 */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { decodeCursor, type Cursor } from "../api/cursor.ts";
import type { ClientScope } from "../api/router.ts";
import { SATELLITE_SCOPE_SLUG } from "../satellite/constants.ts";
import { DESIGN_SETUP_STEPS, type DesignStepRow } from "../design/setup.ts";
import { readShownInsights } from "../reports/shownFields.ts";
import { readReportTrendRows } from "../trends/reportWeeks.ts";
import { type AlertRow, type ClientRow, type CompetitiveReportRow, type CompetitorRow, type CompetitorSetRow, type DesignSettingsRow, type DesignSystemRow, type HandleRow, type MediaJobRow, type PostRow, type ReportRow, type ScheduledPostRow, type ScheduleRow, type SetWithCompetitors, type SproutProfileRow, type TrendPostRow, type TrendRows, type TrendThemeRow, type TrendWeekRow } from "./serializers.ts";

export interface Page { limit: number; cursor: Cursor | null }
export interface ClientFilters {
  q?: string; company_slug?: string; include_archived?: boolean;
  /** Also list Satellite clients (clients.satellite_site_id). Off, they are left out; routes-read turns it on for a key whose reach is not every company. */
  satellite?: boolean;
}
export interface ReportFilters { client_id?: string; status?: string; from?: string; to?: string }
export interface PostFilters { client_id?: string; report_id?: string; source?: string; approved?: boolean; include_archived?: boolean }
export interface ClientExtras {
  sproutProfiles: SproutProfileRow[]; sets: SetWithCompetitors[]; designSystems: DesignSystemRow[];
  /** design_brand_settings (designs start once confirmed) and the lifecycle's design steps (what they wait for). */
  designSettings: DesignSettingsRow | null; designSteps: DesignStepRow[];
  counts: { reports: number; competitive_reports: number; posts: number; schedules: number }; lastReport: ReportRow | null }

export interface Store {
  listClients(scope: ClientScope, f: ClientFilters, page: Page): Promise<ClientRow[]>;
  getClient(id: string, scope: ClientScope): Promise<ClientRow | null>;
  clientExtras(clientIds: string[]): Promise<Record<string, ClientExtras>>;
  schedulesOf(clientId: string): Promise<ScheduleRow[]>;
  listReports(scope: ClientScope, f: ReportFilters, page: Page): Promise<ReportRow[]>;
  getReport(id: string, scope: ClientScope): Promise<ReportRow | null>;
  /** The stored trend rows a report's period may draw on: the client's finished weeks that start from `start` to `end`, their live themes, and the kept posts those themes list. */
  trendRows(clientId: string, start: string, end: string): Promise<TrendRows>;
  listCompetitiveReports(scope: ClientScope, f: { client_id?: string; status?: string }, page: Page): Promise<CompetitiveReportRow[]>;
  getCompetitiveReport(id: string, scope: ClientScope): Promise<CompetitiveReportRow | null>;
  listSets(scope: ClientScope, f: { client_id?: string; status?: string }, page: Page): Promise<SetWithCompetitors[]>;
  getSet(id: string, scope: ClientScope): Promise<SetWithCompetitors | null>;
  listPosts(scope: ClientScope, f: PostFilters, page: Page): Promise<PostRow[]>;
  getPost(id: string, scope: ClientScope): Promise<PostRow | null>;
  listMediaJobs(scope: ClientScope, f: { client_id?: string; status?: string }, page: Page): Promise<MediaJobRow[]>;
  listSchedules(scope: ClientScope, f: { client_id?: string }, page: Page): Promise<ScheduleRow[]>;
  listScheduledPosts(scope: ClientScope, f: { client_id?: string; status?: string }, page: Page): Promise<ScheduledPostRow[]>;
  listAlerts(scope: ClientScope, f: { client_id?: string; status?: string }, page: Page): Promise<AlertRow[]>;
  listDesignSystems(scope: ClientScope, f: { client_id?: string }, page: Page): Promise<DesignSystemRow[]>;
}

export const CLIENT_COLUMNS = "id, name, website_url, company_slug, primary_platforms, geo, language, timezone, content_pillars, social_keywords, brand_identity, brand_notes, brief_text, logo_url, design_style_synthesis, harvested_design_references, design_references, sprout_customer_id, hub_company_name, media_backend, archived_at, tl_only, satellite_site_id, created_at, updated_at, created_by, demo_job_id, pillars_source, pillars_derived_at";
export const SPROUT_PROFILE_COLUMNS = "id, client_id, sprout_profile_id, profile_name, native_name, network_type, native_link, is_active";
export const SET_COLUMNS = "id, client_id, status, notes, source, rivaliq_landscape_id, confirmed_by, confirmed_at, created_at, updated_at, demo_job_id";
export const COMPETITOR_COLUMNS = "id, set_id, client_id, name, website_url, rationale, similarity_score, source, is_selected, selected_rank, rivaliq_company_id, profile_detection, created_at";
export const HANDLE_COLUMNS = "id, competitor_id, client_id, platform, handle, profile_url, is_active, followers, detection_confidence, source, detected_at";
export const TREND_WEEK_COLUMNS = "id, client_id, week_start, status";
export const TREND_THEME_COLUMNS = "id, week_id, client_id, position, title, happening, why_it_matters, angle, platforms, post_ids, dismissed_at";
/** Only what the API serves: the weighted engagement, fit, the filter's reasons and the tripwire flag are not read. */
export const TREND_POST_COLUMNS = "id, client_id, platform, url, author, text, posted_at, format, kept";
export const REPORT_COLUMNS = "id, client_id, report_type, status, date_range_start, date_range_end, gamma_url, duration_minutes, report_data, created_at, created_by, demo_job_id";
/** The same row without the heavy blocks: the summary's sub-fields come out of report_data by alias. */
export const REPORT_LIST_COLUMNS = "id, client_id, report_type, status, date_range_start, date_range_end, gamma_url, duration_minutes, created_at, created_by, demo_job_id, rd_period:report_data->report_period, rd_counts:report_data->data_counts, rd_metrics:report_data->metrics_summary, rd_warnings:report_data->warnings, rd_trend:report_data->>trend_status, rd_gamma_status:report_data->>gamma_status, rd_gamma_url:report_data->>gamma_url, rd_completed:report_data->>completed_at, rd_error:report_data->>error, rd_duration:report_data->duration_minutes";
export const COMPETITIVE_COLUMNS = "id, client_id, set_id, report_data, status, gamma_url, duration_minutes, date_range_start, date_range_end, created_by, created_at, demo_job_id";
export const COMPETITIVE_LIST_COLUMNS = "id, client_id, set_id, status, gamma_url, duration_minutes, date_range_start, date_range_end, created_by, created_at, demo_job_id, rd_period:report_data->period, rd_totals:report_data->totals, rd_quality:report_data->quality_check, rd_provider:report_data->>provider_status, rd_generated:report_data->>generated_at, rd_gamma_url:report_data->>gamma_url";
export const POST_COLUMNS = "id, client_id, report_id, recommendation_index, version, platform, post_copy, hashtags, cta, concept, visual_direction, format, source, created_at, created_by, media_urls, variant_group_id, is_selected, variant_angle, is_approved, approved_at, approved_by, rejected_at, rejection_reason, rejection_note, archived_at, calendar_post_key, finishing, demo_job_id";
export const MEDIA_JOB_COLUMNS = "id, client_id, post_iteration_id, kind, provider, status, output_url, seed_image_url, error, created_by, created_at, updated_at, review, reviewed_at, demo_job_id";
export const SCHEDULE_COLUMNS = "id, client_id, frequency, is_active, next_run_at, last_run_at, trends_date_range_days, analysis_date_range_days, created_by, created_at, updated_at, report_kind, run_day_of_month, range_mode, last_result, pending_competitive_report_id, dispatch_claimed_at";
export const SCHEDULED_POST_COLUMNS = "id, client_id, report_id, platform, scheduled_time, status, post_content, media_url, created_at, created_by";
export const ALERT_COLUMNS = "id, client_id, window_start, window_end, topic, topic_key, summary, companies, platforms, post_urls, post_count, confidence, status, created_at";
export const DESIGN_SYSTEM_COLUMNS = "id, client_id, version, status, system, previews, built_from, approved_by, approved_at, created_by, created_at, updated_at";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A filter value that is not an id matches nothing (Postgres would answer with an error otherwise). */
export const isId = (v: string | undefined): v is string => !!v && UUID.test(v);

export function pageFrom(limit: number, cursor: string | null): Page {
  return { limit, cursor: decodeCursor(cursor) };
}

interface KeysetQuery extends PromiseLike<{ data: unknown; error: { message: string } | null }> {
  in(column: string, values: string[]): KeysetQuery;
  or(filters: string): KeysetQuery;
  order(column: string, opts: { ascending: boolean }): KeysetQuery;
  limit(n: number): KeysetQuery;
}
// Not generic over the query's own type: inferring supabase-js's builder type here ran the checker past its depth limit.
// deno-lint-ignore no-explicit-any
function keyset(q: any, page: Page, clientColumn = "client_id", scope?: ClientScope): KeysetQuery {
  let x: KeysetQuery = q;
  if (scope && !scope.all) x = x.in(clientColumn, [...scope.ids]);
  if (page.cursor) x = x.or(`created_at.lt.${page.cursor.c},and(created_at.eq.${page.cursor.c},id.lt.${page.cursor.i})`);
  return x.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(page.limit + 1);
}
async function rows<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}
async function one<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T | null> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return (data as T | null) ?? null;
}

/** One row of the client_counts function: a client's counts and the id of its newest report. */
interface ClientCountRow { client_id: string; reports: number | string; competitive_reports: number | string; posts: number | string; schedules: number | string; last_report_id: string | null }
type LightReport = Omit<ReportRow, "report_data"> & { rd_period?: unknown; rd_counts?: unknown; rd_metrics?: unknown; rd_warnings?: unknown; rd_trend?: string | null; rd_gamma_status?: string | null; rd_gamma_url?: string | null; rd_completed?: string | null; rd_error?: string | null; rd_duration?: unknown };
/** The light list row back into the row shape the serializer reads. */
export function reportFromLight(r: LightReport): ReportRow {
  const { rd_period, rd_counts, rd_metrics, rd_warnings, rd_trend, rd_gamma_status, rd_gamma_url, rd_completed, rd_error, rd_duration, ...rest } = r;
  return { ...rest, report_data: { report_period: rd_period ?? undefined, data_counts: rd_counts ?? undefined, metrics_summary: rd_metrics ?? undefined, warnings: rd_warnings ?? undefined, trend_status: rd_trend ?? undefined, gamma_status: rd_gamma_status ?? undefined, gamma_url: rd_gamma_url ?? undefined, completed_at: rd_completed ?? undefined, error: rd_error ?? undefined, duration_minutes: rd_duration ?? undefined } };
}
type LightCompetitive = Omit<CompetitiveReportRow, "report_data"> & { rd_period?: unknown; rd_totals?: unknown; rd_quality?: unknown; rd_provider?: string | null; rd_generated?: string | null; rd_gamma_url?: string | null };
export function competitiveFromLight(r: LightCompetitive): CompetitiveReportRow {
  const { rd_period, rd_totals, rd_quality, rd_provider, rd_generated, rd_gamma_url, ...rest } = r;
  return { ...rest, report_data: { period: rd_period ?? undefined, totals: rd_totals ?? undefined, quality_check: rd_quality ?? undefined, provider_status: rd_provider ?? undefined, generated_at: rd_generated ?? undefined, gamma_url: rd_gamma_url ?? undefined } };
}

/** Sets with their competitors and handles, from the three tables. */
export async function setsWithCompetitors(db: SupabaseClient, sets: CompetitorSetRow[]): Promise<SetWithCompetitors[]> {
  if (!sets.length) return [];
  const setIds = sets.map((s) => s.id);
  const competitors = await rows<CompetitorRow>(db.from("competitors").select(COMPETITOR_COLUMNS).in("set_id", setIds).order("created_at", { ascending: true }));
  const handles = competitors.length ? await rows<HandleRow>(db.from("competitor_handles").select(HANDLE_COLUMNS).in("competitor_id", competitors.map((c) => c.id))) : [];
  return sets.map((s) => ({ ...s, competitors: competitors.filter((c) => c.set_id === s.id).map((c) => ({ ...c, handles: handles.filter((h) => h.competitor_id === c.id) })) }));
}

export function makeStore(db: SupabaseClient): Store {
  const scoped = <T extends { client_id: string }>(row: T | null, scope: ClientScope): T | null => (row && scope.allows(row.client_id) ? row : null);
  return {
    async listClients(scope, f, page) {
      let q = db.from("clients").select(CLIENT_COLUMNS);
      if (!f.include_archived) q = q.is("archived_at", null);
      if (f.q) q = q.ilike("name", `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      // The company "satellites" is the Satellite clients, as a key's reach counts it (satellite/scope.ts).
      if (f.company_slug === SATELLITE_SCOPE_SLUG) q = q.not("satellite_site_id", "is", null);
      else if (f.company_slug) q = q.eq("company_slug", f.company_slug).is("satellite_site_id", null);
      if (!f.satellite) q = q.is("satellite_site_id", null);
      return rows<ClientRow>(keyset(q, page, "id", scope));
    },
    async getClient(id, scope) {
      if (!isId(id) || !scope.allows(id)) return null;
      return one<ClientRow>(db.from("clients").select(CLIENT_COLUMNS).eq("id", id).maybeSingle());
    },
    async clientExtras(ids) {
      const out: Record<string, ClientExtras> = {};
      if (!ids.length) return out;
      for (const id of ids) out[id] = { sproutProfiles: [], sets: [], designSystems: [], designSettings: null, designSteps: [], counts: { reports: 0, competitive_reports: 0, posts: 0, schedules: 0 }, lastReport: null };
      // The per-client counts come from one SQL function that groups by client (client_counts), so no read here is
      // cut at the 1,000 rows one request answers. It also names each client's newest report, read once below.
      const [profiles, sets, designs, settings, steps, counted] = await Promise.all([
        rows<SproutProfileRow>(db.from("sprout_profiles").select(SPROUT_PROFILE_COLUMNS).in("client_id", ids)),
        rows<CompetitorSetRow>(db.from("competitor_sets").select(SET_COLUMNS).in("client_id", ids).order("created_at", { ascending: false })),
        rows<DesignSystemRow>(db.from("client_design_systems").select(DESIGN_SYSTEM_COLUMNS).in("client_id", ids).neq("status", "retired").order("version", { ascending: false })),
        rows<DesignSettingsRow>(db.from("design_brand_settings").select("client_id, confirmed_at").in("client_id", ids)),
        rows<DesignStepRow & { client_id: string }>(db.from("client_lifecycle_steps").select("client_id, step, status, result").in("client_id", ids).in("step", [...DESIGN_SETUP_STEPS])),
        rows<ClientCountRow>(db.rpc("client_counts", { client_ids: ids })),
      ]);
      const lastIds = counted.map((c) => c.last_report_id).filter((v): v is string => !!v);
      const lastReports = lastIds.length ? await rows<LightReport>(db.from("reports").select(REPORT_LIST_COLUMNS).in("id", lastIds)) : [];
      const full = await setsWithCompetitors(db, sets);
      for (const p of profiles) out[p.client_id]?.sproutProfiles.push(p);
      for (const s of full) out[s.client_id]?.sets.push(s);
      for (const d of designs) out[d.client_id]?.designSystems.push(d);
      for (const d of settings) if (out[d.client_id]) out[d.client_id].designSettings = d;
      for (const d of steps) out[d.client_id]?.designSteps.push(d);
      for (const c of counted) {
        const e = out[c.client_id];
        if (!e) continue;
        e.counts = { reports: Number(c.reports) || 0, competitive_reports: Number(c.competitive_reports) || 0, posts: Number(c.posts) || 0, schedules: Number(c.schedules) || 0 };
        const last = lastReports.find((r) => r.id === c.last_report_id);
        e.lastReport = last ? reportFromLight(last) : null;
      }
      return out;
    },
    async schedulesOf(clientId) {
      return rows<ScheduleRow>(db.from("report_schedules").select(SCHEDULE_COLUMNS).eq("client_id", clientId).order("created_at", { ascending: false }));
    },
    async listReports(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("reports").select(REPORT_LIST_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      if (f.status) q = q.eq("status", f.status);
      if (f.from) q = q.gte("created_at", f.from);
      if (f.to) q = q.lte("created_at", f.to);
      return (await rows<LightReport>(keyset(q, page, "client_id", scope))).map(reportFromLight);
    },
    async getReport(id, scope) {
      if (!isId(id)) return null;
      const r = scoped(await one<ReportRow>(db.from("reports").select(REPORT_COLUMNS).eq("id", id).maybeSingle()), scope);
      // With its shown insights, read as the person (RLS and the column grant apply).
      return r ? { ...r, insights: await readShownInsights(db, "reports", r.id) } : null;
    },
    // A report's trend weeks by the one rule every reader of a report uses (trends/reportWeeks.ts): the finished weeks that start in its period,
    // their live themes, and the kept posts they list, never one the tripwire flagged. Read with the service role, as a key has no signed-in user.
    // industryTrendsOut (serializers.ts) then applies the rule again to what came back, so a row that slips through is still judged by it.
    async trendRows(clientId, start, end) {
      return await readReportTrendRows<TrendWeekRow, TrendThemeRow, TrendPostRow>(db, clientId, start, end, { weeks: TREND_WEEK_COLUMNS, themes: TREND_THEME_COLUMNS, posts: TREND_POST_COLUMNS });
    },
    async listCompetitiveReports(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("competitive_reports").select(COMPETITIVE_LIST_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      if (f.status) q = q.eq("status", f.status);
      return (await rows<LightCompetitive>(keyset(q, page, "client_id", scope))).map(competitiveFromLight);
    },
    async getCompetitiveReport(id, scope) {
      if (!isId(id)) return null;
      const r = scoped(await one<CompetitiveReportRow>(db.from("competitive_reports").select(COMPETITIVE_COLUMNS).eq("id", id).maybeSingle()), scope);
      return r ? { ...r, insights: await readShownInsights(db, "competitive_reports", r.id) } : null;
    },
    async listSets(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("competitor_sets").select(SET_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      if (f.status) q = q.eq("status", f.status);
      return setsWithCompetitors(db, await rows<CompetitorSetRow>(keyset(q, page, "client_id", scope)));
    },
    async getSet(id, scope) {
      if (!isId(id)) return null;
      const set = scoped(await one<CompetitorSetRow>(db.from("competitor_sets").select(SET_COLUMNS).eq("id", id).maybeSingle()), scope);
      return set ? (await setsWithCompetitors(db, [set]))[0] : null;
    },
    async listPosts(scope, f, page) {
      if ((f.client_id !== undefined && !isId(f.client_id)) || (f.report_id !== undefined && !isId(f.report_id))) return [];
      let q = db.from("post_iterations").select(POST_COLUMNS);
      if (!f.include_archived) q = q.is("archived_at", null);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      if (f.report_id) q = q.eq("report_id", f.report_id);
      if (f.source) q = q.eq("source", f.source);
      if (f.approved != null) q = q.eq("is_approved", f.approved);
      return rows<PostRow>(keyset(q, page, "client_id", scope));
    },
    async getPost(id, scope) {
      if (!isId(id)) return null;
      return scoped(await one<PostRow>(db.from("post_iterations").select(POST_COLUMNS).eq("id", id).maybeSingle()), scope);
    },
    async listMediaJobs(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("media_jobs").select(MEDIA_JOB_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      if (f.status) q = q.eq("status", f.status);
      return rows<MediaJobRow>(keyset(q, page, "client_id", scope));
    },
    async listSchedules(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("report_schedules").select(SCHEDULE_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      return rows<ScheduleRow>(keyset(q, page, "client_id", scope));
    },
    async listScheduledPosts(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("scheduled_posts").select(SCHEDULED_POST_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      // Posts scheduled to Sprout: a send still being made, or one that made no post or was closed and sent again, has no post in Sprout, so neither is listed unless asked for by status.
      q = f.status ? q.eq("status", f.status) : q.not("status", "in", "(sending,failed)");
      return rows<ScheduledPostRow>(keyset(q, page, "client_id", scope));
    },
    async listAlerts(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("competitive_alerts").select(ALERT_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      if (f.status) q = q.eq("status", f.status);
      return rows<AlertRow>(keyset(q, page, "client_id", scope));
    },
    async listDesignSystems(scope, f, page) {
      if (f.client_id !== undefined && !isId(f.client_id)) return [];
      let q = db.from("client_design_systems").select(DESIGN_SYSTEM_COLUMNS);
      if (f.client_id) q = q.eq("client_id", f.client_id);
      return rows<DesignSystemRow>(keyset(q, page, "client_id", scope));
    },
  };
}
