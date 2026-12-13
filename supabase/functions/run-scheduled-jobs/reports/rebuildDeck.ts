// The report_deck job in the scheduled-jobs queue: give one monthly report the deck of what it shows now.
//
// Queued when a report's insights job ends (the last step of every correction: report_text, then report_insights),
// and by the admin action {"mode":"rebuild_report_decks"} for reports corrected before this job existed.
//
//   1. The deck the report should have is fingerprinted (reports/deck.ts deckSource): its stored figures and the
//      text the screens show. The report's deck has that fingerprint (report_data.deck_source): done, no Gamma call.
//      A new report's run stores the fingerprint of the deck it made, so a report nobody corrected costs nothing.
//   2. Otherwise Gamma is asked for the deck (one generation, report.social.deck) and the generation is kept on the
//      report (report_data.deck_rebuild) before the job waits: a retry never starts a second one for the same text.
//   3. Each later run reads the generation. Finished: the new link is written (reports.gamma_url and report_data),
//      with the fingerprint; the link it replaced is kept in report_data.deck_history. Gamma failed it: the kept
//      generation is dropped and the next run asks again. Still making it: the job waits again.
//
// A report that changes while a deck is being made has a new fingerprint: the kept generation is for the old text,
// so the job asks for a deck of the new one and never writes the old.

import { deckPresentation, deckSource } from "../../_shared/reports/deck.ts";
import { gammaDeckUrl } from "../../_shared/pipelines/social/nodes.ts";
import { DECK_INCOMPLETE_WARNING, DECK_TIMED_OUT_WARNING } from "../../_shared/reports/shownWarnings.ts";
import type { ShownInsightsRow } from "../../_shared/reports/shownFields.ts";
import type { GammaClient } from "../../_shared/pipelines/social/providers.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export interface ReportDeckJob {
  id: string;
  client_id: string;
  attempts: number;
  max_attempts: number;
  payload?: Record<string, unknown> | null;
}

export interface ReportDeckOutcome {
  status: "done" | "queued" | "skipped" | "failed";
  reason?: string | null;
  result?: Record<string, unknown> | null;
  available_at?: string;
}

export interface StoredReport {
  id: string;
  status: string;
  gamma_url: string | null;
  report_data: Any;
  archived: boolean;
}

export interface ReportDeckDeps {
  now(): Date;
  readReport(id: string): Promise<StoredReport | null>;
  readInsights(id: string): Promise<ShownInsightsRow | null>;
  /** Merges patch into report_data (top-level keys) and, when given, sets reports.gamma_url. */
  write(id: string, patch: Record<string, unknown>, gammaUrl?: string): Promise<void>;
  gamma: GammaClient;
}

/** How long the job waits for Gamma between reads. */
export const DECK_WAIT_SECONDS = 90;
const COMPLETE = ["complete", "completed"];
const later = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000).toISOString();

export async function runReportDeck(job: ReportDeckJob, deps: ReportDeckDeps): Promise<ReportDeckOutcome> {
  const reportId = String(job.payload?.report_id ?? "");
  if (!reportId) return { status: "skipped", reason: "The job names no report." };
  const report = await deps.readReport(reportId);
  if (!report) return { status: "skipped", reason: "The report no longer exists." };
  if (!COMPLETE.includes(String(report.status))) return { status: "skipped", reason: "The report is not finished." };
  if (report.archived) return { status: "skipped", reason: "The client is archived." };
  const rd = report.report_data;
  if (!rd || typeof rd !== "object" || !rd.ai_analysis) return { status: "skipped", reason: "The report has no analysis to make a deck of." };

  const insights = await deps.readInsights(reportId);
  const source = await deckSource(rd, insights);
  if (rd.deck_source === source && report.gamma_url) return { status: "done", result: { deck: "current" } };

  const pending = rd.deck_rebuild && typeof rd.deck_rebuild === "object" ? rd.deck_rebuild : null;
  if (pending?.generation_id && pending.source === source) {
    const state = await deps.gamma.read(String(pending.generation_id));
    if (state?.unreadable) throw new Error(`Gamma could not be read: ${String(state.unreadable).slice(0, 200)}`);
    const url = gammaDeckUrl(state);
    if (url) {
      const history = Array.isArray(rd.deck_history) ? rd.deck_history : [];
      const warnings = Array.isArray(rd.warnings) ? rd.warnings.filter((w: unknown) => w !== DECK_INCOMPLETE_WARNING && w !== DECK_TIMED_OUT_WARNING) : rd.warnings;
      await deps.write(reportId, {
        gamma_url: url, gamma_status: "success", deck_source: source, deck_rebuild: null,
        deck_history: report.gamma_url ? [...history, { gamma_url: report.gamma_url, replaced_at: deps.now().toISOString() }] : history,
        ...(warnings !== undefined ? { warnings } : {}),
      }, url);
      return { status: "done", result: { deck: "made", generation_id: pending.generation_id, replaced: report.gamma_url ?? null } };
    }
    const status = String(state?.status ?? state?.data?.status ?? "").toLowerCase();
    // Gamma's answer for a failed generation carries an `error` (USIMS, 10 Dec 2026): that is a failure, never a wait.
    if (status === "failed" || status === "error" || status === "completed" || (!status && state?.error)) {
      // Failed, or finished with no link: the next run asks for the deck again.
      await deps.write(reportId, { deck_rebuild: null });
      return { status: "queued", reason: `Gamma ended the generation as ${status || "unknown"}.`, available_at: later(deps.now(), DECK_WAIT_SECONDS) };
    }
    return { status: "queued", reason: "Gamma is making the deck.", available_at: later(deps.now(), DECK_WAIT_SECONDS) };
  }

  const presentation = deckPresentation(rd, insights, deps.now());
  const answer = await deps.gamma.create(String(presentation.presentation_content));
  const generationId = answer?.id || answer?.generationId;
  if (!generationId) throw new Error("Gamma answered without a generation id.");
  await deps.write(reportId, { deck_rebuild: { generation_id: String(generationId), source, requested_at: deps.now().toISOString() } });
  return { status: "queued", reason: "Gamma is making the deck.", available_at: later(deps.now(), DECK_WAIT_SECONDS) };
}

/** The report_deck job's reads and writes on the database. */
export function deckStore(db: Any): Pick<ReportDeckDeps, "readReport" | "write"> {
  return {
    async readReport(id) {
      const { data, error } = await db.from("reports").select("id, status, gamma_url, report_data, clients(archived_at)").eq("id", id).maybeSingle();
      if (error) throw new Error(`Report ${id} could not be read: ${error.message}`);
      if (!data) return null;
      return { id: data.id, status: data.status, gamma_url: data.gamma_url ?? null, report_data: data.report_data, archived: !!data.clients?.archived_at };
    },
    async write(id, patch, gammaUrl) {
      const { error } = await db.rpc("report_deck_write", { p_report: id, p_patch: patch, p_gamma_url: gammaUrl ?? null });
      if (error) throw new Error(`Report ${id} deck could not be written: ${error.message}`);
    },
  };
}

/** Queues the deck job for one report (report_deck_queue); never throws. */
export async function queueReportDeck(db: Any, reportId: string): Promise<boolean> {
  try {
    const { error } = await db.rpc("report_deck_queue", { p_report: reportId });
    if (error) { console.warn("[report deck] could not queue:", error.message); return false; }
    return true;
  } catch (e) {
    console.warn("[report deck] could not queue:", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * The admin action {"mode":"rebuild_report_decks"}: the finished monthly reports of active clients (or report_ids)
 * whose deck no longer says what the report says. Without apply nothing is queued; with apply a report_deck job is
 * queued for each (one Gamma generation each). Calls no provider itself.
 */
export async function staleReportDecks(db: Any, o: { apply: boolean; reportIds?: string[]; limit?: number; readInsights(id: string): Promise<ShownInsightsRow | null> }) {
  let q = db.from("reports").select("id, gamma_url, report_data, created_at, clients!inner(name, archived_at)")
    .in("status", ["complete", "completed"]).is("clients.archived_at", null).order("created_at", { ascending: true });
  if (o.reportIds?.length) q = q.in("id", o.reportIds);
  const { data, error } = await q.limit(o.limit ?? 500);
  if (error) throw new Error(error.message);
  const out: Array<{ report_id: string; client: string; stale: boolean; queued?: boolean }> = [];
  for (const r of data ?? []) {
    const rd = r.report_data;
    if (!rd?.ai_analysis) continue;
    const source = await deckSource(rd, await o.readInsights(r.id));
    const stale = !(rd.deck_source === source && r.gamma_url);
    const row: { report_id: string; client: string; stale: boolean; queued?: boolean } = { report_id: r.id, client: r.clients?.name ?? "", stale };
    if (stale && o.apply) row.queued = await queueReportDeck(db, r.id);
    out.push(row);
  }
  return { apply: o.apply, checked: out.length, stale: out.filter((r) => r.stale).length, reports: out.filter((r) => r.stale) };
}
