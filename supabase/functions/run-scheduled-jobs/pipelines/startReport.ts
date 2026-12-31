// Starting the in-app pipeline run that makes a report (the scheduled
// dispatch), or a staff tool's comparison run next to a report that exists
// (shadow). Asking twice for the same report and mode makes one run.

import { startPipelineRun } from "../../_shared/pipelines/store.ts";
import type { PipelineDefinition, RunMode } from "../../_shared/pipelines/types.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** One report's in-app run: the run that makes the report (app), or a comparison run (shadow). */
export interface ReportPipelineStart {
  mode: RunMode;
  kind: "social" | "competitive";
  pipeline: PipelineDefinition;
  clientId: string;
  reportId: string;
  range: { start: string; end: string };
  setId?: string | null;
  /** What the report is made from (_shared/reports/payloads.ts). */
  request: Record<string, unknown>;
}

/**
 * Queues a report's in-app run. Throws when it could not be queued (the
 * dispatch decides what that means). A social run carries its report's
 * attempt (created_at): the social writer writes only that attempt, as the
 * competitive writer writes only the request's attempt_started_at.
 */
export async function startReportPipeline(db: Db, a: ReportPipelineStart): Promise<{ run_id: string; started: boolean }> {
  let attempt: Record<string, unknown> = {};
  if (a.kind === "social") {
    const { data, error } = await db.from("reports").select("created_at").eq("id", a.reportId).maybeSingle();
    if (error) throw new Error(`The report could not be read: ${error.message}`);
    if (!data?.created_at) throw new Error("The report is gone.");
    attempt = { attempt_started_at: data.created_at };
  }
  return await startPipelineRun(db, {
    mode: a.mode,
    pipeline: a.pipeline,
    clientId: a.clientId,
    realTable: a.kind === "competitive" ? "competitive_reports" : "reports",
    realId: a.reportId,
    input: { range: a.range, ...(a.setId ? { set_id: a.setId } : {}), ...attempt, request: a.request },
    dedupe: `${a.mode}:${a.kind}:${a.reportId}`,
  });
}
