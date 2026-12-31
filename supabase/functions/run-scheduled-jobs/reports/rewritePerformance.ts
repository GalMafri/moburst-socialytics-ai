// One stored monthly report's performance text written again from the figures
// its page shows (_shared/reports/performanceText.ts says why and how).
//
// It never runs on its own. A report_text job whose key ends in
// "performance-rewrite" does it, so one report is started with
//
//   select public.report_text_enqueue('reports', '<report id>', 'performance-rewrite');
//
// and a second start of the same report adds nothing (the key is unique).
//
// One Opus call writes the section; a second one is asked only for the lines
// the check refused, and what still does not check out is left out. When too
// little is left nothing is written and the job tries again, three times in
// all. The section as it was is kept in the row's correction_audit.

import type { CostContext } from "../../_shared/cost/context.ts";
import { anthropicMessages } from "../../_shared/anthropic.ts";
import { answerText } from "../../_shared/anthropicReply.ts";
import { SOCIAL_MODEL } from "../../_shared/pipelines/social/analysis.ts";
import {
  answerProblems, describeProblems, fieldsOf, keepSound, performanceRequest, readAnswer, repairPerformanceRequest, withPerformance, type PerfInput,
} from "../../_shared/reports/performanceText.ts";
import { competitiveBeside, type ReportTextJob, type ReportTextOutcome } from "./correctText.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export const REWRITE_KEY = "performance-rewrite";
const COMPLETE = ["complete", "completed"];
const TRIES = 3;
/** A job is leased for five minutes: both calls end inside it. */
const WRITE_WAIT_MS = 160_000;
const REPAIR_WAIT_MS = 90_000;

/** Whether a report_text job asks for the section to be written again (its key says so). */
export const isPerformanceRewrite = (job: { dedupe_key?: string | null }): boolean => String(job.dedupe_key ?? "").endsWith(`:${REWRITE_KEY}`);

export interface RewriteDeps {
  now(): Date;
  /** One model call: the request, and the longest it may take. The reply's text, empty when it did not finish. */
  complete(body: Record<string, unknown>, waitMs: number): Promise<string>;
}

export async function runPerformanceRewrite(db: Any, job: ReportTextJob, deps: RewriteDeps): Promise<ReportTextOutcome> {
  const reportId = String(job.payload?.report_id || "");
  const retry = (reason: string): ReportTextOutcome => job.attempts >= Math.min(TRIES, job.max_attempts)
    ? { status: "failed", reason }
    : { status: "queued", reason, available_at: new Date(deps.now().getTime() + 60_000).toISOString() };
  if (job.payload?.table !== "reports" || !reportId) return { status: "skipped", reason: "The job names no monthly report." };
  try {
    const { data: row, error } = await db.from("reports").select("id, client_id, status, created_at, date_range_start, date_range_end, report_data, correction_audit, clients(name, archived_at)").eq("id", reportId).maybeSingle();
    if (error) throw new Error(`Could not read the report: ${error.message}`);
    if (!row) return { status: "skipped", reason: "The report no longer exists." };
    if (!COMPLETE.includes(String(row.status))) return { status: "skipped", reason: "The report is not finished." };
    if (row.clients?.archived_at) return { status: "skipped", reason: "The client is archived." };
    const rd = Array.isArray(row.report_data) ? row.report_data[0] : row.report_data;
    const audit = row.correction_audit || {};
    // A run that saved and then lost its worker is not paid for twice.
    if ((audit.corrections || []).some((c: Any) => c?.what === "performance_text" && c?.job_id === job.id)) return { status: "done", result: { already_written: true } };
    const has = fieldsOf(rd);
    if (!has.summary && !has.key && !has.platforms.length) return { status: "skipped", reason: "The report has no performance text." };

    const input: PerfInput = {
      client: String(row.clients?.name || "the client"),
      period: row.date_range_start && row.date_range_end ? `${row.date_range_start} to ${row.date_range_end}` : null,
      reportData: rd,
      rivals: (await competitiveBeside(db, row.client_id, row.created_at)).shown,
    };
    const request = performanceRequest(input);
    const first = await deps.complete(request, WRITE_WAIT_MS);
    const read = readAnswer(first, rd);
    if ("error" in read) return retry(read.error);
    let value = read.value;
    let problems = answerProblems(value, input);
    const refused = describeProblems(value, problems);
    if (problems.length) {
      const again = readAnswer(await deps.complete(repairPerformanceRequest(request, JSON.stringify(value), refused), REPAIR_WAIT_MS), rd);
      if (!("error" in again)) {
        const left = answerProblems(again.value, input);
        if (left.length <= problems.length) { value = again.value; problems = left; }
      }
    }
    const sound = keepSound(value, problems);
    if (!sound) return retry(`Lines that do not match the figures: ${describeProblems(value, problems).join(" | ")}`.slice(0, 900));

    const before = rd.ai_analysis.sprout_performance_analysis;
    const next = { ...rd, ai_analysis: withPerformance(rd, sound) };
    const after = next.ai_analysis.sprout_performance_analysis;
    const part = (a: Any) => ({ month_over_month_summary: a.month_over_month_summary, key_insights: a.key_insights, platform_breakdown: a.platform_breakdown });
    const nextAudit = {
      ...audit,
      original: { ...(audit.original || {}), ai_analysis: audit.original?.ai_analysis ?? rd.ai_analysis },
      corrections: [...(audit.corrections || []), { at: deps.now().toISOString(), what: "performance_text", model: SOCIAL_MODEL, job_id: job.id, before: part(before), after: part(after) }],
    };
    const { error: saveError } = await db.from("reports")
      .update({ report_data: Array.isArray(row.report_data) ? [next, ...row.report_data.slice(1)] : next, correction_audit: nextAudit }).eq("id", reportId).in("status", COMPLETE);
    if (saveError) throw new Error(`Could not save the text: ${saveError.message}`);
    return { status: "done", result: { rewritten: true, refused_first: refused, left_out: describeProblems(value, problems) } };
  } catch (e) {
    return retry(e instanceof Error ? e.message : String(e));
  }
}

/** The model call the worker binds: a reply that was cut off or declined reads as empty, which the job tries again. */
export function opusCompletion(cost: CostContext): RewriteDeps["complete"] {
  return async (body, waitMs) => answerText(await anthropicMessages({ cost, body, waitMs }));
}
