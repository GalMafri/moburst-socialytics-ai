/* eslint-disable @typescript-eslint/no-explicit-any -- stored report JSON and database doubles are untyped. */
// The organic recount: one explicitly invoked action that brings the stored social reports in line with how a report
// counts its period since 10 Dec 2026 (QA, BetterBee). Nothing calls it on its own; it runs only when someone POSTs
// {"mode":"recount_organic_reports"} to run-scheduled-jobs, and without "apply": true it is a dry run that writes
// nothing and lists every change it would make.
//
//   A report stored before then counted its period from Sprout's page totals, which carry ad activity (BetterBee's
//   November: 237,430 impressions where its posts had 1,079). The recount reads Sprout again for the report's own
//   period and pages (report_period, sprout_performance.profiles), the four reads a report makes, and counts them with
//   aggregateSprout, the code that counts a report now: the period's figures (overall_totals, month_comparison,
//   platform_breakdown, platform_metrics), their metrics_summary changes, each platform's followers, the scope, and
//   the page totals kept apart. Top posts and everything else stay as stored. Sprout is not a paid provider; no model
//   is called.
//
// Each recounted report keeps what it held before in correction_audit (original.sprout_performance,
// original.metrics_summary, once) with a record of the change, as the stored-report repair keeps its own
// (repairStored.ts). Sentences that quote a figure the recount changed are listed (stale_sentences) and left as
// written; "reword": true next to "apply": true queues the report_text job for each recounted report: one Sonnet call
// that rewords them against the recounted figures (none when no sentence is stale), then the report's insights worded
// again from the recounted figures.
//
// One request checks at most `limit` reports in created_at order and returns next_after to continue. A report Sprout
// cannot be read for (none of its pages left) is listed with its error and the request goes on.

import { aggregateSprout, metricsSummaryChanges, SUMMARY_CHANGE_METRICS } from "../../_shared/pipelines/social/nodes.ts";
import { readSprout, SPROUT_READS, sproutReader, sproutRequests, type SproutReader } from "../../_shared/pipelines/social/providers.ts";
import { defaultSproutCustomerId } from "../../_shared/sprout/customer.ts";
import { socialFigures, staleReportText } from "../../_shared/reports/reportText.ts";
import { diff, queueReword, type Change } from "./repairStored.ts";
import { POST_COUNT_RULE } from "../../_shared/sprout/postTypes.ts";

type Any = any;
type Db = any;

/** What the recount writes: the period's figures, as aggregateSprout counts them now. */
const RECOUNTED = ["overall_totals", "month_comparison", "platform_breakdown", "platform_metrics", "metric_scope", "count_rule", "page_totals"] as const;
export const ORGANIC_SCOPE = "posts_published_organic";
const COMPLETE = ["complete", "completed"];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const dataOf = (row: Any): Any => (Array.isArray(row?.report_data) ? row.report_data[0] : row?.report_data) || {};
const withData = (row: Any, rd: Any): Any => (Array.isArray(row?.report_data) ? [rd, ...row.report_data.slice(1)] : rd);

/** The Sprout setup of a stored report: its own period and the pages it counted. Null when it stores neither. */
export function storedSetup(rd: Any): Any | null {
  const period = rd?.report_period;
  const profiles: Any[] = Array.isArray(rd?.sprout_performance?.profiles) ? rd.sprout_performance.profiles : [];
  const ids = profiles.map((p) => Number(p?.id)).filter((n) => Number.isFinite(n) && n > 0);
  const cur = period?.current_month, prev = period?.previous_month;
  if (!ids.length || !cur?.start || !cur?.end || !prev?.start || !prev?.end) return null;
  return {
    profile_ids: ids,
    profiles: profiles.map((p) => ({ id: Number(p.id), name: p.name ?? "", network: p.network ?? "" })),
    current_month_start: cur.start, current_month_end: cur.end, previous_month_start: prev.start, previous_month_end: prev.end,
  };
}

/** A stored report's own period and pages read again from Sprout and counted as a report counts them now. */
async function readAggregate(rd: Any, reader: SproutReader): Promise<Any> {
  const setup = storedSetup(rd);
  if (!setup) throw new Error("The report stores no period or no Sprout pages to count again.");
  const combined = { timezone: rd?.context?.timezone || "UTC" };
  const requests = sproutRequests(setup, combined);
  const pages: Record<string, Any[]> = {};
  for (const read of SPROUT_READS) pages[read] = await readSprout(reader, requests[read]);
  if (!pages.current.length && !pages.posts.length) throw new Error("Sprout has none of the report's pages any more.");
  const config = { current_month_start: setup.current_month_start, current_month_end: setup.current_month_end, previous_month_start: setup.previous_month_start, previous_month_end: setup.previous_month_end };
  return aggregateSprout({ pages: pages as never, combined, config, setup });
}

/** A stored report's period figures counted again from Sprout's answers, as a report counts them now. */
export async function recountReport(rd: Any, reader: SproutReader): Promise<{ report_data: Any; changes: Change[] }> {
  const aggregate = await readAggregate(rd, reader);
  const sp = rd.sprout_performance || {};
  const nextSp: Any = { ...sp };
  for (const k of RECOUNTED) if (aggregate[k] !== undefined) nextSp[k] = aggregate[k];
  const next: Any = { ...rd, sprout_performance: nextSp };
  if (isObj(rd.metrics_summary) && isObj(aggregate.month_comparison?.changes)) {
    const summary = metricsSummaryChanges(aggregate.month_comparison.changes);
    next.metrics_summary = { ...rd.metrics_summary };
    for (const m of SUMMARY_CHANGE_METRICS) {
      const key = `${m}_change`;
      if (key in rd.metrics_summary) next.metrics_summary[key] = summary[key];
    }
  }
  const changes = [
    ...RECOUNTED.flatMap((k) => diff(sp[k], nextSp[k], `sprout_performance.${k}`)),
    ...diff(rd.metrics_summary, next.metrics_summary, "metrics_summary"),
  ];
  return { report_data: next, changes };
}

export interface RecountEntry {
  report_id: string;
  client: string | null;
  created_at: string;
  status: "would recount" | "recounted" | "not recounted" | "already organic" | "would fill" | "filled" | "not filled" | "already filled";
  /** The headline totals before and after, for a person to check at a glance. */
  totals?: { before: Any; after: Any };
  changes?: number;
  stale_sentences: string[];
  reword?: "queued" | "already queued" | "not queued";
  error?: string;
}

export interface RecountResult { dry_run: boolean; cost: string; checked: number; next_after: string | null; reports: RecountEntry[] }

export const RECOUNT_LIMIT = 20;

/**
 * Checks the finished social reports of active clients (or the ones named) that do not count organic figures yet,
 * in created_at order after `after`, at most `limit` of them, and with apply writes the recount.
 */
export async function recountOrganicReports(db: Db, opts: { fill?: "top_posts_by_impressions"; apply?: boolean; reword?: boolean; reportIds?: string[]; after?: string; limit?: number; now?: () => Date; reader?: (customerId: string) => SproutReader; customerId?: string } = {}): Promise<RecountResult> {
  const apply = opts.apply === true;
  const reword = opts.reword === true;
  if (reword && !apply) throw new Error("reword needs apply: the text is reworded against the recounted figures.");
  if (reword && opts.fill) throw new Error("reword does not apply to a fill: it adds a ranking and changes no figure the text quotes.");
  const now = opts.now ?? (() => new Date());
  const limit = Math.max(1, Math.floor(opts.limit ?? RECOUNT_LIMIT));
  const reader = (opts.reader ?? ((customerId: string) => sproutReader({ customerId })))(opts.customerId ?? defaultSproutCustomerId());
  const out: RecountEntry[] = [];
  let checked = 0;
  let last: string | null = null;
  let more = false;
  const PAGE = 20;
  outer: for (let from = 0; ; from += PAGE) {
    let q = db.from("reports").select("id, client_id, status, created_at, report_data, correction_audit, clients(name, archived_at)").in("status", COMPLETE);
    if (opts.after) q = q.gt("created_at", opts.after);
    if (opts.reportIds?.length) q = q.in("id", opts.reportIds);
    const { data: rows, error } = await q.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read the reports: ${error.message}`);
    for (const row of rows ?? []) {
      if (checked >= limit && String(row.created_at) !== last) { more = true; break outer; }
      last = String(row.created_at);
      if (row.clients?.archived_at) continue;
      const rd = dataOf(row);
      if (!isObj(rd.sprout_performance)) continue;
      checked++;
      out.push(opts.fill ? await fillOne(db, row, rd, { apply, now, reader }) : await recountOne(db, row, rd, { apply, reword, now, reader }));
    }
    if (!rows || rows.length < PAGE) break;
  }
  return {
    dry_run: !apply,
    cost: opts.fill ? "Sprout reads only: no provider or model cost." : reword
      ? "Recount: Sprout reads only, no provider or model cost. Rewording: per report queued (reword \"queued\"), one Sonnet call when a sentence quotes a recounted figure, and the insights worded again (one call)."
      : "Sprout reads only: no provider or model cost.",
    checked,
    next_after: more ? last : null,
    reports: out,
  };
}

async function recountOne(db: Db, row: Any, rd: Any, o: { apply: boolean; reword: boolean; now: () => Date; reader: SproutReader }): Promise<RecountEntry> {
  const entry: RecountEntry = { report_id: row.id, client: typeof row.clients?.name === "string" ? row.clients.name : null, created_at: String(row.created_at), status: "would recount", stale_sentences: [] };
  // Organic and counted under today's rule (ad creatives are not posts, 10 Dec 2026): nothing to recount.
  if (rd.sprout_performance.metric_scope === ORGANIC_SCOPE && rd.sprout_performance.count_rule === POST_COUNT_RULE) return { ...entry, status: "already organic" };
  try {
    const { report_data: next, changes } = await recountReport(rd, o.reader);
    entry.totals = { before: rd.sprout_performance.overall_totals ?? null, after: next.sprout_performance.overall_totals ?? null };
    entry.changes = changes.length;
    entry.stale_sentences = staleReportText("social", next, socialFigures(rd), socialFigures(next)).map((s) => s.sentence);
    if (!o.apply) return entry;
    const audit = isObj(row.correction_audit) ? row.correction_audit : {};
    const original: Any = { ...((audit as Any).original || {}) };
    if (original.sprout_performance === undefined) original.sprout_performance = rd.sprout_performance ?? null;
    if (original.metrics_summary === undefined) original.metrics_summary = rd.metrics_summary ?? null;
    const corrections = [...(((audit as Any).corrections as Any[]) || []), { at: o.now().toISOString(), what: "sprout_figures", from: "organic_recount", changes }];
    const { error } = await db.from("reports").update({ report_data: withData(row, next), correction_audit: { ...audit, original, corrections } }).eq("id", row.id).in("status", COMPLETE);
    if (error) throw new Error(`Could not save report ${row.id}: ${error.message}`);
    entry.status = "recounted";
    // Every recounted report: the job rewords the stale sentences (none: no model call) and then words the report's
    // insights again from the recounted figures (correctText.ts step 5), which quote the old ones too.
    if (o.reword) entry.reword = await queueReword(db, row.id, o.now());
  } catch (e) {
    entry.error = e instanceof Error ? e.message : String(e);
    entry.status = "not recounted";
  }
  return entry;
}

/**
 * The fill (Pay The Pyper, Nov 2026): a report stored before 26 Nov 2026 keeps no top 5 per network by impressions
 * (top_posts_by_platform_impressions), so a network's best post by reach with few engagements (a Facebook video,
 * 266 impressions, none) could not be ranked on the report page. Its posts are read again from Sprout for its own
 * period and pages and only that list is added: figures, the other lists and the text stay as stored, so nothing is
 * reworded. A report that already has the list is left as it is.
 */
async function fillOne(db: Db, row: Any, rd: Any, o: { apply: boolean; now: () => Date; reader: SproutReader }): Promise<RecountEntry> {
  const entry: RecountEntry = { report_id: row.id, client: typeof row.clients?.name === "string" ? row.clients.name : null, created_at: String(row.created_at), status: "would fill", stale_sentences: [] };
  if (isObj(rd.sprout_performance.top_posts_by_platform_impressions)) return { ...entry, status: "already filled" };
  try {
    const aggregate = await readAggregate(rd, o.reader);
    const lists = aggregate.top_posts_by_platform_impressions;
    if (!isObj(lists)) throw new Error("Sprout returned no posts to rank for the report's period.");
    const next: Any = { ...rd, sprout_performance: { ...rd.sprout_performance, top_posts_by_platform_impressions: lists } };
    const changes = diff(undefined, lists, "sprout_performance.top_posts_by_platform_impressions");
    entry.changes = changes.length;
    if (!o.apply) return entry;
    const audit = isObj(row.correction_audit) ? row.correction_audit : {};
    const corrections = [...(((audit as Any).corrections as Any[]) || []), { at: o.now().toISOString(), what: "top_posts_by_impressions", from: "sprout_posts", changes }];
    const { error } = await db.from("reports").update({ report_data: withData(row, next), correction_audit: { ...audit, corrections } }).eq("id", row.id).in("status", COMPLETE);
    if (error) throw new Error(`Could not save report ${row.id}: ${error.message}`);
    entry.status = "filled";
  } catch (e) {
    entry.error = e instanceof Error ? e.message : String(e);
    entry.status = "not filled";
  }
  return entry;
}
