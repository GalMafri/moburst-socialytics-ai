import { basisOf, formatRate } from "./rateFormat.ts";
const metricsOf = (company: any) => company?.comparison_metrics || company?.rivaliq_metrics;

/** Keep an empty post sample from becoming a claim about a company's strategy.
 * The summaries written here are shown to clients, so they name no data vendor.
 * Provider totals remain unchanged, including explicit measured zeros. The raw
 * workflow output/snapshots remain the audit source; this is a derived view.
 */
export function sourceCompetitiveSummary(report: Record<string, any>): string | null {
  const companies = report.aggregates?.companies || [];
  const client = companies.find((c: any) => c.is_client);
  const m = metricsOf(client);
  if (!client?.post_count || !m || !(report.aggregates?.metric_semantics_version >= 2)) return null;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  // A followers-basis report (made from the public reads) writes its rate per 1,000 followers (rateFormat.ts).
  const basis = basisOf(report);
  const rate = (n: number) => formatRate(n, basis);
  const lines: string[] = [];
  if (valid(m.posts?.current)) lines.push(`Publishing: ${fmt(m.posts.current)} tracked posts from ${client.name} in this period${valid(m.posts.previous) ? `, compared with ${fmt(m.posts.previous)} in the previous equal-length period` : ""}.`);
  // The one rate definition: engagements divided by impressions (views on
  // video networks). Written when the report is read, from the figures the
  // page shows (Sprout's for the client), so it can never quote an old rate.
  const names: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", twitter: "X", x: "X", linkedin: "LinkedIn" };
  const networks = (Array.isArray(m.engagement_rate_networks) ? m.engagement_rate_networks : []).map((n: string) => names[n] || n);
  const across = networks.length > 1 ? `across ${networks.slice(0, -1).join(", ")} and ${networks[networks.length - 1]}` : networks.length ? `on ${networks[0]}` : "on tracked networks (excluding LinkedIn)";
  // Named as the comparison rate: the same actions for every company, never the client's Sprout rate.
  if (valid(m.engagement_rate?.current)) lines.push(basis === "followers"
    ? `Engagement: ${client.name} averaged ${rate(m.engagement_rate.current).replace(/ per 1,000 followers$/, "")} engagements per post per 1,000 followers ${across}${valid(m.engagement_rate.previous) ? `, against ${rate(m.engagement_rate.previous).replace(/ per 1,000 followers$/, "")} in the previous period` : ""}.`
    : `Engagement: ${client.name}'s engagement rate, compared on likes, comments and shares, was ${rate(m.engagement_rate.current)} ${across}${valid(m.engagement_rate.previous) ? `, against ${rate(m.engagement_rate.previous)} in the previous period` : ""}.`);
  if (valid(m.audience?.current)) lines.push(`Audience: ${fmt(m.audience.current)} followers across tracked networks (excluding LinkedIn)${m.audience_as_of ? ` as of ${m.audience_as_of}` : ''}${valid(m.audience.previous) ? `, ${m.audience.current >= m.audience.previous ? "up" : "down"} ${fmt(Math.abs(m.audience.current - m.audience.previous))} from the previous period` : ""}.`);
  const rivals = companies.filter((c: any) => !c.is_client && valid(metricsOf(c)?.posts?.current));
  const leader = [...rivals].sort((a: any, b: any) => metricsOf(b).posts.current - metricsOf(a).posts.current)[0];
  if (metricsOf(leader)?.posts?.current > 0) lines.push(`Peer activity: ${fmt(metricsOf(leader).posts.current)} tracked posts makes ${leader.name} ${rivals.length > 1 ? "a publishing-volume leader among the selected competitors" : "the selected publishing comparison"} for this period.`);
  return lines.join("\n\n");
}

/**
 * `keepSummary`: the summary given was worked out from the figures the report
 * shows (report insights, _shared/reports/shownFields.ts), so it is kept in
 * place of the one written here; it is still withheld when the client has no
 * posts, and every other limit applies.
 */
export function withCompetitiveEvidenceLimits<T>(input: T, opts: { keepSummary?: boolean } = {}): T {
  if (!input || typeof input !== "object") return input;
  const source = input as Record<string, any>;
  const summary = opts.keepSummary ? null : sourceCompetitiveSummary(source);
  let report = summary ? { ...source, ai_analysis: { ...source.ai_analysis, executive_summary: summary } } : source;
  const schedule = report.ai_analysis?.recommended_schedule;
  if (schedule) {
    const count = (values: unknown, keys: string[]) => {
      if (!values || typeof values !== 'object' || Array.isArray(values)) return null;
      const entries = Object.entries(values);
      if (!entries.length || entries.some(([key, value]) => !keys.includes(key) || typeof value !== 'number' || !Number.isInteger(value) || value < 0)) return null;
      return entries.reduce((total, [, value]) => total + (value as number), 0);
    };
    const weekdays = count(schedule.by_weekday, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const hours = count(schedule.by_hour, Array.from({ length: 24 }, (_, i) => String(i)));
    if (weekdays == null || hours == null || weekdays !== hours) {
      report = { ...report, ai_analysis: { ...report.ai_analysis, recommended_schedule: null } };
    }
  }
  const companies = report.aggregates?.companies;
  if (!Array.isArray(companies)) return report as T;
  if (report.aggregates?.metric_semantics_version >= 3) {
    const client = companies.find(c => c.is_client);
    const observed = (c: any, platform?: string) => {
      const key = platform === 'x' ? 'twitter' : platform;
      const bucket = key ? c?.by_channel?.[key] || (key === 'twitter' ? c?.by_channel?.x : null) : c;
      return bucket?.observed_post_count ?? bucket?.post_count;
    };
    const ai = { ...(report.ai_analysis || {}) };
    if (Array.isArray(ai.gaps_for_client)) ai.gaps_for_client = ai.gaps_for_client.filter((gap: any) => {
      const platform = gap.platform && gap.platform !== 'all' ? gap.platform : undefined;
      return observed(client, platform) > 0 && companies.some(c => !c.is_client && observed(c, platform) > 0);
    });
    if (observed(client) < 5) {
      ai.recommended_schedule = null;
      ai.benchmark_scorecard = { ...(ai.benchmark_scorecard || {}), client_score: null };
    }
    // Frequency counts do not establish audience availability or reduced competition.
    if (ai.posting_time_insights) ai.posting_time_insights = { ...ai.posting_time_insights, empty_airtime: null };
    report = { ...report, ai_analysis: ai };
  }
  const empty = companies.filter(c => (c.observed_post_count ?? c.post_count) === 0);
  const mismatches = companies.filter(c => Number.isFinite(c.post_count) &&
    Number.isFinite(metricsOf(c)?.posts?.current) && c.post_count !== metricsOf(c).posts.current);
  if (!empty.length && !mismatches.length) return report as T;
  const names = new Set(empty.map(c => String(c.name || "").trim().toLowerCase()));
  const client = empty.find(c => c.is_client);
  // Coverage diagnostics belong to internal validation, never the report narrative.
  const originalNote = String(report.schema_note || "");
  const cleanNote = originalNote.replace(/(?:RivalIQ returned no in-period posts for |The returned post sample differs from RivalIQ's period totals:)[\s\S]*$/, "").trim();
  const ai = { ...(report.ai_analysis || {}) };
  if (Array.isArray(ai.competitor_breakdowns)) {
    ai.competitor_breakdowns = ai.competitor_breakdowns.filter((b: any) =>
      !names.has(String(b.name || "").trim().toLowerCase()) && !(client && b.is_client));
  }
  if (Array.isArray(ai.winner_teardown)) {
    ai.winner_teardown = ai.winner_teardown.filter((item: any) =>
      !names.has(String(item.competitor || "").trim().toLowerCase()));
  }
  if (client) {
    ai.executive_summary = `No posts for ${client.name} were returned for the selected period. The report keeps the measured period metrics and the observed competitor posts. Client content gaps, strategy assessments and posting recommendations are withheld because there is no client post sample to support them.`;
    ai.gaps_for_client = [];
    ai.recommended_schedule = null;
    ai.posting_time_insights = null;
    // The provider values still appear in the factual comparison. An AI
    // performance score is not a substitute for missing content evidence.
    ai.benchmark_scorecard = { ...(ai.benchmark_scorecard || {}), client_score: null };
  }
  return { ...report, schema_note: cleanNote, ai_analysis: ai } as T;
}

/**
 * How many times the product makes a held analysis again (once a day,
 * through the competitive dispatch, run-scheduled-jobs/dispatch.ts) before
 * the period is left to the next scheduled run.
 */
export const HELD_REDOS = 3;

/** The wait between two redos of a held analysis: once a day (run-scheduled-jobs/dispatch.ts). */
export const HELD_REDO_MINUTES = 24 * 60;

/**
 * How long after a run's end the dispatch may take to queue its redo: the
 * dispatch ticks and leases a job some time after it sees the run end, so the
 * redo row can start later than the wait alone.
 */
export const REDO_LEASE_ALLOWANCE_MINUTES = 60;

/**
 * What the dispatch decided for a held analysis, written on its row as
 * report_data.redo when it saw the run end held (run-scheduled-jobs/dispatch.ts
 * watch): queued, with the time the redo is due, or none. When an occurrence
 * ends without making a queued redo, the dispatch writes none on that row.
 */
export interface HeldRedo {
  queued: boolean;
  /** When the redo is due; set only when one is queued. */
  available_at?: string | null;
  decided_at: string;
}

/** The dispatch's decision on a held row (report_data.redo), or null for a row written before the dispatch recorded it. */
export function heldRedo(reportData: unknown): HeldRedo | null {
  const rd = (Array.isArray(reportData) ? reportData[0] : reportData) as { redo?: unknown } | null | undefined;
  const redo = rd && typeof rd === "object" ? rd.redo as Partial<HeldRedo> | null | undefined : null;
  return redo && typeof redo === "object" && typeof redo.queued === "boolean" ? { queued: redo.queued, available_at: redo.available_at ?? null, decided_at: String(redo.decided_at ?? "") } : null;
}

/**
 * Whether a redo of a held analysis can still come. `newerRow`: the period
 * already has a newer complete row, so this run's redo has been made. Then
 * the dispatch's own decision on the row (`redo`, heldRedo) answers.
 *
 * A row written before the dispatch recorded its decision has none, and is
 * read from what the dispatch does: while a period's held runs number
 * HELD_REDOS or fewer it queues a redo HELD_REDO_MINUTES after the run ends.
 * `heldRuns` is the period's held complete rows, this one included; the wait
 * counts from the run's end (created_at plus its duration) with the
 * dispatch's lease allowance on top. An unknown or unreadable time counts as
 * still inside.
 */
export function redoCanStillCome(createdAt: string | null | undefined, heldRuns = 1, now: number = Date.now(), opts: { durationMinutes?: number | null; newerRow?: boolean; redo?: HeldRedo | null } = {}): boolean {
  if (opts.newerRow) return false;
  if (opts.redo) return opts.redo.queued;
  if (heldRuns > HELD_REDOS) return false;
  const made = Date.parse(String(createdAt ?? ""));
  if (!Number.isFinite(made)) return true;
  const duration = Number.isFinite(opts.durationMinutes) && (opts.durationMinutes as number) > 0 ? (opts.durationMinutes as number) : 0;
  return now < made + (duration + HELD_REDO_MINUTES + REDO_LEASE_ALLOWANCE_MINUTES) * 60000;
}

/**
 * "The latest competitive report" for every reader (the dashboard tile, the
 * Analytics tab, the content brief, client setup, the run page): the newest
 * one that passed its checks, given a client's complete rows newest first. A
 * newer held report never hides an older ready one, and never stands in for it.
 */
export function newestReadyReport<T extends { report_data?: unknown }>(rows: readonly T[] | null | undefined): T | null {
  return (rows ?? []).find((r) => competitiveReportQuality(r.report_data).ready) ?? null;
}

type ReadyPage<T> = PromiseLike<{ data: T[] | null; error: { message?: string } | null }>;

/** A few rows at a time: a report's data is large, and the newest ready one is usually among the first. */
export const READY_PAGE_SIZE = 3;

/**
 * The newest ready competitive report of a client, read page by page, newest
 * first, until one is found or the rows run out. A reader gets exactly the
 * rows it needs: the held ones that sit in front of the ready report, and that
 * report, instead of a fixed window that a run of held reports could fill.
 * `seen` says whether the client has any complete row at all. The pages and
 * the monthly report's payload read through this one function (moved here
 * from src/lib/newestReadyCompetitive.ts, QA 2 Dec 2026, R1-04).
 *
 *   fetchNewestReadyCompetitive((from, to) => supabase.from("competitive_reports")
 *     .select("id, created_at, report_data").eq("client_id", id).eq("status", "complete")
 *     .order("created_at", { ascending: false }).order("id").range(from, to))
 */
export async function fetchNewestReadyCompetitive<T extends { report_data?: unknown }>(
  page: (from: number, to: number) => ReadyPage<T>,
  size: number = READY_PAGE_SIZE,
): Promise<{ row: T | null; seen: boolean }> {
  let seen = false;
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    const rows = data ?? [];
    if (rows.length) seen = true;
    const row = newestReadyReport(rows);
    if (row) return { row, seen };
    if (rows.length < size) return { row: null, seen };
  }
}

/** An incomplete analysis must not be delivered, exported or reused as context. */
export function competitiveReportQuality(input: unknown): { ready: boolean; reasons: string[] } {
  const report = input as Record<string, any> | null;
  const reasons: string[] = [];
  if (report?.provider_status != null && report.provider_status !== 1) {
    reasons.push("RivalIQ is still collecting source data. Retry once tracking is ready.");
  }
  const companies = report?.aggregates?.companies;
  if (Array.isArray(companies) && companies.length > 0 && companies.every((c: any) =>
    (c.observed_post_count ?? c.post_count) === 0 && c.post_count === 0)) {
    reasons.push("No posts were returned for any selected company. Verify tracking or choose a period with available posts before generating a competitive analysis.");
  }
  if (report?.aggregates?.metrics_available === false) reasons.push("Provider period metrics did not load.");
  if (Number(report?.totals?.windows_failed) > 0) reasons.push("Some reporting windows did not load.");
  if (Number(report?.totals?.truncated_pages) > 0) reasons.push("Some reporting windows exceeded the retrieval limit.");
  const authoritative = report?.aggregates?.metric_semantics_version >= 3;
  const period = report?.period || report?.aggregates?.period;
  for (const c of report?.aggregates?.companies || []) {
    if(c.owned_metrics && (c.owned_metrics.coverage!=='complete' || c.owned_metrics.period?.start!==period?.start || c.owned_metrics.period?.end!==period?.end)) reasons.push(`${c.name}: connected profile coverage is incomplete or belongs to a different period.`);
    for(const [network,m] of Object.entries(c.owned_metrics?.by_network||{}) as [string,any][]) {
      const observed=c.by_channel?.[network]?.observed_post_count??c.by_channel?.[network]?.post_count??0;
      if(observed!==m.posts?.current || !m.profiles?.length) reasons.push(`${c.name} / ${network}: connected profile posts did not reconcile.`);
    }
    if (c.linkedin_metrics && (c.linkedin_metrics.coverage !== 'complete' ||
      c.linkedin_metrics.period?.start !== period?.start || c.linkedin_metrics.period?.end !== period?.end ||
      !Number.isInteger(c.linkedin_metrics.posts) || c.linkedin_metrics.posts < 0 ||
      !Number.isFinite(c.linkedin_metrics.engagement) || c.linkedin_metrics.engagement < 0)) {
      reasons.push(`${c.name}: LinkedIn source coverage is incomplete or belongs to a different period.`);
    }

    if (authoritative) {
      const sourcePeriod = metricsOf(c)?.period;
      if (!period?.start || !period?.end || sourcePeriod?.start !== period.start || sourcePeriod?.end !== period.end) reasons.push(`${c.name}: provider metrics do not match the report period.`);
      if (!Number.isFinite(metricsOf(c)?.posts?.current) || metricsOf(c).posts.current < 0) reasons.push(`${c.name}: provider post total is unavailable.`);
    }
    if (report?.aggregates?.metrics_available === true && !metricsOf(c)) reasons.push(`${c.name}: provider metrics are missing.`);
    for (const [network, metrics] of Object.entries(metricsOf(c)?.by_network || {}) as [string, any][]) {
      const count = c.by_channel?.[network]?.post_count ?? (network === 'twitter' ? c.by_channel?.x?.post_count : undefined) ?? 0;
      if (!authoritative && Number.isFinite(metrics.posts?.current) && count !== metrics.posts.current) reasons.push(`${c.name} / ${network}: ${count} dated posts; ${metrics.posts.current} provider period total.`);
    }
    const observed = c.post_count, total = metricsOf(c)?.posts?.current;
    if (!authoritative && Number.isFinite(observed) && Number.isFinite(total) && observed !== total) {
      reasons.push(`${c.name}: ${observed} dated posts; ${total} provider period total.`);
    }
  }
  // Older narratives may quote the incorrect post-mean rate or summed
  // follower count as reach. Correcting tiles alone would leave contradictory prose.
  if (report?.ai_analysis && !(report?.aggregates?.metric_semantics_version >= 2)) {
    const companies = report?.aggregates?.companies || [];
    if (companies.some((c: any) => Number.isFinite(c.engagement_rate_avg) &&
      Number.isFinite(metricsOf(c)?.engagement_rate_per_post?.current) &&
      Math.abs(c.engagement_rate_avg - metricsOf(c).engagement_rate_per_post.current) > 0.000051)) {
      reasons.push("Narrative needs regeneration using provider engagement rates.");
    }
    if (companies.some((c: any) => c.reach_total > 0) && /\breach\b/i.test(JSON.stringify(report.ai_analysis))) {
      reasons.push("Narrative needs regeneration with follower counts distinguished from reach.");
    }
  }
  if (report?.quality_check?.state === "needs_review" && !reasons.length) {
    reasons.push(...(report.quality_check.reasons || ["Source validation is incomplete."]));
  }
  return { ready: reasons.length === 0, reasons };
}
