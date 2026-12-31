// The competitive analysis pipeline (kind competitive): first the in-app
// port of n8n "Socialytics - Competitive Analysis (RivalIQ) - v1"
// (EBiAwSay3H2R8krv), made from Socialytics' own public profile reads since
// 29 Nov 2026 and for every client since 1 Dec 2026, when RivalIQ was taken
// out. Every step stays inside a queued step's time limit; waiting is always a
// poll (the step is called back), never a sleep.
//
//   start          A replay goes to replay_sources; every other run to
//                  public_sources.
//   public_sources Every input aggregate reads, built from Socialytics' own
//                  public profile reads (publicSources.ts), with the
//                  snapshots the writer's coverage rule reads; no paid call.
//   aggregate      Aggregate Competitive Data (aggregate.ts).
//   analysis       Competitive Analysis Agent, as a Claude message batch.
//   parse          Competitive Output Parser: parse and check the answer.
//   repair         the parser's autoFix: the repair prompt, as a batch.
//   parse_repair   the repaired answer, parsed and checked.
//   assemble       Assemble Report Data.
//   write          Mark Report Complete. App: the real report, through the
//                  writer update-competitive-report uses, only while the
//                  report is running. Shadow: shadow_competitive_reports
//                  only, as that writer would store it.
//
// Snapshots: in app mode written to rivaliq_snapshots (the table keeps its
// name) for the report's attempt; in shadow mode kept with the run. A shadow
// never writes competitive_reports, rivaliq_snapshots or any calendar table.
//
// Replay (input.replay): replay_sources builds the inputs from a past
// report's saved snapshots (competitive/replay.ts), a RivalIQ report's
// included, then aggregate onward run as above; with reuse_analysis the real
// report's analysis stands in for Claude's.

import { claudeBatchStep } from "../claude.ts";
import { replyStopped } from "../../anthropicReply.ts";
import { runHoursHorizon } from "../runner.ts";
import { ANTHROPIC_API_KEY } from "../secrets.ts";
import type { PipelineDefinition, StepContext, StepResult } from "../types.ts";
import { aggregateCompetitive } from "../competitive/aggregate.ts";
import { analysisProblems, analysisRequest, answerWithoutVendors, parseAnswer, repairRequest } from "../competitive/analysis.ts";
import { assembleReportData, mergeOwnedPosts, runConfig, type RunConfig } from "../competitive/nodes.ts";
import { loadReplaySnapshots, replaySources, type ReplayInput } from "../competitive/replay.ts";
import { buildPublicSources, loadPublicSources } from "../competitive/publicSources.ts";
import { clientFiguresFromStoredPosts } from "../../competitive/storedFigures.ts";
import { completedCompetitiveReport } from "../../competitive/reportWriter.ts";
import { withCompetitiveEvidenceLimits } from "../../competitive/reportEvidence.ts";
import { copyPictures, postsShown } from "../../competitive/reportPictures.ts";
import { callEnvFromDeno, callFunction, type CallResult } from "../../invoke.ts";
import { COMPETITIVE_REPORT_FEATURES } from "../reportFeatures.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export const COMPETITIVE_PIPELINE = "competitive_v1";
/** Fresh analyses asked for after a repaired answer still did not match its format. */
export const ANALYSIS_ROUNDS = 1;

/** A fresh analysis, once: its batch is submitted anew. After it, the run stops with what went wrong. */
function freshAnalysis(ctx: StepContext, problems: string[]): StepResult {
  const rounds = Number(ctx.state.analysis_rounds ?? 0);
  if (rounds < ANALYSIS_ROUNDS) {
    return { type: "next", step: "analysis", state: { ...ctx.state, analysis_rounds: rounds + 1, repair_error: null }, detail: { problems: problems.slice(0, 10), fresh_analysis: true } };
  }
  throw new Error(`The analysis did not match its format after a repair and a fresh analysis: ${problems.slice(0, 5).join("; ")}`);
}

/** The pipeline's outside services. Every source is the database now; the paying desk stands in for Claude in tests. */
export interface CompetitiveDeps {
  /** Copies the pictures of a written report's posts into storage (reportPictures.ts), through post-preview. */
  preview?: (body: unknown) => Promise<CallResult>;
}

const input = (ctx: StepContext) => (ctx.run.input ?? {}) as { request?: Any; replay?: ReplayInput; range?: { start: string; end: string } };
const requestOf = (ctx: StepContext): Any => input(ctx).request ?? {};
const cfgOf = (ctx: StepContext): RunConfig => runConfig(requestOf(ctx), new Date(ctx.run.started_at));

async function need<T = Any>(ctx: StepContext, key: string): Promise<T> {
  const value = await ctx.payloads.get<T>(key);
  if (value == null) throw new Error(`The run's ${key} is missing.`);
  return value;
}

/** A snapshot of the run, as n8n cached them through update-competitive-report: real in app mode, kept with the run in shadow. */
const snapshot = (ctx: StepContext, endpoint: string, landscapeId: Any, payload: Any) =>
  ctx.output.write(`snapshot.${endpoint}`, { landscape_id: landscapeId, payload });

const METRIC_PARTS = ["summary", "previous", "timeseries", "audience"] as const;

export function competitivePipeline(deps: CompetitiveDeps = {}): PipelineDefinition {
  return {
    name: COMPETITIVE_PIPELINE,
    kind: "competitive",
    modes: ["shadow", "app"],
    appCapable: true,
    secrets: [ANTHROPIC_API_KEY],
    // A report is asked for now: a wait holds the run no longer than the run
    // itself may take, and the dispatch that owns a real report makes it again
    // once the run stops.
    waitHorizon: (run) => runHoursHorizon(run),
    first: "start",
    steps: {
      async start(ctx) {
        if (input(ctx).replay) return { type: "next", step: "replay_sources", detail: { replay: input(ctx).replay!.report_id } };
        return { type: "next", step: "public_sources" };
      },

      async public_sources(ctx) {
        const cfg = cfgOf(ctx);
        const s = buildPublicSources(await loadPublicSources(ctx.db, cfg));
        const landscapeId = s.landscape.landscape_id;
        await ctx.payloads.put("landscape", s.landscape);
        await ctx.payloads.put("rivaliq.companies", s.companies);
        for (const part of METRIC_PARTS) await ctx.payloads.put(`rivaliq.metrics.${part}`, s.metrics[part === "previous" ? "previous" : part]);
        await ctx.payloads.put("rivaliq.socialposts", s.rival);
        await ctx.payloads.put("linkedin.merged", s.linkedin);
        await ctx.payloads.put("owned.collected", s.collected);
        const merged = mergeOwnedPosts(cfg, s.landscape, s.collected, s.linkedin);
        await ctx.payloads.put("posts.merged", merged);
        // The snapshots the RivalIQ steps write, so the writer's coverage rule holds and the report can be replayed.
        await snapshot(ctx, "status", landscapeId, { status: 1, ready: true, source: "public" });
        await snapshot(ctx, "companies", landscapeId, s.companies);
        await snapshot(ctx, "metrics", landscapeId, { summary: s.metrics.summary, summary_previous: s.metrics.previous, timeseries: s.metrics.timeseries, audience_snapshot: s.metrics.audience });
        await snapshot(ctx, "socialposts", landscapeId, merged);
        return { type: "next", step: "aggregate", state: { ...ctx.state, landscape_id: landscapeId }, detail: { companies: s.companies.companies.length, profiles_read: s.landscape.profiles_read, posts: merged.socialPosts.length } };
      },

      async replay_sources(ctx) {
        const replay = input(ctx).replay!;
        const cfg = cfgOf(ctx);
        const snaps = await loadReplaySnapshots(ctx.db, replay);
        const s = replaySources(cfg, requestOf(ctx), snaps, replay);
        await ctx.payloads.put("landscape", s.landscape);
        await ctx.payloads.put("rivaliq.companies", s.companies);
        await ctx.payloads.put("rivaliq.metrics.summary", s.metrics.summary ?? {});
        await ctx.payloads.put("rivaliq.metrics.previous", s.metrics.previous ?? {});
        await ctx.payloads.put("rivaliq.metrics.timeseries", s.metrics.timeseries ?? {});
        await ctx.payloads.put("rivaliq.metrics.audience", s.metrics.audience ?? {});
        await ctx.payloads.put("rivaliq.socialposts", s.rival);
        await ctx.payloads.put("linkedin.merged", s.linkedin);
        await ctx.payloads.put("owned.collected", s.collected);
        await ctx.payloads.put("posts.merged", s.merged);
        // The saved posts, for the client's figures as the app counts them now (storedFigures.ts).
        await ctx.payloads.put("replay.socialposts", snaps.socialposts);
        if (replay.reuse_analysis) {
          const { data: report, error } = await ctx.db.from("competitive_reports").select("report_data").eq("id", replay.report_id).maybeSingle();
          if (error || !report?.report_data?.ai_analysis) throw new Error("The real report's analysis could not be read.");
          await ctx.payloads.put("analysis.parsed", report.report_data.ai_analysis);
        }
        return { type: "next", step: "aggregate", state: { ...ctx.state, landscape_id: s.landscape.landscape_id }, detail: { attempt: replay.attempt_started_at, posts: s.merged.socialPosts.length, linkedin_posts: s.linkedin.linkedin_posts, owned: s.collected.coverage } };
      },

      async aggregate(ctx) {
        const [landscape, companiesResp, postsResp, metricsResp, metricsPrevResp, seriesResp, audienceResp] = await Promise.all([
          need(ctx, "landscape"), need(ctx, "rivaliq.companies"), need(ctx, "posts.merged"),
          need(ctx, "rivaliq.metrics.summary"), need(ctx, "rivaliq.metrics.previous"), need(ctx, "rivaliq.metrics.timeseries"), need(ctx, "rivaliq.metrics.audience"),
        ]);
        // Posting hours are counted in the client's own zone (clients.timezone).
        const cfg = cfgOf(ctx);
        if (!cfg.time_zone) {
          const { data: client, error } = await ctx.db.from("clients").select("timezone").eq("id", cfg.client_id).maybeSingle();
          if (error) throw new Error(`The client's time zone could not be read: ${error.message}`);
          if (client?.timezone) cfg.time_zone = String(client.timezone);
        }
        let aggregates = aggregateCompetitive({ cfg, landscape, companiesResp, postsResp, metricsResp, metricsPrevResp, seriesResp, audienceResp, body: requestOf(ctx) });
        const replay = input(ctx).replay;
        if (replay) {
          // Saved Sprout figures counted under earlier rules are counted again from the saved posts, as the app does for stored reports.
          const counted = clientFiguresFromStoredPosts({ period: aggregates.period, aggregates }, await need(ctx, "replay.socialposts"));
          aggregates = counted.report_data.aggregates;
        }
        await ctx.payloads.put("aggregates", aggregates);
        const next = replay?.reuse_analysis ? "assemble" : "analysis";
        return { type: "next", step: next, detail: { companies: aggregates.companies?.length ?? 0, posts: aggregates.total_posts_analyzed, metrics_available: aggregates.metrics_available } };
      },

      analysis: claudeBatchStep({
        async build(ctx) {
          return { body: analysisRequest(await need(ctx, "aggregates"), requestOf(ctx).team_preferences) };
        },
        feature: COMPETITIVE_REPORT_FEATURES.analysis,
        saveAs: "analysis.answer",
        next: "parse",
      }),

      async parse(ctx) {
        const answer = await need<{ text: string; stop_reason: string }>(ctx, "analysis.answer");
        // QA 22 Nov 2026: an answer cut off at its length limit, or declined, is no
        // answer (anthropicReply.ts replyStopped); sent to the format repair, half an
        // analysis could come back as a whole report. A fresh analysis is asked for.
        const stopped = replyStopped({ stopReason: answer.stop_reason });
        if (stopped) return freshAnalysis(ctx, [`The analysis was ${stopped === "cut_off" ? "cut off at its length limit" : stopped}.`]);
        const parsed = parseAnswer(answer.text);
        const problems = "value" in parsed ? analysisProblems(parsed.value) : [parsed.error];
        if (!problems.length && "value" in parsed) {
          await ctx.payloads.put("analysis.parsed", answerWithoutVendors(parsed.value, await need(ctx, "aggregates")));
          return { type: "next", step: "assemble", detail: { stop_reason: answer.stop_reason } };
        }
        return { type: "next", step: "repair", state: { ...ctx.state, repair_error: problems.join("; ").slice(0, 4000) }, detail: { stop_reason: answer.stop_reason, problems: problems.slice(0, 10) } };
      },

      repair: claudeBatchStep({
        async build(ctx) {
          const answer = await need<{ text: string }>(ctx, "analysis.answer");
          return { body: repairRequest(answer.text, String(ctx.state.repair_error ?? "")) };
        },
        feature: COMPETITIVE_REPORT_FEATURES.repair,
        saveAs: "analysis.repaired",
        next: "parse_repair",
      }),

      async parse_repair(ctx) {
        const answer = await need<{ text: string; stop_reason: string }>(ctx, "analysis.repaired");
        const stopped = replyStopped({ stopReason: answer.stop_reason });
        const parsed = parseAnswer(stopped ? "" : answer.text);
        const problems = stopped ? [`The repair was ${stopped === "cut_off" ? "cut off at its length limit" : stopped}.`] : "value" in parsed ? analysisProblems(parsed.value) : [parsed.error];
        if (!problems.length && "value" in parsed) {
          await ctx.payloads.put("analysis.parsed", answerWithoutVendors(parsed.value, await need(ctx, "aggregates")));
          return { type: "next", step: "assemble", detail: { repaired: true } };
        }
        return freshAnalysis(ctx, problems);
      },

      async assemble(ctx) {
        const cfg = cfgOf(ctx);
        const [landscape, aggregates, analysis, rival] = await Promise.all([need(ctx, "landscape"), need(ctx, "aggregates"), need(ctx, "analysis.parsed"), need(ctx, "rivaliq.socialposts")]);
        const assembled = assembleReportData({ landscape, aggregates, pages: Number(rival.pages) || 0, analysis, startedAt: cfg.started_at, now: ctx.now() });
        await ctx.payloads.put("report", assembled);
        return { type: "next", step: "write", detail: { duration_minutes: assembled.duration_minutes } };
      },

      async write(ctx) {
        const assembled = await need<{ report_data: Any; duration_minutes: number }>(ctx, "report");
        if (ctx.run.mode === "app") {
          // Mark Report Complete: the writer update-competitive-report uses (writers.ts).
          await ctx.output.write("report", { status: "complete", report_data: assembled.report_data, duration_minutes: assembled.duration_minutes });
          const pictures = postsShown(assembled.report_data);
          await copyPictures(pictures, deps.preview ?? ((body) => callFunction("post-preview", body, callEnvFromDeno())));
          return { type: "done", detail: { wrote: "competitive_reports", pictures: pictures.length } };
        }
        // As the writer would store it: the evidence limits, the coverage notes, the quality check.
        const posts = await need(ctx, "posts.merged");
        const stored = completedCompetitiveReport(withCompetitiveEvidenceLimits(assembled.report_data), posts);
        await ctx.output.write("report", stored.report_data);
        return { type: "done", detail: { wrote: "shadow_competitive_reports", would_be: stored.status } };
      },
    },
  };
}
