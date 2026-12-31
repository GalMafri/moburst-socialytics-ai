// One scheduled report dispatch: one schedule occurrence, until its report exists.
//
// The rules: a competitive analysis is made in the app from Socialytics' own
// public profile reads (pipelines/competitive/publicSources.ts), and runs once
// the client's profiles have had their first reads. Until then the dispatch
// waits: it creates no report, sends nothing, and looks again once a day.
// RivalIQ, which the analysis first ran on, was taken out on 1 Dec 2026; a
// job whose memory says it waited for RivalIQ tracking (needs_tracking) is
// still read as before, so its runs count neither toward the day after which
// the alert goes out nor toward the wait between later runs. Social waits for a paired competitive analysis
// only while that analysis is about to start or is running, and then takes
// its range from that report. A competitive analysis that was never created,
// or that did not finish, never holds the social report: it goes out with the
// latest complete analysis instead.
//
// A report that does not finish never ends the occurrence. Its row is taken
// away, so no screen shows a run that did not finish, and a new run starts
// after a wait that doubles each time (30 minutes, then 1, 2, 4 hours, up to
// a day). The schedule waits on the occurrence the whole time. Only when the
// schedule's next run is close does the occurrence close, quietly, and that
// run takes over.
//
// A run a person asks for (run-report) is the same job with no schedule
// behind it: a manual run, its kind and period on the job's payload. It
// follows every rule above, retries included, for MANUAL_RUN_DAYS from when
// it was asked for, and touches no schedule.
//
// A competitive analysis that finishes but does not pass its checks
// (competitiveReportQuality) is held: never shown to clients. The occurrence
// then stays open and the analysis is made again once a day, up to
// HELD_REDOS times; the held run stays for staff. Its decision is written on
// the held row (report_data.redo: queued with the redo's time, or none), and
// every screen reads "Being redone" or "Not shared" from it.
//
// A strategy-only client (no active account in Sprout,
// _shared/sprout/strategyOnly.ts) gets no monthly social report; its
// competitive report runs as any client's (1 Dec 2026). The daily enqueue
// queues no social dispatch for it, and a dispatch that is there anyway (queued before its
// last account went, or asked for by hand) makes nothing: no report row, no
// request, no alert. It looks again a few minutes later, since a client can
// read as strategy-only for a moment while its accounts change, and ends on
// its last attempt. A schedule's occurrence closes the way
// one closes when no run finished in time, so the schedule's next run takes
// over; that run is queued only once the client is in Sprout. A report that
// is already being made is left to finish.
//
// Each dispatch is its own job with recorded phases:
//
//   prepared  the report row exists and its id is on the job. A resumed job
//             reuses it.
//   sent      the in-app run was queued. From here the job only watches its
//             report.
//
// Every report is made by an in-app pipeline run (_shared/pipelines), which
// writes the report itself. The job watches that run's heartbeat: a run the
// worker is still taking step by step is not stuck however long it takes, and
// a run that stopped, or that nothing has touched for 90 minutes, ends this
// run of the report. The occurrence then runs again later, with the waits and
// the closing rule above. So does one with no pipeline that can run in this
// deployment (a secret not set).
//
// A report still not made a day after its first try gets one Slack message
// to #ai-products-issues (run-scheduled-jobs/alerts/slack.ts), at the day itself. The
// occurrence's first run sets alert_due_at (its start plus
// ALERT_AFTER_MINUTES), and the job is leased then wherever it stands:
//
//   between runs  the job is queued for the earlier of its next run and the
//                 alert's time. A lease before the next run only checks the
//                 alert and puts the job back for that run (retry_at), so the
//                 runs keep their times; the lease is deferred, so it does
//                 not count as an attempt. An occurrence a person moved, or a
//                 manual run whose window closed, is skipped first, unalerted.
//   a run going   release_ready_dispatches lets the waiting job out at
//                 alert_due_at (20261110200000_dispatch_alert_due.sql), and
//                 the watch alerts that the report is still running.
//   a run ending  a run that ends at or after the day alerts with its reason.
//
// The alert is tried once at its time: alert_due_at is then removed, so the
// job is never leased again just for it. alerted_at is kept only when the
// message was posted, so with no webhook nothing is recorded and the next
// run that ends (or the daily look at a running one) tries again once the
// webhook is there. One alert per occurrence, never before the day; when the
// report is then made, one short message says so. Nothing here changes what
// the dispatch makes or when.

import { nextRun, rangeForSchedule, type ReportRange } from "./reports/schedule.ts";
import { madeReportText, reportsLink, stuckReportText } from "./alerts/slack.ts";
import { STUCK_AFTER_MINUTES } from "../_shared/reports/payloads.ts";
import { HELD_REDO_MINUTES, HELD_REDOS, type HeldRedo } from "../_shared/competitive/reportEvidence.ts";
// The wait before a held competitive analysis is made again is the one the screens read from (reportEvidence.ts).
export { HELD_REDO_MINUTES };
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { RETRY_MINUTES } from "./worker.ts";

/** Why a set reported from the public profile reads waits: none of its profiles has been read yet. */
export const PROFILES_NOT_READ = "Waiting for this set's first profile reads.";
export const PROFILES_NEVER_READ = "This client's profiles are never read (a demo or test client), so its set has nothing to report from.";
import { STRATEGY_ONLY_JOB_REASON } from "../_shared/sprout/strategyOnly.ts";
import { isNoActivity } from "../_shared/pipelines/social/noActivity.ts";
import { profilesNeverRead } from "../_shared/strategy/competitorSet.ts";
import type { PipelineDefinition } from "../_shared/pipelines/types.ts";
import type { ReportPipelineStart } from "./pipelines/startReport.ts";
import type { AppRunView } from "../_shared/pipelines/store.ts";

// How a competitive schedule recorded, until 1 Dec 2026, that its confirmed
// selection was not tracked: the schedule's last_result began with it, and
// the screens read that prefix (lifecycle/trackingNote.ts clears it now).
export { NEEDS_TRACKING } from "./lifecycle/trackingNote.ts";

/** The wait before the second run of an occurrence; each later wait doubles. */
export const RETRY_FIRST_MINUTES = 30;
/** The longest wait between two runs of one occurrence. */
export const RETRY_MAX_MINUTES = 24 * 60;
/** The last run of an occurrence starts at least this long before the schedule's next run. */
export const LAST_RUN_LEAD_MINUTES = 180;
/** How long a manual run keeps trying, from when it was asked for. */
export const MANUAL_RUN_DAYS = 7;
/** A report still not made this long after its occurrence's first run started gets one Slack alert. */
export const ALERT_AFTER_MINUTES = 24 * 60;

/**
 * Why a run of the report ended, as a code each call site below passes next
 * to its words for the logs; still_running is a run going at the day.
 */
export type RunEnd =
  | "app_stopped" | "app_gone" | "app_stopped_answering" | "app_ended_without_report" | "app_not_queued"
  | "no_pipeline" | "report_removed" | "interrupted" | "held" | "still_running" | "error"
  /** The run stopped on a fact about the selection: its competitors are not tracked yet. The occurrence waits; it is not made again. */
  | "needs_tracking"
  /** The scheduled run stopped because its month had no post and no stored trend (pipelines/social/noActivity.ts). The occurrence closes; nothing is made. */
  | "no_activity";

/** Each code in the plain words the Slack alert uses; never raw error text. */
export const PLAIN_REASONS: Readonly<Record<RunEnd, string>> = {
  app_stopped: "the in-app run stopped",
  app_gone: "the in-app run stopped",
  app_stopped_answering: "the in-app run stopped answering",
  app_ended_without_report: "the in-app run ended without the report",
  app_not_queued: "the in-app run could not start",
  no_pipeline: "the in-app pipeline could not start",
  report_removed: "the report was removed before it finished",
  interrupted: "the job was interrupted before the report could start",
  held: "the analysis did not pass its checks",
  still_running: "it is still running",
  error: "the run ended without a recorded reason",
  needs_tracking: "tracking for the confirmed competitors has not started",
  no_activity: "nothing was posted and no trends were stored in the period",
};

/**
 * Why a demo copy's scheduled social occurrence ends without a report. The
 * demo makes its own social report, a manual run; a demo copy's monthly
 * schedule makes none (Natural Intelligence and Aranelli, 7 Dec 2026: empty
 * reports, each with a deck).
 */
export const DEMO_COPY_JOB_REASON = "A demo copy gets no scheduled social report; the demo makes its own.";

/** The plain words for a code; a run with none on record (kept before codes existed) reads as an error. */
export function plainReason(end: RunEnd | undefined): string {
  return PLAIN_REASONS[end ?? "error"] ?? PLAIN_REASONS.error;
}

/** A run a person asked for, with no schedule behind it (scheduled_jobs.payload). */
export interface ManualRun {
  run: "manual";
  kind: "social" | "competitive";
  range: ReportRange;
  requested_by: string | null;
  requested_at: string;
}

/** The job's manual run, or null for a schedule's dispatch. */
export function manualRun(job: Pick<ScheduledJob, "schedule_id" | "payload" | "created_at">): ManualRun | null {
  const p = (job.payload ?? null) as Partial<ManualRun> | null;
  if (job.schedule_id || !p || p.run !== "manual") return null;
  const kind = p.kind === "competitive" || p.kind === "social" ? p.kind : null;
  if (!kind || !p.range?.start || !p.range?.end) return null;
  return {
    run: "manual", kind, range: { start: String(p.range.start), end: String(p.range.end) },
    requested_by: p.requested_by ?? null, requested_at: p.requested_at ?? job.created_at,
  };
}

export interface ScheduleRow {
  id: string;
  client_id: string;
  report_kind: string;
  is_active: boolean;
  next_run_at: string;
  run_day_of_month: number | null;
  frequency: string | null;
  range_mode: string | null;
  created_by: string | null;
  pending_competitive_report_id: string | null;
}

export interface ClientRow {
  id: string;
  name: string;
  archived_at: string | null;
  /** Read by profilesNeverRead: a demo or test client's profiles are never read. */
  demo_job_id?: string | null;
  exclude_from_reporting?: boolean | null;
  [key: string]: unknown;
}

export interface CompetitorSetRow {
  id: string;
  [key: string]: unknown;
}

export interface NewReportRow {
  client_id: string;
  status: "running";
  report_data: Record<string, never>;
  date_range_start: string;
  date_range_end: string;
  created_by: string | null;
}

/** A report row as the dispatch watches it. */
export interface ReportRun {
  status: string;
  created_at: string | null;
  /** What the workflow said when it stopped, kept on the job for the logs. */
  error: string | null;
  /** A finished competitive analysis that did not pass its checks (competitiveReportQuality). */
  held?: boolean;
}

/** Everything a dispatch reads and writes, so the rules can run against a fake. */
export interface DispatchStore {
  schedule(id: string): Promise<ScheduleRow | null>;
  client(id: string): Promise<ClientRow | null>;
  /** The client's latest competitor set in confirmed, analyzing, complete or failed. */
  competitorSet(clientId: string): Promise<CompetitorSetRow | null>;
  competitiveReport(id: string, clientId: string): Promise<{ status: string; date_range_start: string | null; date_range_end: string | null } | null>;
  /** A report row's status and start, or null when the row is gone. */
  reportRun(table: "reports" | "competitive_reports", id: string): Promise<ReportRun | null>;
  /**
   * True while the client's due competitive analysis is about to start: an
   * active competitive schedule is due and its dispatch job for that
   * occurrence is running, or queued for its first run, or not created yet.
   * A competitive job that is waiting, blocked, between runs or finished will
   * not produce a report now, so the social report does not wait for it.
   */
  pairedCompetitivePending(clientId: string, now: Date): Promise<boolean>;
  /** Put the client's waiting, unpinned social dispatches back in the queue. */
  releaseHeldSocial(clientId: string): Promise<void>;
  insertCompetitiveReport(row: NewReportRow & { created_at: string; set_id: string }): Promise<string>;
  /**
   * Write the dispatch's decision for a held analysis on its row
   * (report_data.redo, reportEvidence.ts heldRedo): every screen reads its
   * "Being redone" or "Not shared" from it. Only a complete row is written.
   */
  recordRedo(reportId: string, redo: HeldRedo): Promise<void>;
  insertSocialReport(row: NewReportRow): Promise<string>;
  /** Pin the client's due social schedules (none pinned yet) to this competitive report. */
  holdSocial(clientId: string, competitiveReportId: string, now: Date): Promise<void>;
  setAnalyzing(setId: string): Promise<void>;
  /**
   * Take away a run that did not finish: social schedules pinned to it are
   * unpinned, then the row is deleted unless it completed meanwhile.
   */
  dropReport(table: "reports" | "competitive_reports", id: string): Promise<void>;
  /** A set this dispatch put into analyzing goes back to complete, or to confirmed when it has no complete report. */
  releaseSet(setId: string): Promise<void>;
  /** The report ran: last run, next run, result, pin cleared. */
  advance(schedule: ScheduleRow, nextRunAt: string, result: string): Promise<void>;
  /** The occurrence closed without a report: next run and pin, and nothing to show. */
  close(schedule: ScheduleRow, nextRunAt: string): Promise<void>;
  /** Record where the schedule stands (shown on the client setup page); null shows nothing. */
  note(scheduleId: string, result: string | null): Promise<void>;
}

export interface DispatchDeps {
  store: DispatchStore;
  now(): Date;
  buildSocialPayload(args: { client: ClientRow; reportId: string; range: ReportRange; scheduled: boolean; staggerSeconds: number; competitiveReportId?: string }): Promise<Record<string, unknown>>;
  buildCompetitivePayload(args: { client: ClientRow; reportId: string; set: CompetitorSetRow; range: ReportRange; attemptStartedAt: string; scheduled: boolean; staggerSeconds: number }): Promise<Record<string, unknown>>;
  /** Persist the job's phase before the step that depends on it. */
  saveJob(patch: Partial<Pick<ScheduledJob, "phase" | "report_id" | "result">>): Promise<void>;
  /** Read and build everything, write nothing, send nothing. */
  dryRun?: boolean;
  /** The in-app pipeline that makes this kind of report (pipelines/appPipeline.ts), or why none can run here. */
  pipelineFor(kind: "social" | "competitive"): { pipeline?: PipelineDefinition; refused?: string };
  /** Queue the report's in-app pipeline run (pipelines/startReport.ts). Throws when it could not be queued. */
  startPipeline(args: ReportPipelineStart): Promise<{ run_id: string }>;
  /** The in-app run that makes a report, or null when it is gone. */
  pipelineRun(reportId: string): Promise<AppRunView | null>;
  /** Posts one message to #ai-products-issues; true when it was posted. Absent: nothing is posted. */
  alert?(text: string): Promise<boolean>;
  /** Is the client strategy-only (_shared/sprout/strategyOnly.ts isStrategyOnly)? Absent: no client is. */
  strategyOnly?(clientId: string): Promise<boolean>;
  /**
   * Are the client's profiles read enough for a report (publicFeed.ts publicReadsReady)? The report is made from
   * those reads (pipelines/competitive/publicSources.ts). Absent: never.
   */
  profilesRead?(clientId: string): Promise<boolean>;
}

/** One run of an occurrence, kept on the job for the logs. */
export interface DispatchRun {
  report_id: string;
  started_at: string;
  ended_at?: string;
  /** held: it finished, did not pass its checks, and is made again. */
  outcome?: "ran" | "stopped" | "held";
  note?: string;
  /** The in-app pipeline was queued for it. */
  engine?: "app";
  /** Why the run ended, as a code (PLAIN_REASONS). */
  end?: RunEnd;
  /** A held run: the redo decision written on its report row (recordRedo). */
  redo?: "queued" | "none";
}

/** What a dispatch job keeps between its leases (scheduled_jobs.result). */
export interface DispatchMemory {
  range?: ReportRange;
  set_id?: string;
  attempt_started_at?: string;
  /** The competitive report the social request was built on, so a repeated request is the same request. */
  competitive_report_id?: string | null;
  competitive_report_skipped?: string;
  runs?: DispatchRun[];
  /** Set once the in-app run is queued. release_ready_dispatches reads it, to let the job out by the run's heartbeat. */
  engine?: "app";
  pipeline_run_id?: string;
  /** When the Slack alert for this occurrence was posted; set once, kept by every later run. */
  alerted_at?: string;
  /** When the alert is due (the first run's start plus a day); removed once it was tried. */
  alert_due_at?: string;
  /** The next run's time, while the job is queued earlier for the alert; that lease only checks the alert. */
  retry_at?: string;
  /** When the job last began waiting for tracking. Runs up to then count neither toward the alert's day nor toward the wait between runs. */
  tracking_wait_at?: string;
  [key: string]: unknown;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * True for a run that stopped because the selection was not tracked. It also
 * reads the runs the earlier code made again daily for that reason: their
 * note keeps the pipeline's message. Such a run says nothing about how the
 * report runs once tracking is there, so it counts neither toward the wait
 * between the runs that follow nor toward the day after which a report is
 * late.
 */
export const endedForTracking = (run: DispatchRun): boolean => run.end === "needs_tracking";

/** The wait after the given number of runs that did not finish: 30 minutes, doubling, at most a day. */
export function retryWaitMinutes(runsMade: number): number {
  return Math.min(RETRY_MAX_MINUTES, RETRY_FIRST_MINUTES * 2 ** Math.max(0, runsMade - 1));
}

/**
 * When the occurrence runs again, or null when no run fits before the
 * schedule's next run (the occurrence then closes and that run takes over).
 */
export function nextRunOfOccurrence(runsMade: number, now: Date, deadline: string): Date | null {
  const latest = Date.parse(deadline) - LAST_RUN_LEAD_MINUTES * MINUTE;
  const at = Math.min(now.getTime() + retryWaitMinutes(runsMade) * MINUTE, latest);
  return at > now.getTime() ? new Date(at) : null;
}

/** The schedule's next run after this occurrence: never in the past, so a late finish does not fire again at once. */
export function followingRun(schedule: ScheduleRow, occurrence: string, now: Date): string {
  const next = nextRun(new Date(occurrence), schedule.run_day_of_month, schedule.frequency);
  return Date.parse(next) > now.getTime() ? next : nextRun(now, schedule.run_day_of_month, schedule.frequency);
}

const finished = (status: string | null | undefined) => status === "complete" || status === "completed";
const inProgress = (status: string | null | undefined) => status === "running" || status === "pending";

/**
 * Every held run of the occurrence still marked as having a redo queued is
 * told no redo comes: its redo was made (a later run finished) or the
 * occurrence ended without making it. No screen keeps reading "Being redone".
 */
async function noRedoComes(runs: DispatchRun[] | undefined, d: DispatchDeps): Promise<void> {
  if (d.dryRun) return;
  for (const run of (runs ?? []).filter((r) => r.outcome === "held" && r.redo === "queued")) {
    await d.store.recordRedo(run.report_id, { queued: false, decided_at: d.now().toISOString() });
    run.redo = "none";
  }
}

export async function runDispatch(job: ScheduledJob, d: DispatchDeps): Promise<JobOutcome> {
  const now = d.now();
  const manual = manualRun(job);
  const schedule = manual ? null : job.schedule_id ? await d.store.schedule(job.schedule_id) : null;
  /** The runs the job made before this lease, as its memory keeps them. */
  const earlierRuns = (job.result as DispatchMemory | null)?.runs;
  if (!manual && (!schedule || !schedule.is_active)) {
    await noRedoComes(earlierRuns, d);
    return { status: "skipped", reason: "The schedule was deleted or turned off before it ran." };
  }
  const client = await d.store.client(manual ? job.client_id : schedule!.client_id);
  if (!client || client.archived_at) {
    await noRedoComes(earlierRuns, d);
    return { status: "skipped", reason: "client archived or missing" };
  }
  const competitive = (manual ? manual.kind : schedule!.report_kind) === "competitive";
  const kind = competitive ? "competitive" : "social";
  const table = competitive ? "competitive_reports" : "reports";
  const memory: DispatchMemory = { ...((job.result ?? {}) as DispatchMemory) };
  const runs: DispatchRun[] = Array.isArray(memory.runs) ? memory.runs.map((r) => ({ ...r })) : [];
  const occurrence = manual ? manual.requested_at : job.occurrence ?? schedule!.next_run_at;
  // A person who changed the schedule meanwhile keeps the next run they chose.
  const moved = !!schedule && new Date(schedule.next_run_at).getTime() !== new Date(occurrence).getTime();
  const deadline = manual
    ? new Date(Date.parse(manual.requested_at) + MANUAL_RUN_DAYS * DAY).toISOString()
    : nextRun(new Date(occurrence), schedule!.run_day_of_month, schedule!.frequency);
  const createdBy = manual ? manual.requested_by : schedule!.created_by;
  /** Where the schedule stands, for the logs; a manual run has no schedule to note. */
  const note = async (result: string | null) => { if (schedule) await d.store.note(schedule.id, result); };

  /** What the job keeps for the occurrence's next run: its period, its runs, and where its alert stands. */
  const keep = (): DispatchMemory => ({
    range: memory.range, runs,
    ...(memory.alerted_at ? { alerted_at: memory.alerted_at } : {}),
    ...(memory.alert_due_at ? { alert_due_at: memory.alert_due_at } : {}),
    ...(memory.tracking_wait_at ? { tracking_wait_at: memory.tracking_wait_at } : {}),
  });
  /**
   * The runs that count toward "late" and toward the wait between runs: those
   * of the stretch in which the report could be made. Not a run that ended
   * waiting for tracking, and not one from before the job last waited for it.
   */
  const lateRuns = (): DispatchRun[] => {
    const waited = Date.parse(memory.tracking_wait_at ?? "");
    return runs.filter((r) => !endedForTracking(r) && !(Number.isFinite(waited) && Date.parse(r.started_at) <= waited));
  };
  /** The report's period, as this occurrence makes it. */
  const period = (): ReportRange => memory.range ?? (manual ? manual.range : rangeForSchedule(schedule!.range_mode, now));
  /** One Slack message; true when it was posted. Nothing here ever changes what the dispatch does. */
  const tell = async (text: string): Promise<boolean> => {
    if (!d.alert || d.dryRun) return false;
    try {
      return await d.alert(text);
    } catch (e) {
      console.warn(`[dispatch] The Slack message for the ${kind} report of ${client.id} was not sent (${e instanceof Error ? e.name : "error"}).`);
      return false;
    }
  };
  /**
   * A run of the report starts. The occurrence's first run that counts
   * (lateRuns) sets when its alert is due, unless the occurrence already
   * alerted: it alerts once (QA 22 Nov 2026, P60-1: the first run after a
   * tracking wait armed it again, and the job span until its next run).
   */
  const startRun = (reportId: string, startedAt: string) => {
    if (!lateRuns().length && d.alert && !memory.alerted_at) memory.alert_due_at = new Date(Date.parse(startedAt) + ALERT_AFTER_MINUTES * MINUTE).toISOString();
    runs.push({ report_id: reportId, started_at: startedAt });
  };
  /**
   * The occurrence's one alert, a day or more after its first run started.
   * True when it was tried now. Tried once at its time: alert_due_at goes
   * either way, and alerted_at is recorded only when it was posted. A report
   * that waited for tracking is late only from the first run made after the
   * wait: the runs that ended in it, and those before it, are not counted.
   */
  const alertIfLate = async (end: RunEnd | undefined): Promise<boolean> => {
    // Already alerted: no alert is due again, so the job is not leased for one (P60-1).
    if (memory.alerted_at) { delete memory.alert_due_at; return false; }
    if (!d.alert || d.dryRun) return false;
    const first = Math.min(...lateRuns().map((r) => Date.parse(r.started_at)).filter(Number.isFinite));
    // No run counts (each one ended waiting for tracking): no alert is due, so the job is not leased for one either.
    if (!Number.isFinite(first)) { delete memory.alert_due_at; return false; }
    if (now.getTime() - first < ALERT_AFTER_MINUTES * MINUTE) return false;
    delete memory.alert_due_at;
    const text = stuckReportText({ client: client.name, kind, range: period(), reason: plainReason(end), link: reportsLink(kind, client.id) });
    if (await tell(text)) memory.alerted_at = now.toISOString();
    return true;
  };
  /**
   * When the job is next leased: at the next run, or at the alert's time
   * when that comes first, with the next run's time kept as retry_at. Never
   * at once: an alert whose time has come was checked in this lease, so one
   * still kept is looked at again a minute on, not in the same tick (P60-1).
   */
  const leaseAt = (next: Date, kept: DispatchMemory): string => {
    const due = Date.parse(kept.alert_due_at ?? "");
    if (!Number.isFinite(due) || due >= next.getTime()) return next.toISOString();
    kept.retry_at = next.toISOString();
    return new Date(Math.min(next.getTime(), Math.max(due, now.getTime() + MINUTE))).toISOString();
  };

  /** The run with this report ended (why for the logs, end for the alert); the occurrence runs again later, or closes. */
  const runAgain = async (reportId: string | null, why: string, end: RunEnd, run: ReportRun | null = null): Promise<JobOutcome> => {
    const open = reportId ? runs.find((r) => r.report_id === reportId && !r.ended_at) : undefined;
    if (open) Object.assign(open, { ended_at: now.toISOString(), outcome: "stopped" as const, end, note: (run?.error ? `${why}: ${run.error}` : why).slice(0, 300) });
    if (d.dryRun) return { status: "waiting", reason: `dry run: would run again (${why})`, result: keep() };
    const next = nextRunOfOccurrence(lateRuns().length, now, deadline);
    // The occurrence closes: a redo it queued for a held run is not made.
    if (!next) await noRedoComes(runs, d);
    if (reportId) {
      await d.store.dropReport(table, reportId);
      if (memory.set_id) await d.store.releaseSet(memory.set_id);
      // A competitive analysis that did not finish never holds the social report.
      if (competitive) await d.store.releaseHeldSocial(client.id);
    }
    // Posted right before the save that keeps alerted_at, so a later run never posts it again.
    await alertIfLate(end);
    const kept = keep();
    const availableAt = next ? leaseAt(next, kept) : null;
    await d.saveJob({ phase: null, report_id: null, result: kept });
    if (!next) {
      if (schedule) await d.store.close(schedule, moved ? schedule.next_run_at : deadline);
      return { status: "skipped", reason: `No run finished before ${schedule ? "the schedule's next run" : "the manual run's window closed"} (${why}).`, result: kept };
    }
    await note(null);
    // The lease that found this does not count against the job.
    return { status: "queued", reason: `Runs again: ${why}.`, available_at: availableAt!, deferred: true, result: kept };
  };

  /** The report is still running: the job waits, and at the day the one alert says so. */
  const stillRunning = async (): Promise<JobOutcome> => {
    const result = (): DispatchMemory => ({ ...memory, runs });
    // Recorded at once, so a lease that dies after the post does not post it again.
    if (await alertIfLate("still_running")) await d.saveJob({ result: result() });
    return { status: "waiting", reason: "The report is running.", result: result() };
  };

  /** A sent report: done when it finished, waiting while it runs, run again when it stopped. */
  const watch = async (reportId: string): Promise<JobOutcome> => {
    const run = await d.store.reportRun(table, reportId);
    if (run && finished(run.status)) {
      const open = runs.find((r) => r.report_id === reportId && !r.ended_at);
      // A run of the occurrence finished, so the redo every earlier held run queued has been made.
      await noRedoComes(runs, d);
      if (competitive && run.held) {
        // Held: kept for staff, never shown to clients, and made again tomorrow.
        if (open) Object.assign(open, { ended_at: now.toISOString(), outcome: "held" as const, end: "held" as const });
        const held = runs.filter((r) => r.outcome === "held").length;
        const at = Math.min(now.getTime() + HELD_REDO_MINUTES * MINUTE, Date.parse(deadline) - LAST_RUN_LEAD_MINUTES * MINUTE);
        if (held <= HELD_REDOS && at > now.getTime()) {
          if (d.dryRun) return { status: "waiting", reason: "dry run: would make the held analysis again", result: keep() };
          // The decision goes on the row first, so every screen reads it from there.
          await d.store.recordRedo(reportId, { queued: true, available_at: new Date(at).toISOString(), decided_at: now.toISOString() });
          if (open) open.redo = "queued";
          if (memory.set_id) await d.store.releaseSet(memory.set_id);
          // Not shown to clients, so not made yet: held a day or more after the first run, it alerts once.
          await alertIfLate("held");
          const kept = keep();
          const availableAt = leaseAt(new Date(at), kept);
          await d.saveJob({ phase: null, report_id: null, result: kept });
          await note(null);
          return { status: "queued", reason: `The analysis did not pass its checks; it is made again (${held} of ${HELD_REDOS}).`, available_at: availableAt, deferred: true, result: kept };
        }
        // Its redos are used up, or none fits before the next run: no redo comes for it.
        if (!d.dryRun) await d.store.recordRedo(reportId, { queued: false, decided_at: now.toISOString() });
        if (open) open.redo = "none";
      } else if (open) {
        Object.assign(open, { ended_at: now.toISOString(), outcome: "ran" as const });
      }
      // A held run whose redo this was keeps no redo to come.
      await noRedoComes(runs, d);
      if (!d.dryRun && schedule) await d.store.advance(schedule, moved ? schedule.next_run_at : followingRun(schedule, occurrence, now), "The report ran.");
      // Made after the alert: one short message says so. A held analysis whose redos ran out was never made.
      if (memory.alerted_at && !(competitive && run.held)) {
        await tell(madeReportText({ client: client.name, kind, range: period(), link: reportsLink(kind, client.id) }));
      }
      return { status: "done", result: { ...memory, runs, report_id: reportId } };
    }
    // The run's own heartbeat, not the report's age, says whether it is stuck.
    const app = await d.pipelineRun(reportId);
    // A scheduled month with nothing in it: the run stopped on purpose, so no report is made, now or later. The
    // occurrence closes with the reason on the schedule; no retry and no alert (pipelines/social/noActivity.ts).
    if (app?.status === "stopped" && isNoActivity(app.outcome)) {
      const open = runs.find((r) => r.report_id === reportId && !r.ended_at);
      if (open) Object.assign(open, { ended_at: now.toISOString(), outcome: "stopped" as const, end: "no_activity" as const });
      const range = period();
      const why = `No report for ${range.start} to ${range.end}: no posts and no industry trends in the period.`;
      if (d.dryRun) return { status: "skipped", reason: `dry run: ${why}`, result: keep() };
      await noRedoComes(runs, d);
      await d.store.dropReport(table, reportId);
      if (schedule) await d.store.advance(schedule, moved ? schedule.next_run_at : followingRun(schedule, occurrence, now), why);
      const kept = keep();
      await d.saveJob({ phase: null, report_id: null, result: kept });
      return { status: "skipped", reason: why, result: kept };
    }
    const seen = Date.parse(app?.heartbeat_at ?? "");
    const alive = app?.status === "running" && Number.isFinite(seen) && now.getTime() - seen < STUCK_AFTER_MINUTES * MINUTE;
    if (run && inProgress(run.status) && alive) return stillRunning();
    const [why, end]: [string, RunEnd] = !run ? ["the report was removed", "report_removed"]
      : !app ? ["the in-app pipeline run is gone", "app_gone"]
      : app.status === "stopped" ? [`the in-app pipeline stopped (${app.outcome ?? "no reason recorded"})`, "app_stopped"]
      : app.status === "done" ? ["the in-app pipeline finished without completing the report", "app_ended_without_report"]
      : ["the in-app pipeline stopped answering", "app_stopped_answering"];
    return runAgain(reportId, why, end, run);
  };

  if (job.phase === "sent" && job.report_id) return watch(job.report_id);

  if (!job.report_id && job.occurrence && moved) {
    await noRedoComes(runs, d);
    return { status: "skipped", reason: `The schedule moved to ${schedule!.next_run_at} before this run started.` };
  }

  // A manual run that could not start inside its window (tracking that never
  // came, for one) ends quietly; nothing was made, so nothing is shown.
  if (manual && !job.report_id && now.getTime() >= Date.parse(deadline)) {
    await noRedoComes(runs, d);
    return { status: "skipped", reason: `The manual run was asked for ${MANUAL_RUN_DAYS} days ago and could not start.` };
  }

  // A demo copy's schedule makes no social report: the demo makes its own, a manual run, which goes on below. Its
  // mark does not come and go the way Sprout accounts can, so the occurrence closes at once, quietly and unalerted.
  if (!job.report_id && !competitive && !manual && client.demo_job_id) {
    if (d.dryRun) return { status: "skipped", reason: `dry run: ${DEMO_COPY_JOB_REASON}` };
    await noRedoComes(runs, d);
    if (schedule) await d.store.close(schedule, moved ? schedule.next_run_at : deadline);
    return { status: "skipped", reason: DEMO_COPY_JOB_REASON };
  }

  // A strategy-only client gets no monthly social report (its competitive report runs). Nothing was made for this run, so
  // it ends quietly and unalerted; a redo an earlier held run queued is not
  // coming. A schedule's occurrence closes as one does when no run finished
  // in time, and the schedule's next run takes over.
  //
  // A client can read as strategy-only for a moment: the accounts step sets
  // one account aside before it brings another back, and a person can swap a
  // client's only account. So the job looks again a few minutes later, and
  // only its last attempt ends it. A next run a person chose is kept.
  if (!job.report_id && !competitive && d.strategyOnly && (await d.strategyOnly(client.id))) {
    if (d.dryRun) return { status: "skipped", reason: `dry run: ${STRATEGY_ONLY_JOB_REASON}` };
    if (job.attempts < job.max_attempts) {
      return { status: "queued", reason: STRATEGY_ONLY_JOB_REASON, available_at: new Date(now.getTime() + RETRY_MINUTES * MINUTE).toISOString(), ...(job.result ? { result: job.result } : {}) };
    }
    await noRedoComes(runs, d);
    if (schedule) await d.store.close(schedule, moved ? schedule.next_run_at : deadline);
    return { status: "skipped", reason: STRATEGY_ONLY_JOB_REASON };
  }

  // Between runs, a lease before the next run's time is the alert's: it checks
  // the alert and puts the job back for that run, starting nothing. Deferred,
  // so the lease is not counted against the job. It comes after the two
  // checks above, so an occurrence a person moved, or a manual run whose
  // window closed, is skipped quietly and never alerted.
  const retryAt = Date.parse(memory.retry_at ?? "");
  if (!job.report_id && !job.phase && Number.isFinite(retryAt) && now.getTime() < retryAt) {
    const tried = await alertIfLate(runs.at(-1)?.end);
    const kept: DispatchMemory = { ...memory, runs };
    const availableAt = leaseAt(new Date(retryAt), kept);
    // Recorded at once, so a lease that dies after the post does not post it again.
    if (tried) await d.saveJob({ result: kept });
    return { status: "queued", reason: `The alert was checked; the report runs again at ${new Date(retryAt).toISOString()}.`, available_at: availableAt, deferred: true, result: kept };
  }

  if (job.attempts > job.max_attempts) {
    const why = `the worker stopped ${job.attempts - 1} times before the request was answered`;
    if (job.report_id) {
      // Its run may have finished before the job could record that: the report is kept, not made again.
      const run = d.dryRun ? null : await d.store.reportRun(table, job.report_id);
      if (run && finished(run.status)) return watch(job.report_id);
      return runAgain(job.report_id, why, "interrupted");
    }
    if (!d.dryRun) await note(`error: ${why}`);
    return { status: "blocked", reason: `The worker stopped ${job.attempts - 1} times before the request was answered.` };
  }

  let reportId: string | null = job.report_id;
  let setId: string | null = memory.set_id ?? null;
  if (reportId && !d.dryRun) {
    const run = await d.store.reportRun(table, reportId);
    // Its run was queued and finished before the job could record that: nothing is made again.
    if (run && finished(run.status)) return watch(reportId);
    if (!run || !inProgress(run.status)) {
      // A prepared report that was closed meanwhile is not reused: this run
      // starts over with a new one, and the closed one is taken away.
      if (run) await d.store.dropReport(table, reportId);
      const open = runs.find((r) => r.report_id === reportId && !r.ended_at);
      if (open) Object.assign(open, { ended_at: now.toISOString(), outcome: "stopped" as const, note: "closed before its run was queued" });
      reportId = null;
      setId = null;
      delete memory.set_id;
      delete memory.attempt_started_at;
    }
  }

  /**
   * Queue the in-app run that makes the report; the job then watches it. When
   * none can be queued, this run ends and the occurrence runs again later.
   */
  const start = async (payload: Record<string, unknown>, result: DispatchMemory): Promise<JobOutcome> => {
    const { pipeline, refused } = d.pipelineFor(kind);
    if (!pipeline) {
      Object.assign(memory, result);
      return runAgain(reportId, `the report could not start in the app (${(refused ?? "no in-app pipeline can run").replace(/\.$/, "")})`, "no_pipeline");
    }
    let runId: string;
    try {
      runId = (await d.startPipeline({
        mode: "app", kind, pipeline, clientId: client.id, reportId: reportId!,
        range: result.range as ReportRange, setId: competitive ? (result.set_id ?? null) : null, request: payload,
      })).run_id;
    } catch (e) {
      Object.assign(memory, result);
      return runAgain(reportId, `the in-app pipeline could not be queued (${message(e)})`, "app_not_queued");
    }
    const open = runs.find((x) => x.report_id === reportId && !x.ended_at);
    if (open) open.engine = "app";
    const started: DispatchMemory = { ...result, runs, engine: "app", pipeline_run_id: runId };
    await d.saveJob({ phase: "sent", result: started });
    await note("The report is running.");
    return { status: "waiting", reason: "The report is running.", result: started };
  };

  try {
    if (competitive) {
      const set = await d.store.competitorSet(client.id);
      if (!set) {
        const reason = "Waiting for a confirmed competitor set. The paired social report goes ahead without it.";
        if (!d.dryRun) {
          await note(reason);
          await d.store.releaseHeldSocial(client.id);
        }
        return { status: "waiting", reason };
      }
      // The set is reported from Socialytics' own profile reads. It waits, looked at again daily, until its first
      // reads are done.
      // A demo or test client is never read, so its set would wait for good: the occurrence ends quietly, as a
      // strategy-only client's social report does, and the schedule's next run takes over.
      if (!reportId && profilesNeverRead(client)) {
        if (d.dryRun) return { status: "skipped", reason: `dry run: ${PROFILES_NEVER_READ}` };
        await d.store.releaseHeldSocial(client.id);
        await noRedoComes(runs, d);
        if (schedule) await d.store.close(schedule, moved ? schedule.next_run_at : deadline);
        return { status: "skipped", reason: PROFILES_NEVER_READ };
      }
      if (!reportId && !(await d.profilesRead?.(client.id))) {
        const reason = PROFILES_NOT_READ;
        if (!d.dryRun) {
          await note(reason);
          await d.store.releaseHeldSocial(client.id);
        }
        return { status: "waiting", reason };
      }
      const range = period();
      const attemptStartedAt = (reportId && memory.attempt_started_at) || now.toISOString();
      if (!reportId) {
        if (d.dryRun) {
          reportId = "dry-run";
        } else {
          reportId = await d.store.insertCompetitiveReport({ created_at: attemptStartedAt, client_id: client.id, set_id: set.id, status: "running", report_data: {}, date_range_start: range.start, date_range_end: range.end, created_by: createdBy });
          setId = set.id;
          startRun(reportId, attemptStartedAt);
          await d.saveJob({ phase: "prepared", report_id: reportId, result: { ...memory, set_id: set.id, attempt_started_at: attemptStartedAt, range, runs } });
        }
      }
      const result: DispatchMemory = { ...memory, set_id: setId ?? set.id, attempt_started_at: attemptStartedAt, range, runs };
      memory.set_id = result.set_id;
      if (!d.dryRun) {
        // Both guarded, so a resumed job repeats them safely. Only a
        // schedule's analysis holds the due social report.
        if (schedule) await d.store.holdSocial(client.id, reportId, now);
        await d.store.setAnalyzing(set.id);
      }
      const payload = await d.buildCompetitivePayload({ client, reportId, set, range, attemptStartedAt, scheduled: !manual, staggerSeconds: job.stagger_seconds });
      if (d.dryRun) return { status: "done", reason: "dry run: would start the report", result: { ...result, payload_keys: Object.keys(payload) } };
      return await start(payload, result);
    }

    // Social.
    let range = period();
    let wait: string | null = null;
    /** The competitive report this social report is built on, when it is the pinned one. */
    let competitiveReportId: string | undefined;
    /** A pinned competitive report that will not arrive, and what became of it. */
    let without: string | null = null;
    const dependencyId = schedule?.pending_competitive_report_id || undefined;
    if (dependencyId) {
      const dependency = await d.store.competitiveReport(dependencyId, client.id);
      if (dependency?.status === "complete") {
        if (!dependency.date_range_start || !dependency.date_range_end) throw new Error("The required competitive report has no reporting period.");
        range = { start: dependency.date_range_start, end: dependency.date_range_end };
        competitiveReportId = dependencyId;
      } else if (dependency?.status === "running") {
        // Released by release_ready_dispatches when it finishes; one that
        // stops is taken away by its own dispatch, which releases this one.
        wait = `Waiting for competitive report ${dependencyId} to finish.`;
      } else {
        // Did not finish, or gone. The social report does not wait for a
        // competitive report that is not coming: it uses the latest complete analysis.
        without = `competitive report ${dependencyId} ${dependency ? `(${dependency.status})` : "(no longer available)"}`;
      }
    } else if (schedule && await d.store.pairedCompetitivePending(client.id, now)) {
      wait = "Waiting for the due competitive analysis to start.";
    }
    if (wait && !d.dryRun) {
      await note(wait);
      return { status: "waiting", reason: wait };
    }

    if (!reportId) {
      if (d.dryRun) {
        reportId = "dry-run";
      } else {
        reportId = await d.store.insertSocialReport({ client_id: client.id, status: "running", report_data: {}, created_by: createdBy, date_range_start: range.start, date_range_end: range.end });
        startRun(reportId, now.toISOString());
        await d.saveJob({ phase: "prepared", report_id: reportId, result: { ...memory, range, runs } });
      }
    }
    const sentOn = wait ? undefined : competitiveReportId;
    const result: DispatchMemory = {
      ...memory, range, runs, competitive_report_id: sentOn ?? null,
      ...(without && dependencyId ? { competitive_report_skipped: dependencyId } : {}),
    };
    const payload = await d.buildSocialPayload({ client, reportId, range, scheduled: !manual, staggerSeconds: job.stagger_seconds, competitiveReportId: sentOn });
    if (d.dryRun) {
      const preview = { range, payload_keys: Object.keys(payload) };
      return wait
        ? { status: "waiting", reason: `dry run: ${wait}`, result: preview }
        : { status: "done", reason: "dry run: would start the report", result: preview };
    }
    return await start(payload, result);
  } catch (err) {
    const msg = message(err);
    if (d.dryRun) return { status: "failed", reason: `dry run: ${msg}` };
    // A report this job opened is taken away and the occurrence runs again.
    if (reportId) return runAgain(reportId, msg, "error");
    await note(`error: ${msg}`);
    // QA 22 Nov 2026 (P60-2): anything else that stops the dispatch before a
    // report exists (a dropped connection on a read, say) is tried again
    // shortly while it has tries left, as the worker does for a thrown job.
    // Every error used to block it, and only the next day's enqueue released
    // a blocked dispatch.
    if (job.attempts < job.max_attempts) {
      return { status: "queued", reason: `${msg}; it is tried again shortly.`, available_at: new Date(now.getTime() + RETRY_MINUTES * MINUTE).toISOString() };
    }
    // Blocked: a social report held for this competitive one is not held any longer.
    if (competitive) await d.store.releaseHeldSocial(client.id).catch(() => undefined);
    return { status: "blocked", reason: msg };
  }
}
