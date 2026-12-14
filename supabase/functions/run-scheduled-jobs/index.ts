// The scheduled-jobs worker. Design: docs/superpowers/specs/2026-10-06-scheduled-report-queue-design.md
//
// POST {}                      the per-minute tick (pg_cron job scheduled-jobs-worker):
//                              sweep abandoned runs, then lease and run due jobs.
// POST {"mode":"status"}       the daily repair sweep: puts back in the queue work whose
//                              worker stopped, adds due work that was never queued, and
//                              runs the worker when work is overdue. Always 200, with what
//                              it did and what it saw (failed and blocked jobs included,
//                              for developers to read); it alerts nobody.
// POST {"mode":"dry_run"}      what the next enqueue would add, and every due dispatch
//                              built against live data with no writes and no requests.
//                              "at" (ISO) previews a later tick, such as tomorrow's.
//
// Authenticated with the operational secret (X-Socialytics-Secret or X-Cron-Secret).
//
// A report dispatch still not made a day after its first try posts one
// message to #ai-products-issues through the SLACK_ISSUES_WEBHOOK_URL secret
// (run-scheduled-jobs/alerts/slack.ts), and one more when that report is made.
// POST {"mode":"alert_test"}  posts one fixed message to that channel, to
//                              check the webhook once the secret is added;
//                              answers {"posted": true|false}, nothing else.
//
// Report insights (_shared/reports/insights.ts): a report_insights job words
// one finished report's facts, queued when its report_text job ends, done
// or failed.
//
// In-app report pipelines (_shared/pipelines): each tick also runs due
// report_pipeline steps in a lane of their own (worker.ts), and the daily
// sweep removes expired pipeline payloads and old pipeline runs.
//
// Seasonal moments (run-scheduled-jobs/calendar/runMoments.ts): moments_list lists a
// country's dated moments, week_moments judges one client's week before its
// plan, and moment_feedback teaches the memory from a removed seasonal post.
//
// Client notes (run-scheduled-jobs/notes/run.ts): a notes_read job reads one part of a
// client's waiting notes per run; the daily sweep queues one for a client
// whose notes wait with no job on its way (client_notes_queue_waiting).
//
// Strategy decks (run-scheduled-jobs/strategy/deckJob.ts): a strategy_deck job makes one
// Google Slides deck of a client's strategy. The daily sweep also uses the
// Google sign-in once a week, since Google drops one unused for six months.
//
// POST {"mode":"replay_competitive","report_id":"<id>"[,"reuse_analysis":true]}
//                              starts a shadow run of the in-app competitive
//                              pipeline for a past report, from its saved
//                              RivalIQ answers only (no RivalIQ, Apify or
//                              Sprout call; with reuse_analysis no Claude
//                              call either). Its steps run on the next ticks.
// POST {"mode":"replay_social","report_id":"<id>"|"run_id":"<id>"[,"reuse_analysis":true]}
//                              starts a shadow run of the in-app social
//                              pipeline made again from the provider answers
//                              an earlier in-app run of that report kept (no
//                              Sprout, Apify or Gamma call; with
//                              reuse_analysis no Claude call either).
// POST {"mode":"shadow_now","kind":"competitive"|"social","report_id":"<id>"}
//                              starts a live shadow of a past report: the
//                              in-app pipeline made again now with every
//                              provider called, written only to shadow
//                              tables; paid, so only for a client on shadow.
// POST {"mode":"trends_now","client_id":"<id>"}
//                              this week's industry trends for one client now
//                              (trends_v1, app mode; paid: Apify and Claude).
// POST {"mode":"trends_recollect"[,"client_id":"<id>"]}
//                              this week's trends again for each client whose week the
//                              code before this release saved partial with nothing back
//                              (every watched platform failed, no kept post, no theme);
//                              paid, never scheduled; remove after 16 Nov 2026.
//
// A trend week saved without a source (partial) has that source collected
// again by the tick itself (trends.ts queueSourceRecollects, every 5 minutes):
// no mode starts it and nothing switches it on. Up to 6 tries a week, spaced
// 10 minutes, an hour, six hours, then a day apart; never for a week that is
// done or over, and never a third time for a source that refused the request
// or the account twice running. Each try is a trend_refresh job whose result
// names the failed sources, what each last answered and the kind of fault
// (request, credentials or transient). A source that used every try or was
// refused twice, and a week whose run waits for the collecting account, end
// their job failed, so the daily sweep (mode status) lists them. No message
// is posted anywhere.
//
// POST {"mode":"replay_trends","run_id":"<id>"}
//                              a trends run's week again from its kept source
//                              answers (no Apify call; Claude is asked again).
// POST {"mode":"sprout_onboarding_dry_run"[,"left":["<brand key>",...]]}
//                              what the weekly Sprout onboarding would do now
//                              (sproutOnboarding.ts): every Sprout brand (one
//                              per Sprout group) with its group, each profile's
//                              group ids, its decision, the reason and the
//                              website search, read from live Sprout and sites,
//                              writing nothing.
//                              Brands its time did not reach come back as
//                              "left"; send them as "left" to look at those.
// POST {"mode":"onboarding_fields_check","client_id":"<id>"}
//                              which fields the social read needs Sprout
//                              returns for one client (fieldsCheck.ts): the
//                              posts' profile pictures, the follower countries
//                              and cities, a local profile's address, read
//                              from Sprout's documented endpoints, writing
//                              nothing; no model, Apify or Firecrawl call.
// POST {"mode":"platform_sizes_dry_run"}
//                              what the weekly platform_sizes job would do now
//                              (run-scheduled-jobs/design/platformSizeRefresh.ts): the
//                              sizes guide fetched and read, each size row's
//                              outcome, writing nothing. One model call.
// POST {"mode":"compare_pipeline","run_id":"<id>"}
//                              a finished shadow run next to the real result
//                              it shadows (compareResults; for a report, the
//                              figures a screen shows first), as JSON and as
//                              plain lines.

import { createClient } from "../_shared/supabase.ts";
import { secretEquals } from "../_shared/auth/secretEquals.ts";
import { buildCompetitivePayload, buildSocialPayload } from "../_shared/reports/payloads.ts";
import { closeAbandonedRuns } from "./reports/schedule.ts";
import { noteSchedulesTracking } from "./lifecycle/trackingNote.ts";
import { makePoster, runDispatch, type DispatchDeps } from "./dispatch.ts";
import { alertTest, ISSUES_WEBHOOK_ENV, postIssue } from "./alerts/slack.ts";
import { bindRefreshFeed, runFeedJob } from "./feed.ts";
import { runVoiceProfile, runWeekPlan, runWeekRevise } from "../_shared/calendar/runWeek.ts";
import { runMomentFeedback, runMomentsList, runWeekMoments } from "./calendar/runMoments.ts";
import { runLifecycle, runLifecycleStep, type LifecycleJob } from "../_shared/lifecycle/run.ts";
import { isStrategyOnly } from "../_shared/sprout/strategyOnly.ts";
import { skipTlOnly } from "./tlOnly.ts";
import { skipSatellite } from "./satellite.ts";
import { LEASE_SECONDS, PIPELINE_CONCURRENCY, PRESSED_CONCURRENCY, repairsFor, summarize, workerTick, type TickResult } from "./worker.ts";
import { readEngine } from "./pipelines/engine.ts";
import { REGISTRY } from "../_shared/pipelines/registry.ts";
import { runPipelineJob, type RunnerDeps } from "../_shared/pipelines/runner.ts";
import { startReportPipeline } from "./pipelines/shadow.ts";
import { compareCompetitiveRun, startCompetitiveReplay, startCompetitiveShadow } from "./pipelines/competitive/harness.ts";
import { COMPETITIVE_PIPELINE } from "../_shared/pipelines/definitions/competitive.ts";
import { SOCIAL_PIPELINE } from "../_shared/pipelines/definitions/social.ts";
import { compareSocialRun, startSocialReplay, startSocialShadow } from "./pipelines/social/harness.ts";
import { compareResults, formatComparison } from "./pipelines/compare.ts";
import { appRunView, expirePayloads, loadShadowPair, makePayloadStore, makeRunStore, makeStepLog, makeStepServices } from "../_shared/pipelines/store.ts";
import { directKey, runClaudeDirect } from "../_shared/pipelines/claudeDirect.ts";
import { publicReadsReady } from "../_shared/competitive/publicFeed.ts";
import { makeDispatchStore, makeJobStore } from "./store.ts";
import { sentSweepDue, settleSentPosts } from "./sentPosts.ts";
import { listRecentPosts } from "../_shared/sprout/posts.ts";
import { filterCheckRequest, queueSourceRecollects, recollectEmptyWeeks, recollectSweepDue, runTrendJob, startTrendReplay, startTrendWeek } from "./trends.ts";
import { liveOnboardingDeps, runSproutOnboardingJob, sproutOnboarding } from "./sproutOnboarding.ts";
import { onboardingFieldsCheck } from "./fieldsCheck.ts";
import type { ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { runReportText, sonnetCompletion } from "./reports/correctText.ts";
import { runReportInsights } from "../_shared/reports/insights.ts";
import { repairStoredReports } from "./reports/repairStored.ts";
import { recountOrganicReports } from "./reports/recountOrganic.ts";
import { deckStore, queueReportDeck, runReportDeck, staleReportDecks } from "./reports/rebuildDeck.ts";
import { readShownInsights } from "../_shared/reports/shownFields.ts";
import { gammaClient } from "../_shared/pipelines/social/providers.ts";
import { SOCIAL_REPORT_FEATURES } from "../_shared/pipelines/reportFeatures.ts";
import { anthropicMessages } from "../_shared/anthropic.ts";
import { costCtx, hasKey } from "../_shared/paid/index.ts";
import type { CostContext } from "../_shared/cost/context.ts";
import { callEnvFromDeno, callFunction } from "../_shared/invoke.ts";
import type { JobOutcome } from "../_shared/scheduled-jobs/types.ts";

/** A scheduled job's paid calls: its client, the job as the execution, the schedule as the one who asked. */
const jobCost = (job: ScheduledJob, feature: string): CostContext => costCtx({ clientId: job.client_id, feature, actor: "schedule", executionId: job.id });
import { runNotesRead } from "./notes/run.ts";
import { closeAbandonedAll, closeStalledDecks, runStrategyDeck } from "./strategy/deckJob.ts";
import { googleConfig, keepAlive } from "../_shared/google/oauth.ts";
import { liveSizeDeps, platformSizesDryRun, runPlatformSizes } from "./design/platformSizeRefresh.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-socialytics-secret, x-cron-secret",
};

const JOB_LABELS: Partial<Record<ScheduledJob["kind"], string>> = {
  report_text: "report figures and text",
  report_insights: "report insights",
  report_deck: "report deck",
  feed_refresh: "feed refresh",
  week_plan: "week plan",
  week_revise: "week revision",
  voice_profile: "voice profile",
  lifecycle: "client lifecycle",
  lifecycle_step: "client lifecycle step",
  report_pipeline: "report pipeline step",
  trend_refresh: "industry trends",
  sprout_onboarding: "Sprout onboarding",
  notes_read: "client notes",
  moments_list: "dated moments list",
  week_moments: "week's dated moments",
  moment_feedback: "removed seasonal post",
  strategy_deck: "strategy deck",
  platform_sizes: "platform upload sizes",
  social_read: "public profile read",
  tl_read: "thought leadership LinkedIn read",
  tl_learn: "thought leadership voice and topics",
  tl_proof: "thought leadership proof library",
  tl_plan: "thought leadership plan",
  tl_draft: "thought leadership draft",
  tl_image: "thought leadership image",
  tl_pref: "thought leadership preferences",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const secret = Deno.env.get("SOCIALYTICS_N8N_SECRET");
  if (!secret) return json({ error: "not configured" }, 500);
  const presented = req.headers.get("x-socialytics-secret") ?? req.headers.get("x-cron-secret");
  if (!(await secretEquals(presented, secret))) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const mode = typeof body?.mode === "string" ? body.mode : "tick";
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jobs = makeJobStore(db);
    const store = makeDispatchStore(db);
    const post = makePoster(secret);
    const env = (name: string) => Deno.env.get(name);
    // A dry run may preview a later tick; nothing else ever moves the clock.
    const at = mode === "dry_run" && typeof body.at === "string" && !Number.isNaN(Date.parse(body.at)) ? new Date(body.at) : null;
    const dispatchDeps = (job: ScheduledJob, dryRun: boolean): DispatchDeps => ({
      store,
      now: () => (dryRun && at ? at : new Date()),
      post,
      // deno-lint-ignore no-explicit-any
      buildSocialPayload: (a) => buildSocialPayload({ supabase: db, ...a } as any),
      // deno-lint-ignore no-explicit-any
      buildCompetitivePayload: (a) => buildCompetitivePayload({ supabase: db, ...a } as any),
      saveJob: (patch) => (dryRun ? Promise.resolve() : jobs.saveJob(job.id, patch)),
      dryRun,
      // The engine switch (report_engines). With every switch on n8n, nothing above changes.
      engine: (kind, clientId) => readEngine(db, kind, clientId, { registry: REGISTRY, env }),
      startPipeline: (a) => startReportPipeline(db, a),
      pipelineRun: (reportId) => appRunView(db, reportId),
      // A report still not made a day after its first try: one message to #ai-products-issues.
      // Without the webhook secret nothing is posted, and the report keeps running again.
      alert: (text) => postIssue(Deno.env.get(ISSUES_WEBHOOK_ENV), text),
      // A strategy-only client (no active account in Sprout) gets no monthly social report: that dispatch ends before anything is made (dispatch.ts).
      strategyOnly: (clientId) => isStrategyOnly(db, clientId),
      // Every set is reported from the public profile reads, once they are ready (publicReadsReady).
      profilesRead: (clientId) => publicReadsReady(db, clientId),
    });
    const pipelineDeps: RunnerDeps = {
      now: () => new Date(),
      registry: REGISTRY,
      runs: makeRunStore(db),
      log: makeStepLog(db),
      services: makeStepServices(db, env),
    };
    const refreshFeed = bindRefreshFeed(db);

    // One worker pass: lease and run due jobs (the per-minute tick, and the sweep's repair).
    // First, any "needs tracking" note left on a competitive schedule from the RivalIQ days is cleared
    // (trackingNote.ts): one small read, never an error.
    const tick = async (): Promise<TickResult> => {
      await noteSchedulesTracking(db);
      return runQueue();
    };
    // What runs one leased job, for the main loop and the pressed lane alike.
    const runJob = skipTlOnly(db, skipSatellite(db, (job: ScheduledJob): Promise<JobOutcome> => {
        switch (job.kind) {
          // One stored report's figures and text (run-scheduled-jobs/reports/correctText.ts).
          case "report_text": return runReportText(db, job, {
            now: () => new Date(),
            complete: async (system, message) => {
              if (!(await hasKey("anthropic"))) throw new Error("ANTHROPIC_API_KEY is not configured.");
              return sonnetCompletion(jobCost(job, "report.text_correct"))(system, message);
            },
          });
          // One finished report's insights from its figures (_shared/reports/insights.ts).
          case "report_insights": return runReportInsights(db, job, {
            now: () => new Date(),
            complete: async (body) => {
              if (!(await hasKey("anthropic"))) throw new Error("ANTHROPIC_API_KEY is not configured.");
              return anthropicMessages({ cost: jobCost(job, "report.insights"), body });
            },
          }).then(async (outcome) => {
            // The last step of a monthly report's corrections: its deck follows what it now shows (reports/rebuildDeck.ts).
            if (outcome.status !== "queued" && job.payload?.table === "reports" && job.payload?.report_id) await queueReportDeck(db, String(job.payload.report_id));
            return outcome;
          });
          // One monthly report's deck made again when what it shows changed (run-scheduled-jobs/reports/rebuildDeck.ts).
          case "report_deck": return runReportDeck(job, {
            now: () => new Date(),
            ...deckStore(db),
            readInsights: (id) => readShownInsights(db, "reports", id),
            gamma: gammaClient({ cost: jobCost(job, SOCIAL_REPORT_FEATURES.deck) }),
          });
          case "dispatch": return runDispatch(job, dispatchDeps(job, false));
          case "feed_refresh": return runFeedJob(job, { now: () => new Date(), refreshFeed });
          case "week_plan": return runWeekPlan(db, job);
          case "week_revise": return runWeekRevise(db, job);
          case "voice_profile": return runVoiceProfile(db, job);
          case "moments_list": return runMomentsList(db, job);
          case "week_moments": return runWeekMoments(db, job);
          case "moment_feedback": return runMomentFeedback(db, job);
          case "lifecycle": return runLifecycle(db, job as unknown as LifecycleJob);
          case "lifecycle_step": return runLifecycleStep(db, job as unknown as LifecycleJob);
          case "report_pipeline": return runPipelineJob(job, pipelineDeps);
          // The week's collection, or a failed source of it collected again (payload.recollect).
          case "trend_refresh": return runTrendJob(db, job);
          case "sprout_onboarding": return runSproutOnboardingJob(db, job, liveOnboardingDeps());
          // The file parsers load only for a notes job that needs them, so the worker boots without them.
          case "notes_read": return runNotesRead(db, job, { parsers: () => import("../_shared/notes/parsers.ts").then((m) => m.PARSERS) });
          // The renderer and fonts load only for a deck job.
          case "strategy_deck": return import("./strategy/deckLive.ts").then((m) => runStrategyDeck(db, job, m.liveDeckDeps(env)));
          // The weekly read of the image sizes guide into platform_sizes (run-scheduled-jobs/design/platformSizeRefresh.ts).
          case "platform_sizes": return runPlatformSizes(db, job, liveSizeDeps(env));
          // One public profile read of the own competitor analysis, run by its own function (social-read/readJob.ts).
          case "social_read": return runElsewhere("social-read", job);
          // Thought leadership: each kind runs one stage in the jobs function (thought-leadership-jobs/index.ts).
          case "tl_read": return runElsewhere("thought-leadership-jobs", job);
          case "tl_learn": return runElsewhere("thought-leadership-jobs", job);
          case "tl_proof": return runElsewhere("thought-leadership-jobs", job);
          case "tl_plan": return runElsewhere("thought-leadership-jobs", job);
          case "tl_draft": return runElsewhere("thought-leadership-jobs", job);
          case "tl_image": return runElsewhere("thought-leadership-jobs", job);
          case "tl_pref": return runElsewhere("thought-leadership-jobs", job);
          // Satellite sites: the brand setup and the week's designs run in their own function (satellite/index.ts).
          case "satellite_setup": return runElsewhere("satellite", job);
          case "satellite_pack": return runElsewhere("satellite", job);
          default: return Promise.resolve({ status: "failed" as const, reason: `Unknown job kind ${(job as ScheduledJob).kind}` });
        }
      }));
    const runQueue = (): Promise<TickResult> => workerTick({
      now: () => new Date(),
      lease: () => jobs.lease(LEASE_SECONDS),
      run: runJob,
      finish: (job, outcome) => jobs.finish(job, outcome),
      // Reports that stopped, and decks whose worker died (each kept from stopping the other).
      closeAbandoned: () => closeAbandonedAll({
        reports: () => closeAbandonedRuns(db, new Date(), false),
        decks: () => closeStalledDecks(db, new Date()),
      }),
      releaseReady: () => jobs.releaseReady(),
      // Trend weeks short of a source: a job for each whose next try has come.
      recollectTrends: () => (recollectSweepDue(new Date()) ? queueSourceRecollects(db, new Date()) : Promise.resolve([])),
      // Posts sent to Sprout, marked published once the profile published them (P61-03).
      settleSentPosts: (tickStart) => (sentSweepDue(tickStart)
        ? settleSentPosts(db, { now: () => new Date(), listPosts: (ids, o) => listRecentPosts(ids, o) })
          // One line each sweep, so what it found can be read from the logs.
          .then((r) => console.log(`[sent posts] checked ${r.checked}, published ${r.published.length}${r.published.length ? ` (${r.published.join(", ")})` : ""}, skipped ${r.skipped.length}`))
        : Promise.resolve(null)),
      pipelines: {
        lease: () => jobs.leasePipelines(LEASE_SECONDS, PIPELINE_CONCURRENCY),
        run: skipTlOnly(db, skipSatellite(db, (job) => runPipelineJob(job, pipelineDeps))),
        finish: (job, outcome) => jobs.finish(job, outcome),
      },
      // A plan, draft or image someone pressed a button for (scheduled_jobs_lease_pressed).
      pressed: {
        lease: () => jobs.leasePressed(LEASE_SECONDS, PRESSED_CONCURRENCY),
        run: runJob,
        finish: (job, outcome) => jobs.finish(job, outcome),
      },
    });

    if (mode === "status") {
      const now = new Date();
      // Each repair is tried on its own, and none of them can turn the answer into an error.
      const notes: string[] = [];
      const attempt = async <T>(what: string, work: () => Promise<T>, fallback: T): Promise<T> => {
        try {
          return await work();
        } catch (e) {
          const note = `${what}: ${e instanceof Error ? e.message : String(e)}`;
          console.warn("[run-scheduled-jobs] sweep", note);
          notes.push(note);
          return fallback;
        }
      };
      const summary = summarize(await attempt("read the jobs", () => jobs.statusRows(now), []), now, await attempt("read due schedules", () => jobs.gaps(now), []));
      const repairs = repairsFor(summary);
      const requeued = repairs.requeue.length ? await attempt("put stopped jobs back in the queue", () => jobs.requeue(repairs.requeue, now), 0) : 0;
      const enqueued = repairs.enqueue ? await attempt("queue due work", async () => (await jobs.enqueue(false)).enqueued.length, 0) : 0;
      // Client notes still waiting to be read with no job on their way.
      const notesQueued = await attempt("queue client notes waiting to be read", async () => {
        const { data, error } = await db.rpc("client_notes_queue_waiting");
        if (error) throw new Error(error.message);
        return Number(data) || 0;
      }, 0);
      // The Google sign-in strategy decks are made with, used once a week so Google keeps it.
      const googleKept = await attempt("keep the Google sign-in in use", () => keepAlive(db, googleConfig(env), now), false);
      const ran = repairs.work || requeued || enqueued || notesQueued ? await attempt("run the queue", async () => (await tick()).results, [] as TickResult["results"]) : [];
      // In-between pipeline data past its keep date, then pipeline runs past theirs.
      const payloadsExpired = await attempt("expire pipeline payloads", () => expirePayloads(db, now), 0);
      const pipelineRetention = await attempt("expire pipeline runs", async () => {
        const { data, error } = await db.rpc("report_pipeline_retention", { p_now: now.toISOString() });
        if (error) throw new Error(error.message);
        return data as Record<string, number> | null;
      }, null);
      // The rows carry the client's name and the schedule's kind (embedded by statusRows) so the answer reads plainly.
      type Named = ScheduledJob & { clients?: { name?: string } | null; report_schedules?: { report_kind?: string } | null };
      const brief = (rows: ScheduledJob[]) => (rows as Named[]).map((r) => ({
        id: r.id, client: r.clients?.name ?? r.client_id, job: JOB_LABELS[r.kind] ?? (r.kind === "dispatch" ? (r.report_schedules?.report_kind ? `${r.report_schedules.report_kind} dispatch` : `manual ${String(r.payload?.kind ?? "report")} run`) : r.kind),
        status: r.status, reason: r.reason, attempts: r.attempts,
      }));
      return json({
        at: now.toISOString(), counts: summary.counts,
        repaired: { requeued, enqueued, notes_queued: notesQueued, google_kept: googleKept, ran },
        pipelines: { payloads_expired: payloadsExpired, retention: pipelineRetention },
        failed: brief(summary.failed), blocked: brief(summary.blocked), stuck: brief(summary.stuck), overdue: brief(summary.overdue),
        unscheduled: summary.unscheduled.map((g) => ({ client: g.client_name ?? g.client_id, job: `${g.report_kind} dispatch`, reason: `due ${g.next_run_at} and never queued` })),
        notes,
      });
    }

    // POST {"mode":"alert_test"}: one fixed message to #ai-products-issues; the
    // answer never carries the webhook or Slack's reply.
    if (mode === "alert_test") return json(await alertTest(Deno.env.get(ISSUES_WEBHOOK_ENV)));

    if (mode === "replay_competitive") {
      const reportId = typeof body.report_id === "string" ? body.report_id : "";
      if (!reportId) return json({ error: "report_id is required" }, 400);
      const pipeline = REGISTRY.get(COMPETITIVE_PIPELINE);
      if (!pipeline) return json({ error: `${COMPETITIVE_PIPELINE} is not in this deployment` }, 500);
      try {
        return json(await startCompetitiveReplay(db, pipeline, reportId, { reuseAnalysis: body.reuse_analysis === true }));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    if (mode === "replay_social") {
      const reportId = typeof body.report_id === "string" ? body.report_id : undefined;
      const runId = typeof body.run_id === "string" ? body.run_id : undefined;
      if (!reportId && !runId) return json({ error: "report_id or run_id is required" }, 400);
      const pipeline = REGISTRY.get(SOCIAL_PIPELINE);
      if (!pipeline) return json({ error: `${SOCIAL_PIPELINE} is not in this deployment` }, 500);
      try {
        return json(await startSocialReplay(db, pipeline, { reportId, runId, reuseAnalysis: body.reuse_analysis === true }));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    // POST {"mode":"repair_stored_reports"[,"apply":true][,"reword":true][,"report_ids":["<id>"]][,"after":"<created_at>"][,"limit":40]}:
    // stored social reports brought in line with REPORTS-20 (counts below zero
    // floored from the report's own figures, with the changes that follow) and
    // REPORTS-21 (American spelling by word map). Never runs on its own and
    // calls no provider or model; without "apply": true nothing is written and
    // every change is listed. One request checks at most "limit" reports and
    // returns next_after: pass it as "after" to continue. "reword": true (with
    // "apply") queues the report_text job, one Sonnet call, for each repaired
    // report whose text quotes a changed figure, and says per report whether it
    // was queued; a dry run lists those sentences first (run-scheduled-jobs/reports/repairStored.ts).
    if (mode === "repair_stored_reports") {
      const reportIds = Array.isArray(body.report_ids) ? body.report_ids.map(String) : undefined;
      const after = typeof body.after === "string" && body.after ? body.after : undefined;
      const limit = typeof body.limit === "number" && body.limit > 0 ? body.limit : undefined;
      try {
        return json(await repairStoredReports(db, { apply: body.apply === true, reword: body.reword === true, reportIds, after, limit }));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    // POST {"mode":"recount_organic_reports"[,"apply":true][,"reword":true][,"report_ids":["<id>"]][,"after":"<created_at>"][,"limit":20]}:
    // stored social reports counted again as a report counts its period since 10 Dec 2026 (QA, BetterBee): the organic
    // figures of the posts published in it, read again from Sprout for the report's own period and pages. Never runs
    // on its own and calls no paid provider or model; without "apply": true nothing is written and every change is
    // listed. "reword": true (with "apply") queues the report_text job, one Sonnet call, for each recounted report whose
    // text quotes a changed figure (run-scheduled-jobs/reports/recountOrganic.ts). "fill": "top_posts_by_impressions"
    // instead adds only the per-network top posts by impressions to reports stored without them (no figure, no text).
    if (mode === "recount_organic_reports") {
      const reportIds = Array.isArray(body.report_ids) ? body.report_ids.map(String) : undefined;
      const after = typeof body.after === "string" && body.after ? body.after : undefined;
      const limit = typeof body.limit === "number" && body.limit > 0 ? body.limit : undefined;
      try {
        const fill = body.fill === "top_posts_by_impressions" ? "top_posts_by_impressions" as const : undefined;
        return json(await recountOrganicReports(db, { fill, apply: body.apply === true, reword: body.reword === true, reportIds, after, limit }));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    // POST {"mode":"rebuild_report_decks"[,"apply":true][,"report_ids":["<id>"]][,"limit":500]}: the finished monthly
    // reports whose deck no longer says what the report shows (QA 10 Dec 2026). Without "apply" nothing is queued;
    // with it a report_deck job (one Gamma generation) is queued for each (run-scheduled-jobs/reports/rebuildDeck.ts).
    if (mode === "rebuild_report_decks") {
      const reportIds = Array.isArray(body.report_ids) ? body.report_ids.map(String) : undefined;
      const limit = typeof body.limit === "number" && body.limit > 0 ? body.limit : undefined;
      try {
        return json(await staleReportDecks(db, { apply: body.apply === true, reportIds, limit, readInsights: (id) => readShownInsights(db, "reports", id) }));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    if (mode === "shadow_now") {
      const reportId = typeof body.report_id === "string" ? body.report_id : "";
      const kind = body.kind === "competitive" || body.kind === "social" ? body.kind : null;
      if (!reportId || !kind) return json({ error: "kind (competitive or social) and report_id are required" }, 400);
      const name = kind === "competitive" ? COMPETITIVE_PIPELINE : SOCIAL_PIPELINE;
      const pipeline = REGISTRY.get(name);
      if (!pipeline) return json({ error: `${name} is not in this deployment` }, 500);
      try {
        return json(kind === "competitive" ? await startCompetitiveShadow(db, pipeline, reportId) : await startSocialShadow(db, pipeline, reportId));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    // POST {"mode":"trends_now","client_id":"<id>"}: this week's trends for one
    // client now (the trial), as another run that writes the week again.
    if (mode === "trends_now") {
      const clientId = typeof body.client_id === "string" ? body.client_id : "";
      if (!clientId) return json({ error: "client_id is required" }, 400);
      return json(await startTrendWeek(db, clientId, new Date(), { suffix: `now-${Date.now()}` }));
    }

    // POST {"mode":"trends_recollect"[,"client_id":"<id>"]}: a week that brought
    // nothing back, collected again (paid: Apify and Claude, once per client).
    if (mode === "trends_recollect") {
      const clientId = typeof body.client_id === "string" && body.client_id ? body.client_id : undefined;
      return json({ weeks: await recollectEmptyWeeks(db, new Date(), clientId) });
    }

    // POST {"mode":"replay_trends","run_id":"<id>"}: the run's week again from
    // its kept source answers, with no scraping (for tuning the filter).
    if (mode === "replay_trends") {
      const runId = typeof body.run_id === "string" ? body.run_id : "";
      if (!runId) return json({ error: "run_id is required" }, 400);
      const replay = await startTrendReplay(db, runId, new Date());
      return json(replay, "skipped" in replay ? 400 : 200);
    }

    // QA, POST {"mode":"trend_refresh_now","client_id":"<id>"}: what the weekly
    // trend_refresh job does for one client, now (a week whose run stopped
    // starts again), before the weekly job is switched on.
    if (mode === "trend_refresh_now") {
      const clientId = typeof body.client_id === "string" ? body.client_id : "";
      if (!clientId) return json({ error: "client_id is required" }, 400);
      return json(await runTrendJob(db, { id: `harness-${Date.now()}`, kind: "trend_refresh", client_id: clientId, attempts: 1 } as unknown as ScheduledJob));
    }

    // QA, POST {"mode":"trends_filter_check","run_id":"<trends run>","save_as":"qa_...","posts":[...]}:
    // posts picked by hand through the filter as that run sent its own
    // (filterCheckRequest). Answers 202 at once; Claude's answer is kept on the
    // run as "<save_as>.direct" (or "<save_as>.direct_failed"), read with run_payload.
    if (mode === "trends_filter_check") {
      const runId = typeof body.run_id === "string" ? body.run_id : "";
      const saveAs = typeof body.save_as === "string" && /^qa_[a-z0-9_]{1,60}$/i.test(body.save_as) ? body.save_as : "";
      if (!runId || !saveAs) return json({ error: "run_id and save_as (qa_ and a plain name) are required" }, 400);
      const { data: run } = await db.from("report_pipeline_runs").select("kind, client_id").eq("id", runId).maybeSingle();
      if (run?.kind !== "trends") return json({ error: "No trends run has that id." }, 404);
      if (!(await hasKey("anthropic"))) return json({ error: "ANTHROPIC_API_KEY is not set" }, 503);
      // A QA check, so its spend is development & QA; still the run's client and the run.
      const cost = costCtx({ clientId: run.client_id ?? null, feature: "trends.filter_check", actor: "user", executionId: runId, qa: true });
      const payloads = makePayloadStore(db, runId);
      const built = await filterCheckRequest(payloads, body.posts);
      if ("error" in built) return json(built, 400);
      const work = runClaudeDirect(payloads, { cost, body: built.body, saveAs, start: 1 });
      // deno-lint-ignore no-explicit-any
      const runtime = (globalThis as any).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(work);
      else await work;
      return json({ accepted: true, run_id: runId, posts: body.posts.length, answer_key: directKey(saveAs) }, 202);
    }

    // POST {"mode":"run_payload","run_id":"<id>","key":"plan"}: one thing a
    // pipeline run kept (its plan, a source's answer, Claude's answer).
    if (mode === "run_payload") {
      const runId = typeof body.run_id === "string" ? body.run_id : "";
      const key = typeof body.key === "string" ? body.key : "";
      if (!runId || !key) return json({ error: "run_id and key are required" }, 400);
      try {
        const value = await makePayloadStore(db, runId).get(key);
        if (value === null) return json({ error: "The run kept nothing under that key." }, 404);
        return json({ run_id: runId, key, value });
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 400);
      }
    }

    // QA, POST {"mode":"sprout_onboarding_dry_run"[,"left":[...]]}: the weekly
    // Sprout onboarding's decisions now, with nothing written (spec section 9).
    if (mode === "sprout_onboarding_dry_run") {
      const only = Array.isArray(body.left) ? body.left.map(String) : null;
      return json(await sproutOnboarding(db, liveOnboardingDeps(), { dryRun: true, only }));
    }

    // QA, POST {"mode":"onboarding_fields_check","client_id":"<id>"}: the social
    // read's fields as Sprout returns them for one client, before release.
    if (mode === "onboarding_fields_check") {
      const clientId = typeof body.client_id === "string" ? body.client_id : "";
      if (!clientId) return json({ error: "client_id is required" }, 400);
      try {
        return json(await onboardingFieldsCheck(db, clientId));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    // QA, POST {"mode":"platform_sizes_dry_run"}: the sizes guide read now and
    // what each size row would come to, with nothing written.
    if (mode === "platform_sizes_dry_run") {
      try {
        return json(await platformSizesDryRun(db, liveSizeDeps(env)));
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    if (mode === "compare_pipeline") {
      const runId = typeof body.run_id === "string" ? body.run_id : "";
      if (!runId) return json({ error: "run_id is required" }, 400);
      try {
        const { data: run } = await db.from("report_pipeline_runs").select("kind").eq("id", runId).maybeSingle();
        if (!run) return json({ error: "No pipeline run has that id." }, 404);
        if (run.kind === "competitive") return json(await compareCompetitiveRun(db, runId));
        if (run.kind === "social") return json(await compareSocialRun(db, runId));
        const pair = await loadShadowPair(db, runId);
        if (!pair) return json({ error: "No pipeline run has that id." }, 404);
        const comparison = compareResults(pair.real, pair.shadow, { keyBy: { socialPosts: "postId" } });
        return json({ run_id: runId, comparison, text: formatComparison(comparison) });
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 422);
      }
    }

    if (mode === "dry_run") {
      const plan = await jobs.enqueue(true, at ?? undefined);
      const now = new Date().toISOString();
      const dispatch = [];
      for (const c of plan.enqueued.filter((j) => j.kind === "dispatch")) {
        const schedule = c.schedule_id ? await store.schedule(c.schedule_id) : null;
        const virtual: ScheduledJob = {
          id: `dry-${c.schedule_id}`, kind: "dispatch", client_id: c.client_id, schedule_id: c.schedule_id, occurrence: schedule?.next_run_at ?? null,
          priority: c.priority, stagger_seconds: c.stagger_seconds, status: "running", phase: null, report_id: null, attempts: 1, max_attempts: 3,
          available_at: now, lease_until: null, reason: null, result: null, created_at: now, started_at: now, finished_at: null,
        };
        const outcome = await runDispatch(virtual, dispatchDeps(virtual, true));
        dispatch.push({ client_id: c.client_id, kind: c.detail, schedule_id: c.schedule_id, stagger_seconds: c.stagger_seconds, ...outcome });
      }
      return json({ plan, dispatch });
    }

    return json(await tick());
  } catch (err) {
    console.error("[run-scheduled-jobs]", err);
    // The sweep never answers with an error: what went wrong is in the answer for developers.
    return json({ error: err instanceof Error ? err.message : String(err) }, mode === "status" ? 200 : 500);
  }
});

/**
 * A job whose code lives in a function of its own (to keep this function's upload under its budget): the
 * function runs the job and answers its outcome. A call that does not answer one is thrown, so the job is
 * tried again like any job that threw.
 */
async function runElsewhere(fn: string, job: ScheduledJob): Promise<JobOutcome> {
  const res = await callFunction(fn, { mode: "job", job }, callEnvFromDeno());
  const outcome = res.data as JobOutcome | null;
  if (!res.ok || !outcome || typeof outcome.status !== "string") throw new Error(`${fn} answered ${res.status}: ${res.text.slice(0, 300)}`);
  return outcome;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
