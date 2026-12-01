// @vitest-environment node
// Node, like the Deno runtime, has AbortSignal.timeout; jsdom does not.
import { describe, it, expect, vi } from "vitest";
import { ALERT_AFTER_MINUTES, HELD_REDO_MINUTES, LAST_RUN_LEAD_MINUTES, makePoster, MANUAL_RUN_DAYS, manualRun, NEEDS_TRACKING, nextRunOfOccurrence, PLAIN_REASONS, plainReason, retryWaitMinutes, runDispatch, type DispatchDeps, type DispatchStore, type ScheduleRow } from "../../functions/run-scheduled-jobs/dispatch";
import { HELD_REDOS } from "../../functions/_shared/competitive/reportEvidence";
import { LITAL_SLACK, postIssue } from "../../functions/_shared/alerts/slack";
import { makeDispatchStore, makeJobStore } from "../../functions/run-scheduled-jobs/store";
import { RETRY_MINUTES } from "../../functions/run-scheduled-jobs/worker";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types";
import type { LandscapeCheck } from "../../functions/_shared/competitive/landscapeCheck";

// The behaviours QA-10, QA-11 and QA-04 in scripts/qa-backend.cjs checked
// against the old single-request scheduler, now checked against the queue's
// dispatch step, and the rule of 19 Oct: a report that does not finish runs
// again on its own and never shows as a run that did not finish.

const NOW = new Date("2026-10-07T07:20:00Z");
const DUE = "2026-10-07T07:00:00.000Z";
/** The schedule's next run after DUE: the occurrence's last moment. */
const NEXT = "2026-11-07T07:15:00.000Z";
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60000);

type Row = { id: string; client_id: string; status: string; date_range_start: string | null; date_range_end: string | null; set_id?: string; created_at?: string; error?: string; held?: boolean; created_by?: string | null; redo?: { queued: boolean; available_at?: string | null; decided_at: string } };

function world(opts: { kinds?: Array<"competitive" | "social">; set?: boolean } = {}) {
  const kinds = opts.kinds ?? ["competitive", "social"];
  const schedules: Array<ScheduleRow & { last_result?: string | null; last_run_at?: string | null }> = kinds.map((kind) => ({
    id: `sched-${kind}`, client_id: "client-1", report_kind: kind, is_active: true, next_run_at: DUE,
    run_day_of_month: 7, frequency: "monthly", range_mode: "previous_month", created_by: "user-1", pending_competitive_report_id: null,
  }));
  const tables = {
    schedules,
    clients: [{ id: "client-1", name: "Fixture", archived_at: null as string | null }],
    // A set linked to a RivalIQ landscape: a set with none is reported from the public profile reads (dispatch.engine.test.ts).
    sets: opts.set === false ? [] : [{ id: "set-1", client_id: "client-1", status: "complete", rivaliq_landscape_id: "ls-1" }],
    competitive: [{ id: "old-complete", client_id: "client-1", status: "complete", date_range_start: "2026-08-01", date_range_end: "2026-08-31", set_id: "set-1" }] as Row[],
    reports: [] as Row[],
    setStatus: {} as Record<string, string>,
    notes: [] as Array<{ id: string; result: string | null }>,
    /** Status of each schedule's dispatch job for its current occurrence. Both are enqueued together. */
    jobStatus: Object.fromEntries(kinds.map((kind) => [`sched-${kind}`, "queued"])) as Record<string, string>,
    /** Schedules whose job has made a run already (queued between runs). */
    retrying: new Set<string>(),
    /** Social jobs put back in the queue by releaseHeldSocial. */
    released: [] as string[],
    webhooks: { social: "https://n8n.fixture/social", competitive: "https://n8n.fixture/competitive" } as { social: string | null; competitive: string | null },
    clock: NOW,
  };
  const writes: string[] = [];
  /** Ids are never reused, as in the database, even after a row is taken away. */
  const made = { social: 0, competitive: 1 };
  const rows = (table: string) => (table === "reports" ? tables.reports : tables.competitive);
  const store: DispatchStore = {
    async schedule(id) { const s = tables.schedules.find((x) => x.id === id); return s ? { ...s } : null; },
    async client(id) { return tables.clients.find((c) => c.id === id) ?? null; },
    async competitorSet(clientId) { return tables.sets.find((s) => s.client_id === clientId) ?? null; },
    async competitiveReport(id, clientId) { return tables.competitive.find((r) => r.id === id && r.client_id === clientId) ?? null; },
    async reportRun(table, id) {
      const r = rows(table).find((x) => x.id === id);
      return r ? { status: r.status, created_at: r.created_at ?? null, error: r.error ?? null, held: !!r.held } : null;
    },
    async pairedCompetitivePending(clientId, now) {
      return tables.schedules.some((s) => s.client_id === clientId && s.report_kind === "competitive" && s.is_active && new Date(s.next_run_at) <= now
        && (tables.jobStatus[s.id] === undefined || tables.jobStatus[s.id] === "running" || (tables.jobStatus[s.id] === "queued" && !tables.retrying.has(s.id))));
    },
    async releaseHeldSocial(clientId) {
      for (const s of tables.schedules) {
        if (s.client_id === clientId && s.report_kind === "social" && s.is_active && !s.pending_competitive_report_id && tables.jobStatus[s.id] === "waiting") {
          tables.jobStatus[s.id] = "queued";
          tables.released.push(s.id);
        }
      }
      writes.push(`release social ${clientId}`);
    },
    async webhooks() { return tables.webhooks; },
    async insertCompetitiveReport(row) {
      const id = `comp-${made.competitive++}`;
      tables.competitive.push({ id, client_id: row.client_id, status: "running", date_range_start: row.date_range_start, date_range_end: row.date_range_end, set_id: row.set_id, created_at: row.created_at, created_by: row.created_by });
      writes.push(`insert competitive ${id}`);
      return id;
    },
    async insertSocialReport(row) {
      const id = `social-${made.social++}`;
      tables.reports.push({ id, client_id: row.client_id, status: "running", date_range_start: row.date_range_start, date_range_end: row.date_range_end, created_at: tables.clock.toISOString(), created_by: row.created_by });
      writes.push(`insert social ${id}`);
      return id;
    },
    async holdSocial(clientId, reportId, now) {
      for (const s of tables.schedules) {
        if (s.client_id === clientId && s.report_kind === "social" && s.is_active && new Date(s.next_run_at) <= now && !s.pending_competitive_report_id) {
          s.pending_competitive_report_id = reportId;
        }
      }
      writes.push(`hold ${reportId}`);
    },
    async recordRedo(id, redo) {
      const r = tables.competitive.find((x) => x.id === id);
      if (r && (r.status === "complete" || r.status === "completed")) r.redo = redo;
      writes.push(`redo ${id} ${redo.queued ? "queued" : "none"}`);
    },
    async setAnalyzing(setId) { tables.setStatus[setId] = "analyzing"; writes.push(`analyzing ${setId}`); },
    async dropReport(table, id) {
      if (table === "competitive_reports") for (const s of tables.schedules) if (s.pending_competitive_report_id === id) s.pending_competitive_report_id = null;
      const list = rows(table);
      const i = list.findIndex((x) => x.id === id && x.status !== "complete" && x.status !== "completed");
      if (i >= 0) list.splice(i, 1);
      writes.push(`drop ${table} ${id}`);
    },
    async releaseSet(setId) {
      if (["analyzing", "failed"].includes(tables.setStatus[setId])) tables.setStatus[setId] = tables.competitive.some((r) => r.set_id === setId && r.status === "complete") ? "complete" : "confirmed";
      writes.push(`release set ${setId}`);
    },
    async advance(schedule, nextRunAt, result) {
      const s = tables.schedules.find((x) => x.id === schedule.id)!;
      Object.assign(s, { next_run_at: nextRunAt, pending_competitive_report_id: null, last_result: result, last_run_at: tables.clock.toISOString() });
      tables.notes.push({ id: s.id, result });
      writes.push(`advance ${s.id}`);
    },
    async close(schedule, nextRunAt) {
      const s = tables.schedules.find((x) => x.id === schedule.id)!;
      Object.assign(s, { next_run_at: nextRunAt, pending_competitive_report_id: null, last_result: null });
      writes.push(`close ${s.id}`);
    },
    async note(scheduleId, result) {
      const s = tables.schedules.find((x) => x.id === scheduleId);
      if (s) s.last_result = result;
      tables.notes.push({ id: scheduleId, result });
      writes.push(`note ${scheduleId}`);
    },
  };
  return { tables, store, writes };
}

function jobFor(kind: "competitive" | "social", over: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: `job-${kind}`, kind: "dispatch", client_id: "client-1", schedule_id: `sched-${kind}`, occurrence: DUE,
    priority: kind === "competitive" ? 20 : 30, stagger_seconds: 0, status: "running", phase: null, report_id: null,
    attempts: 1, max_attempts: 3, available_at: DUE, lease_until: null, reason: null, result: null,
    created_at: DUE, started_at: DUE, finished_at: null, ...over,
  };
}

const TRACKED: LandscapeCheck = {
  ok: true, linked: true,
  summary: { id: "ls-1", name: "Socialytics - Fixture - set-1", focus_company: "Fixture", is_match: true, client_company_id: "1", match_reason: "focus company", companies: [] },
  landscape: { id: "ls-1", name: "Socialytics - Fixture - set-1", focusCompanyId: 1, companies: [] },
};
const NOT_TRACKED: LandscapeCheck = { ok: false, code: "RIVALIQ_CLIENT_NOT_TRACKED", landscapeId: null, message: "No RivalIQ landscape tracks Fixture." };
const MISSING: LandscapeCheck = { ok: false, code: "RIVALIQ_LANDSCAPE_MISSING", landscapeId: "ls-gone", message: "The RivalIQ landscape linked to Fixture's competitor set (ls-gone) no longer exists." };
const BUSY: LandscapeCheck = { ok: false, code: "RIVALIQ_BUSY", status: 429, message: "RivalIQ cannot accept a new request yet." };

type Transport = "accept" | "reject" | "throw";

function harness(w: ReturnType<typeof world>, transport: Transport = "accept", opts: { onCompetitivePost?: () => void; dryRun?: boolean; tracking?: LandscapeCheck; alert?: (text: string) => Promise<boolean>; strategyOnly?: () => boolean } = {}) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  const saved: Array<Record<string, unknown>> = [];
  const checks: string[] = [];
  const payloadArgs: Array<Parameters<DispatchDeps["buildSocialPayload"]>[0]> = [];
  let mode: Transport = transport;
  const deps = (job: ScheduledJob): DispatchDeps => ({
    store: w.store,
    now: () => w.tables.clock,
    dryRun: opts.dryRun,
    // The RivalIQ path until it is removed: a set linked to a landscape takes it, as before 1 Dec 2026.
    readsFromProfiles: (s) => !String(s.rivaliq_landscape_id ?? "").trim(),
    async post(url, body) {
      posts.push({ url, body: body as Record<string, unknown> });
      if (mode === "throw") throw new Error("Fixture network failure");
      if (url.endsWith("/competitive")) opts.onCompetitivePost?.();
      return mode === "reject" ? { ok: false, status: 503 } : { ok: true, status: 200 };
    },
    async buildSocialPayload(a) {
      payloadArgs.push(a);
      const comp = a.competitiveReportId ? w.tables.competitive.find((r) => r.id === a.competitiveReportId) : w.tables.competitive.filter((r) => r.status === "complete").at(-1);
      return { report_id: a.reportId, client_id: a.client.id, date_range_start: a.range.start, date_range_end: a.range.end, competitive_report_id: comp?.id ?? null, stagger_seconds: a.staggerSeconds };
    },
    async buildCompetitivePayload(a) {
      return { report_id: a.reportId, set_id: a.set.id, attempt_started_at: a.attemptStartedAt, date_range_start: a.range.start, date_range_end: a.range.end, stagger_seconds: a.staggerSeconds };
    },
    async checkLandscape(client, set) { checks.push(`${client.id}:${set.id}`); return opts.tracking ?? TRACKED; },
    async saveJob(patch) { saved.push(patch); Object.assign(job, patch); },
    // These rules are checked on the n8n route, a switch set by hand; the app route is in dispatch.engine.test.ts.
    async engine() { return { engine: "n8n" as const }; },
    ...(opts.alert ? { alert: opts.alert } : {}),
    ...(opts.strategyOnly ? { strategyOnly: async () => opts.strategyOnly!() } : {}),
  });
  /** One lease of the job, written back the way the worker's finish() does. */
  const run = async (job: ScheduledJob): Promise<JobOutcome> => {
    if (job.schedule_id) w.tables.jobStatus[job.schedule_id] = "running";
    const outcome = await runDispatch(job, deps(job));
    if (job.schedule_id && !opts.dryRun) {
      w.tables.jobStatus[job.schedule_id] = outcome.status;
      if (outcome.status === "queued" && Array.isArray((outcome.result as { runs?: unknown[] } | undefined)?.runs) && (outcome.result as { runs: unknown[] }).runs.length) w.tables.retrying.add(job.schedule_id);
    }
    if (outcome.result !== undefined) job.result = outcome.result ?? null;
    job.status = outcome.status;
    return outcome;
  };
  return { posts, saved, checks, payloadArgs, run, setTransport: (t: Transport) => { mode = t; } };
}

describe("runDispatch", () => {
  for (const order of [["competitive", "social"], ["social", "competitive"]] as const) {
    it(`holds social until a fresh competitive report completes (${order.join(" then ")})`, async () => {
      const w = world();
      const h = harness(w);
      const jobs = { competitive: jobFor("competitive"), social: jobFor("social") };
      const outcomes = [];
      for (const kind of order) outcomes.push([kind, await h.run(jobs[kind])] as const);
      // Only the competitive request went out; the social report is held.
      expect(h.posts.map((p) => p.url)).toEqual(["https://n8n.fixture/competitive"]);
      const comp = w.tables.competitive.at(-1)!;
      expect(comp.status).toBe("running");
      expect(jobs.competitive.phase).toBe("sent");
      const social = w.tables.schedules.find((s) => s.report_kind === "social")!;
      expect(social.next_run_at).toBe(DUE);
      // Either way the social schedule ends up pinned to the fresh competitive report.
      expect(outcomes.find(([k]) => k === "social")![1].status).toBe("waiting");
      expect(social.pending_competitive_report_id).toBe(comp.id);
      // The competitive report completes; the social job runs again and posts against it.
      comp.status = "complete";
      comp.date_range_start = "2026-09-01"; comp.date_range_end = "2026-09-30";
      expect((await h.run(jobs.competitive)).status).toBe("done");
      const sent = await h.run(jobs.social);
      expect(sent.status).toBe("waiting");
      const post = h.posts.find((p) => p.url.endsWith("/social"))!;
      expect(post.body.competitive_report_id).toBe(comp.id);
      // The schedule moves on only once the social report itself exists.
      expect(w.tables.schedules.find((s) => s.report_kind === "social")!.next_run_at).toBe(DUE);
      w.tables.reports.at(-1)!.status = "completed";
      expect((await h.run(jobs.social)).status).toBe("done");
      expect(w.tables.schedules.find((s) => s.report_kind === "social")!.next_run_at).toBe(NEXT);
      expect(w.tables.schedules.find((s) => s.report_kind === "competitive")!.next_run_at).toBe(NEXT);
    });
  }

  it("runs a social-only schedule against the latest complete competitive report", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w);
    const r = await h.run(jobFor("social"));
    expect(r.status).toBe("waiting");
    expect(r.reason).toBe("The report is running.");
    expect(h.posts[0].body.competitive_report_id).toBe("old-complete");
    expect(h.posts[0].body.date_range_start).toBe("2026-09-01");
    expect(w.tables.schedules[0].last_result).toBe("The report is running.");
  });

  it("uses a competitive report that completed before the social job ran", async () => {
    const w = world();
    const h = harness(w, "accept", { onCompetitivePost: () => { const c = w.tables.competitive.at(-1)!; c.status = "complete"; } });
    await h.run(jobFor("competitive"));
    const social = await h.run(jobFor("social"));
    expect(social.status).toBe("waiting");
    expect(h.posts.map((p) => p.url)).toEqual(["https://n8n.fixture/competitive", "https://n8n.fixture/social"]);
    expect(h.posts[1].body.competitive_report_id).toBe(w.tables.competitive.at(-1)!.id);
  });

  it("never holds the social report for a client with no competitor set", async () => {
    const w = world({ set: false });
    const h = harness(w);
    const comp = await h.run(jobFor("competitive"));
    const social = await h.run(jobFor("social"));
    expect(comp.status).toBe("waiting");
    expect(h.checks).toHaveLength(0);
    expect(w.tables.competitive.map((r) => r.id)).toEqual(["old-complete"]);
    // The competitive schedule stays due for its daily recheck; the social report goes out.
    expect(social.status).toBe("waiting");
    expect(h.posts.map((p) => p.url)).toEqual(["https://n8n.fixture/social"]);
    expect(w.tables.schedules.find((s) => s.report_kind === "competitive")!.next_run_at).toBe(DUE);
    expect(w.tables.notes.map((n) => n.result)).toContain("Waiting for a confirmed competitor set. The paired social report goes ahead without it.");
  });

  it("goes ahead with the social report when its competitive report did not finish", async () => {
    const w = world();
    const h = harness(w);
    await h.run(jobFor("competitive"));
    const stopped = w.tables.competitive.at(-1)!;
    stopped.status = "failed";
    const social = jobFor("social");
    expect((await h.run(social)).status).toBe("waiting");
    expect(social.result?.competitive_report_skipped).toBe(stopped.id);
    expect(w.tables.reports).toHaveLength(1);
    // Built on the latest complete analysis, never on the one that stopped.
    const post = h.posts.find((p) => p.url.endsWith("/social"))!;
    expect(post.body.competitive_report_id).toBe("old-complete");
    w.tables.reports[0].status = "completed";
    expect((await h.run(social)).status).toBe("done");
    const schedule = w.tables.schedules.find((s) => s.report_kind === "social")!;
    expect(schedule.next_run_at).toBe(NEXT);
    expect(schedule.pending_competitive_report_id).toBeNull();
  });

  it("goes ahead with the social report when its pinned competitive report is gone", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.schedules[0].pending_competitive_report_id = "deleted-report";
    const h = harness(w);
    expect((await h.run(jobFor("social"))).status).toBe("waiting");
    expect(h.posts[0].body.competitive_report_id).toBe("old-complete");
  });

  it("waits, without blocking, while the pinned competitive report is still running", async () => {
    const w = world();
    const h = harness(w);
    await h.run(jobFor("competitive"));
    const social = await h.run(jobFor("social"));
    expect(social.status).toBe("waiting");
    expect(social.reason).toMatch(/to finish/);
  });

  for (const [label, tracking, status] of [["not set up", NOT_TRACKED, "waiting"], ["linked landscape missing", MISSING, "blocked"]] as const) {
    it(`records needs tracking and creates no competitive report when RivalIQ tracking is ${label}`, async () => {
      const w = world();
      const h = harness(w, "accept", { tracking });
      const comp = await h.run(jobFor("competitive"));
      expect(comp.status).toBe(status);
      expect(comp.result?.code).toBe(tracking.ok ? undefined : tracking.code);
      expect(comp.reason).toMatch(new RegExp(`^${NEEDS_TRACKING}: `));
      expect(w.tables.notes.find((n) => n.id === "sched-competitive")!.result).toMatch(new RegExp(`^${NEEDS_TRACKING}: `));
      expect(w.tables.competitive.map((r) => r.id)).toEqual(["old-complete"]);
      expect(w.writes.filter((x) => /insert competitive|hold |analyzing /.test(x))).toEqual([]);
      expect(h.posts).toHaveLength(0);
      // The competitive schedule is not advanced, so it is checked again; the social report is not held.
      expect(w.tables.schedules.find((s) => s.report_kind === "competitive")!.next_run_at).toBe(DUE);
      expect((await h.run(jobFor("social"))).status).toBe("waiting");
      expect(h.posts.map((p) => p.url)).toEqual(["https://n8n.fixture/social"]);
    });
  }

  it("releases a social report that started waiting before the competitive check said no", async () => {
    const w = world();
    const h = harness(w, "accept", { tracking: NOT_TRACKED });
    const first = await h.run(jobFor("social"));
    expect(first.status).toBe("waiting");
    await h.run(jobFor("competitive"));
    expect(w.tables.released).toEqual(["sched-social"]);
    await h.run(jobFor("social"));
    expect(h.posts.map((p) => p.url)).toEqual(["https://n8n.fixture/social"]);
  });

  it("retries a RivalIQ check that could not be made, then blocks and lets the social report go", async () => {
    const w = world();
    const h = harness(w, "accept", { tracking: BUSY });
    const first = await h.run(jobFor("competitive", { attempts: 1 }));
    expect(first.status).toBe("queued");
    expect(first.available_at).toBe(new Date(NOW.getTime() + RETRY_MINUTES * 60000).toISOString());
    // A queued competitive job may still start, so the social report waits for it.
    expect((await h.run(jobFor("social"))).status).toBe("waiting");
    const last = await h.run(jobFor("competitive", { attempts: 3 }));
    expect(last.status).toBe("blocked");
    expect(w.tables.competitive.map((r) => r.id)).toEqual(["old-complete"]);
    expect(w.tables.released).toEqual(["sched-social"]);
    await h.run(jobFor("social"));
    expect(h.posts.map((p) => p.url)).toEqual(["https://n8n.fixture/social"]);
  });

  it("does not repeat the tracking check when it resumes a prepared competitive report", async () => {
    const w = world({ kinds: ["competitive"] });
    w.tables.competitive.push({ id: "comp-1", client_id: "client-1", status: "running", date_range_start: "2026-09-01", date_range_end: "2026-09-30", set_id: "set-1", created_at: "2026-10-07T07:16:00.000Z" });
    const h = harness(w, "accept", { tracking: NOT_TRACKED });
    const r = await h.run(jobFor("competitive", { phase: "prepared", report_id: "comp-1", attempts: 2, result: { set_id: "set-1", attempt_started_at: "2026-10-07T07:16:00.000Z", range: { start: "2026-09-01", end: "2026-09-30" } } }));
    expect(r.status).toBe("waiting");
    expect(h.checks).toHaveLength(0);
  });

  it("keeps the competitive report period when the social report is released later", async () => {
    const w = world();
    const h = harness(w);
    await h.run(jobFor("competitive"));
    const comp = w.tables.competitive.at(-1)!;
    Object.assign(comp, { status: "complete", date_range_start: "2026-07-01", date_range_end: "2026-07-31" });
    await h.run(jobFor("social"));
    const post = h.posts.find((p) => p.url.endsWith("/social"))!;
    expect([post.body.date_range_start, post.body.date_range_end]).toEqual(["2026-07-01", "2026-07-31"]);
  });

  it("records each phase before the step that needs it", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive", { stagger_seconds: 150 });
    const r = await h.run(job);
    expect(r.status).toBe("waiting");
    expect(h.saved.map((s) => s.phase)).toEqual(["prepared", "posting", "sent"]);
    expect(h.saved[0].report_id).toBe(w.tables.competitive.at(-1)!.id);
    expect(h.posts[0].body.stagger_seconds).toBe(150);
    expect(h.posts[0].body.attempt_started_at).toBe(w.tables.competitive.at(-1)!.created_at);
    expect(job.report_id).toBe(w.tables.competitive.at(-1)!.id);
  });

  it("reuses the report a job prepared before it was interrupted", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.reports.push({ id: "social-0", client_id: "client-1", status: "running", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: DUE });
    const h = harness(w);
    const r = await h.run(jobFor("social", { phase: "prepared", report_id: "social-0", attempts: 2, result: { range: { start: "2026-09-01", end: "2026-09-30" } } }));
    expect(r.status).toBe("waiting");
    expect(w.tables.reports).toHaveLength(1);
    expect(h.posts[0].body.report_id).toBe("social-0");
  });

  it("starts over with a new report when the prepared one was closed meanwhile, and takes the closed one away", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.reports.push({ id: "social-closed", client_id: "client-1", status: "failed", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: DUE });
    const h = harness(w);
    const r = await h.run(jobFor("social", { phase: "prepared", report_id: "social-closed", attempts: 2 }));
    expect(r.status).toBe("waiting");
    expect(w.tables.reports.map((x) => x.id)).toEqual(["social-0"]);
    expect(h.posts[0].body.report_id).toBe("social-0");
  });

  it("pins the social report again when a prepared competitive dispatch resumes", async () => {
    const w = world();
    w.tables.competitive.push({ id: "comp-1", client_id: "client-1", status: "running", date_range_start: "2026-09-01", date_range_end: "2026-09-30", set_id: "set-1", created_at: "2026-10-07T07:16:00.000Z" });
    const h = harness(w);
    const r = await h.run(jobFor("competitive", { phase: "prepared", report_id: "comp-1", attempts: 2, result: { set_id: "set-1", attempt_started_at: "2026-10-07T07:16:00.000Z", range: { start: "2026-09-01", end: "2026-09-30" } } }));
    expect(r.status).toBe("waiting");
    expect(w.tables.competitive).toHaveLength(2);
    expect(w.tables.schedules.find((s) => s.report_kind === "social")!.pending_competitive_report_id).toBe("comp-1");
    expect(h.posts[0].body.attempt_started_at).toBe("2026-10-07T07:16:00.000Z");
  });

  it("blocks without creating a report when it keeps stopping before the request", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w);
    const r = await h.run(jobFor("social", { attempts: 4 }));
    expect(r.status).toBe("blocked");
    expect(w.tables.reports).toHaveLength(0);
    expect(h.posts).toHaveLength(0);
  });

  it("skips a schedule that was turned off, archived or moved on", async () => {
    const off = world({ kinds: ["social"] });
    off.tables.schedules[0].is_active = false;
    expect((await harness(off).run(jobFor("social"))).status).toBe("skipped");
    const archived = world({ kinds: ["social"] });
    archived.tables.clients[0].archived_at = "2026-10-01";
    expect((await harness(archived).run(jobFor("social"))).status).toBe("skipped");
    const moved = world({ kinds: ["social"] });
    moved.tables.schedules[0].next_run_at = NEXT;
    const r = await harness(moved).run(jobFor("social"));
    expect(r.status).toBe("skipped");
    expect(moved.tables.reports).toHaveLength(0);
  });

  it("blocks, without a report, when a webhook URL is missing", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.webhooks.social = null;
    const r = await harness(w).run(jobFor("social"));
    expect(r.status).toBe("blocked");
    expect(r.reason).toMatch(/not configured/);
    expect(w.tables.reports).toHaveLength(0);
  });

  it("dry run builds every payload and writes nothing", async () => {
    const w = world();
    const h = harness(w, "accept", { dryRun: true });
    const comp = await h.run(jobFor("competitive"));
    const social = await h.run(jobFor("social"));
    expect(w.writes).toEqual([]);
    expect(h.posts).toHaveLength(0);
    expect(h.saved).toHaveLength(0);
    expect(comp.result?.payload_keys).toContain("set_id");
    // The social report would wait for the competitive analysis, and its payload still builds.
    expect(social.status).toBe("waiting");
    expect(social.result?.payload_keys).toContain("competitive_report_id");
  });
});

describe("a report that does not finish", () => {
  it("waits 30 minutes after the first run, doubling each time, at most a day", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 12].map(retryWaitMinutes)).toEqual([30, 60, 120, 240, 480, 960, 1440, 1440]);
    expect(nextRunOfOccurrence(1, NOW, NEXT)!.toISOString()).toBe(at(30).toISOString());
    // The last run starts in time to finish before the schedule's next run.
    const late = new Date(Date.parse(NEXT) - 5 * 3_600_000);
    expect(nextRunOfOccurrence(9, late, NEXT)!.toISOString()).toBe(new Date(Date.parse(NEXT) - LAST_RUN_LEAD_MINUTES * 60000).toISOString());
    expect(nextRunOfOccurrence(9, new Date(Date.parse(NEXT) - 2 * 3_600_000), NEXT)).toBeNull();
  });

  it("is taken away and runs again when the workflow reports it did not finish", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w);
    const job = jobFor("social");
    expect((await h.run(job)).status).toBe("waiting");
    const first = w.tables.reports[0];
    first.status = "failed";
    first.error = "Sprout answered 502";
    const again = await h.run(job);
    // Nothing shows a run that did not finish, and the schedule keeps waiting on this occurrence.
    expect(w.tables.reports).toHaveLength(0);
    expect(again).toMatchObject({ status: "queued", deferred: true, available_at: at(30).toISOString() });
    expect(job.phase).toBeNull();
    expect(job.report_id).toBeNull();
    expect(w.tables.schedules[0]).toMatchObject({ next_run_at: DUE, last_result: null });
    expect(JSON.stringify(job.result)).toMatch(/Sprout answered 502/);
    // The next run makes a new report, for the same period; once it exists the schedule moves on.
    w.tables.clock = at(31);
    expect((await h.run(job)).status).toBe("waiting");
    expect(w.tables.reports.map((r) => r.id)).toEqual(["social-1"]);
    expect(h.posts.map((p) => p.body.date_range_start)).toEqual(["2026-09-01", "2026-09-01"]);
    w.tables.reports[0].status = "completed";
    expect((await h.run(job)).status).toBe("done");
    expect(w.tables.schedules[0]).toMatchObject({ next_run_at: NEXT, last_result: "The report ran." });
    expect((job.result as { runs: Array<{ outcome: string }> }).runs.map((r) => r.outcome)).toEqual(["stopped", "ran"]);
  });

  it("is taken away and runs again when the workflow stops answering for 90 minutes", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w);
    const job = jobFor("social");
    await h.run(job);
    w.tables.clock = at(60);
    expect((await h.run(job)).status).toBe("waiting");
    expect(w.tables.reports).toHaveLength(1);
    w.tables.clock = at(91);
    const again = await h.run(job);
    expect(again.status).toBe("queued");
    expect(w.tables.reports).toHaveLength(0);
  });

  it("runs again later when the workflow refuses the request", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w, "reject");
    const r = await h.run(jobFor("social"));
    expect(r).toMatchObject({ status: "queued", available_at: at(30).toISOString() });
    expect(w.tables.reports).toHaveLength(0);
    expect(w.tables.schedules[0].next_run_at).toBe(DUE);
    expect(w.tables.notes.some((n) => /error|fail/i.test(n.result ?? ""))).toBe(false);
  });

  it("sends an unanswered request again for the same report, never making a second one", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w, "throw");
    const job = jobFor("social");
    const r = await h.run(job);
    expect(r).toMatchObject({ status: "queued", available_at: at(RETRY_MINUTES).toISOString(), deferred: true });
    expect(job.phase).toBe("posting");
    expect(w.tables.reports).toHaveLength(1);
    h.setTransport("accept");
    w.tables.clock = at(RETRY_MINUTES);
    expect((await h.run(job)).status).toBe("waiting");
    expect(w.tables.reports).toHaveLength(1);
    expect(h.posts.map((p) => p.body.report_id)).toEqual(["social-0", "social-0"]);
    expect(job.phase).toBe("sent");
  });

  it("does not send again when the interrupted request's report already finished", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.reports.push({ id: "social-0", client_id: "client-1", status: "completed", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: DUE });
    const h = harness(w);
    const r = await h.run(jobFor("social", { phase: "posting", report_id: "social-0", attempts: 2, result: { range: { start: "2026-09-01", end: "2026-09-30" }, runs: [{ report_id: "social-0", started_at: DUE }] } }));
    expect(r.status).toBe("done");
    expect(h.posts).toHaveLength(0);
    expect(w.tables.schedules[0].next_run_at).toBe(NEXT);
  });

  it("unpins and releases the social report when a competitive run does not finish", async () => {
    const w = world();
    const h = harness(w);
    const comp = jobFor("competitive");
    await h.run(comp);
    const social = jobFor("social");
    expect((await h.run(social)).status).toBe("waiting");
    w.tables.competitive.at(-1)!.status = "failed";
    expect((await h.run(comp)).status).toBe("queued");
    expect(w.tables.competitive.map((r) => r.id)).toEqual(["old-complete"]);
    expect(w.tables.setStatus["set-1"]).toBe("complete");
    expect(w.tables.schedules.find((s) => s.report_kind === "social")!.pending_competitive_report_id).toBeNull();
    expect(w.tables.released).toEqual(["sched-social"]);
    // A competitive job between runs never holds the social report.
    expect((await h.run(social)).status).toBe("waiting");
    expect(h.posts.at(-1)!.url).toBe("https://n8n.fixture/social");
    expect(h.posts.at(-1)!.body.competitive_report_id).toBe("old-complete");
  });

  it("closes quietly when no run fits before the schedule's next run, and that run takes over", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w);
    const job = jobFor("social");
    w.tables.clock = new Date(Date.parse(NEXT) - 2 * 3_600_000);
    await h.run(job);
    w.tables.reports[0].status = "failed";
    const r = await h.run(job);
    expect(r.status).toBe("skipped");
    expect(w.tables.reports).toHaveLength(0);
    expect(w.tables.schedules[0]).toMatchObject({ next_run_at: NEXT, last_result: null });
    expect(w.writes).toContain("close sched-social");
  });

  it("runs again when the worker keeps stopping after the report was made", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.reports.push({ id: "social-0", client_id: "client-1", status: "running", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: DUE });
    const h = harness(w);
    const r = await h.run(jobFor("social", { phase: "prepared", report_id: "social-0", attempts: 4, result: { range: { start: "2026-09-01", end: "2026-09-30" }, runs: [{ report_id: "social-0", started_at: DUE }] } }));
    expect(r.status).toBe("queued");
    expect(w.tables.reports).toHaveLength(0);
    expect(w.tables.schedules[0].next_run_at).toBe(DUE);
  });
});

describe("makePoster", () => {
  it("sends the workflow secret with every dispatch", async () => {
    const seen: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const post = makePoster("the-secret", async (url, init) => { seen.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body) }); return new Response("{}", { status: 200 }); });
    const r = await post("https://n8n.fixture/social", { a: 1 });
    expect(r).toEqual({ ok: true, status: 200 });
    expect(seen[0].headers["X-Socialytics-Secret"]).toBe("the-secret");
    expect(JSON.parse(seen[0].body)).toEqual({ a: 1 });
  });
});

/** A run a person asked for: a dispatch job with no schedule, its kind and period on the payload (run-report). */
function manualJob(kind: "competitive" | "social", over: Partial<ScheduledJob> = {}): ScheduledJob {
  return jobFor(kind, {
    id: `manual-${kind}`, schedule_id: null, occurrence: null, priority: 15, created_at: NOW.toISOString(),
    payload: { run: "manual", kind, range: { start: "2026-08-01", end: "2026-08-31" }, requested_by: "person-1", requested_at: NOW.toISOString() },
    result: { range: { start: "2026-08-01", end: "2026-08-31" } },
    ...over,
  });
}

describe("a manual run follows the scheduled path", () => {
  it("reads only a well-formed manual payload", () => {
    expect(manualRun(manualJob("social"))).toMatchObject({ kind: "social", range: { start: "2026-08-01", end: "2026-08-31" }, requested_by: "person-1" });
    expect(manualRun(jobFor("social"))).toBeNull();
    expect(manualRun({ schedule_id: null, created_at: DUE, payload: { run: "manual", kind: "other", range: { start: "a", end: "b" } } })).toBeNull();
  });

  it("has no trend switch: a request that still carries skip_trends is read and run like one that does not", async () => {
    const older = manualJob("social", { payload: { ...manualJob("social").payload, skip_trends: true } });
    expect(manualRun(older)).not.toHaveProperty("skip_trends");
    expect(manualRun(manualJob("social"))).not.toHaveProperty("skip_trends");
    const w = world();
    const h = harness(w);
    await h.run(older);
    expect(h.payloadArgs).toHaveLength(1);
    expect(h.payloadArgs[0]).not.toHaveProperty("skipTrends");
    expect(h.payloadArgs[0]).toMatchObject({ reportId: w.tables.reports[0].id, range: { start: "2026-08-01", end: "2026-08-31" }, scheduled: false });
    // It builds the same request a plain one does.
    const hp = harness(world());
    await hp.run(manualJob("social"));
    expect(Object.keys(hp.payloadArgs[0]).sort()).toEqual(Object.keys(h.payloadArgs[0]).sort());
  });

  it("makes the person's report for their period and touches no schedule", async () => {
    const w = world();
    const h = harness(w);
    const job = manualJob("social");
    expect((await h.run(job)).status).toBe("waiting");
    const report = w.tables.reports[0];
    expect(report).toMatchObject({ date_range_start: "2026-08-01", date_range_end: "2026-08-31", created_by: "person-1" });
    expect(h.posts[0].body).toMatchObject({ report_id: report.id, date_range_start: "2026-08-01" });
    report.status = "completed";
    expect((await h.run(job)).status).toBe("done");
    // No schedule moved, was noted or was held for it.
    expect(w.tables.schedules.map((s) => s.next_run_at)).toEqual([DUE, DUE]);
    expect(w.tables.notes).toEqual([]);
    expect(w.writes.filter((x) => /advance|close|note|hold/.test(x))).toEqual([]);
  });

  it("runs again on its own when it does not finish, as a schedule's run does", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w);
    const job = manualJob("social");
    await h.run(job);
    w.tables.reports[0].status = "failed";
    const again = await h.run(job);
    expect(again).toMatchObject({ status: "queued", deferred: true, available_at: at(30).toISOString() });
    expect(w.tables.reports).toHaveLength(0);
    w.tables.clock = at(31);
    expect((await h.run(job)).status).toBe("waiting");
    expect(w.tables.reports).toHaveLength(1);
  });

  it("waits for tracking without noting a schedule, and ends quietly when its window has passed", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w, "accept", { tracking: NOT_TRACKED });
    const job = manualJob("competitive");
    const waiting = await h.run(job);
    expect(waiting.status).toBe("waiting");
    expect(w.tables.competitive.map((r) => r.id)).toEqual(["old-complete"]);
    expect(w.tables.notes).toEqual([]);
    w.tables.clock = new Date(NOW.getTime() + MANUAL_RUN_DAYS * 86_400_000);
    expect((await h.run(job)).status).toBe("skipped");
  });

  it("does not hold the due social report for a manual competitive analysis", async () => {
    const w = world();
    const h = harness(w);
    expect((await h.run(manualJob("competitive"))).status).toBe("waiting");
    expect(w.tables.schedules.find((s) => s.report_kind === "social")!.pending_competitive_report_id).toBeNull();
  });
});

describe("a held competitive analysis", () => {
  it(`is made again once a day, ${HELD_REDOS} times, and then the schedule moves on`, async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive");
    for (let redo = 1; redo <= HELD_REDOS; redo++) {
      expect((await h.run(job)).status).toBe("waiting");
      const run = w.tables.competitive.at(-1)!;
      Object.assign(run, { status: "complete", held: true });
      const again = await h.run(job);
      // Kept for staff; the schedule waits on the occurrence; the next run is a day later.
      expect(again).toMatchObject({ status: "queued", deferred: true, available_at: new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000).toISOString() });
      expect(w.tables.competitive.some((r) => r.id === run.id)).toBe(true);
      expect(w.tables.schedules[0].next_run_at).toBe(DUE);
      expect(job.report_id).toBeNull();
      w.tables.clock = new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000);
    }
    expect((await h.run(job)).status).toBe("waiting");
    Object.assign(w.tables.competitive.at(-1)!, { status: "complete", held: true });
    expect((await h.run(job)).status).toBe("done");
    expect(w.tables.schedules[0].next_run_at).toBe(NEXT);
    expect((job.result as { runs: Array<{ outcome: string }> }).runs.map((r) => r.outcome)).toEqual(new Array(HELD_REDOS + 1).fill("held"));
  });

  it("ends the redos as soon as a run passes its checks", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive");
    await h.run(job);
    Object.assign(w.tables.competitive.at(-1)!, { status: "complete", held: true });
    expect((await h.run(job)).status).toBe("queued");
    w.tables.clock = new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000);
    await h.run(job);
    w.tables.competitive.at(-1)!.status = "complete";
    expect((await h.run(job)).status).toBe("done");
    expect((job.result as { runs: Array<{ outcome: string }> }).runs.map((r) => r.outcome)).toEqual(["held", "ran"]);
  });
});

describe("the dispatch writes its redo decision on the held row", () => {
  it("writes queued with the redo's time on each held run it makes again, and none on the run whose redos are used up", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive");
    for (let redo = 1; redo <= HELD_REDOS; redo++) {
      await h.run(job);
      const run = w.tables.competitive.at(-1)!;
      Object.assign(run, { status: "complete", held: true });
      await h.run(job);
      expect(run.redo).toMatchObject({ queued: true, available_at: new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000).toISOString(), decided_at: w.tables.clock.toISOString() });
      w.tables.clock = new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000);
    }
    await h.run(job);
    const last = w.tables.competitive.at(-1)!;
    Object.assign(last, { status: "complete", held: true });
    expect((await h.run(job)).status).toBe("done");
    expect(last.redo).toMatchObject({ queued: false, decided_at: w.tables.clock.toISOString() });
    expect(last.redo?.available_at ?? null).toBeNull();
  });

  it("writes none on the held run whose redo passed, and nothing on a run that passed", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive");
    await h.run(job);
    const first = w.tables.competitive.at(-1)!;
    Object.assign(first, { status: "complete", held: true });
    await h.run(job);
    expect(first.redo?.queued).toBe(true);
    w.tables.clock = new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000);
    await h.run(job);
    const second = w.tables.competitive.at(-1)!;
    second.status = "complete";
    expect((await h.run(job)).status).toBe("done");
    expect(first.redo?.queued).toBe(false);
    expect(second.redo).toBeUndefined();
  });

  it("writes none on every earlier held run still marked queued once a later run of the occurrence passes", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive");
    const held: Array<ReturnType<typeof w.tables.competitive.at>> = [];
    for (let n = 0; n < 2; n++) {
      await h.run(job);
      const run = w.tables.competitive.at(-1)!;
      Object.assign(run, { status: "complete", held: true });
      await h.run(job);
      held.push(run);
      w.tables.clock = new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000);
    }
    await h.run(job);
    const passed = w.tables.competitive.at(-1)!;
    passed.status = "complete";
    expect((await h.run(job)).status).toBe("done");
    expect(held.map((r) => r?.redo?.queued)).toEqual([false, false]);
    expect(passed.redo).toBeUndefined();
  });

  it("writes none on the queued held run when the schedule is turned off before its redo", async () => {
    const w = world({ kinds: ["competitive"] });
    const h = harness(w);
    const job = jobFor("competitive");
    await h.run(job);
    const run = w.tables.competitive.at(-1)!;
    Object.assign(run, { status: "complete", held: true });
    await h.run(job);
    expect(run.redo?.queued).toBe(true);
    w.tables.schedules[0].is_active = false;
    w.tables.clock = new Date(w.tables.clock.getTime() + HELD_REDO_MINUTES * 60000);
    expect((await h.run(job)).status).toBe("skipped");
    expect(run.redo?.queued).toBe(false);
  });

  it("adds the decision beside the stored analysis, on a complete row only", async () => {
    const calls: Array<{ op: string; filters: string[]; patch?: Record<string, unknown> }> = [];
    const stored = { report_data: { aggregates: { companies: [] }, ai_analysis: { summary: "x" } } };
    const db = {
      from: (table: string) => {
        const call = { op: "select", filters: [table] as string[], patch: undefined as Record<string, unknown> | undefined };
        calls.push(call);
        const chain: Record<string, unknown> = {
          select: () => chain,
          update: (patch: Record<string, unknown>) => { call.op = "update"; call.patch = patch; return chain; },
          eq: (k: string, v: string) => { call.filters.push(`${k}=${v}`); return chain; },
          in: (k: string, v: string[]) => { call.filters.push(`${k} in ${v.join(",")}`); return chain; },
          maybeSingle: async () => ({ data: stored, error: null }),
          then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
        };
        return chain;
      },
    };
    const redo = { queued: true, available_at: "2026-11-08T07:00:00.000Z", decided_at: "2026-11-07T07:00:00.000Z" };
    await makeDispatchStore(db as never).recordRedo("comp-9", redo);
    const update = calls.find((c) => c.op === "update")!;
    expect(update.patch).toEqual({ report_data: { ...stored.report_data, redo } });
    expect(update.filters).toEqual(["competitive_reports", "id=comp-9", "status in complete,completed"]);
  });

  it.each([[null], [[{ aggregates: {} }]]])("writes nothing when the stored analysis is not a plain object (%j)", async (stored) => {
    const updates: unknown[] = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (patch: unknown) => { updates.push(patch); return chain; },
      eq: () => chain,
      in: () => chain,
      maybeSingle: async () => ({ data: { report_data: stored }, error: null }),
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
    };
    await makeDispatchStore({ from: () => chain } as never).recordRedo("comp-9", { queued: false, decided_at: "2026-11-07T07:00:00.000Z" });
    expect(updates).toEqual([]);
  });

  it("writes nothing on a dry run", async () => {
    const w = world({ kinds: ["competitive"] });
    const job = jobFor("competitive");
    await harness(w).run(job);
    const run = w.tables.competitive.at(-1)!;
    Object.assign(run, { status: "complete", held: true });
    await harness(w, "accept", { dryRun: true }).run(job);
    expect(run.redo).toBeUndefined();
  });
});

describe("one Slack alert for a report still not made after a day", () => {
  const HOUR = 3_600_000;
  const MIN = 60_000;
  const SOCIAL_PAGE = "https://socialytics.moburst.com/clients/client-1/reports";
  const COMPETITIVE_PAGE = "https://socialytics.moburst.com/clients/client-1/competitive/reports";
  const stuck = (kind: "social" | "competitive", period: string, reason: string) =>
    `${LITAL_SLACK} The ${kind} report for Fixture (${period}) still isn't ready a day after the first try. Reason: ${reason}. ${kind === "social" ? SOCIAL_PAGE : COMPETITIVE_PAGE}`;
  const ready = (kind: "social" | "competitive", period: string) =>
    `${LITAL_SLACK} The ${kind} report for Fixture (${period}) is ready now. ${kind === "social" ? SOCIAL_PAGE : COMPETITIVE_PAGE}`;
  /** Each message with the time it went out. */
  const collect = (w: ReturnType<typeof world>) => {
    const sent: Array<{ at: string; text: string }> = [];
    return { sent, alert: async (text: string) => { sent.push({ at: w.tables.clock.toISOString(), text }); return true; } };
  };
  type H = ReturnType<typeof harness>;
  /** The latest social report stops; the lease that finds it at this time runs it again later. */
  const stopAt = async (w: ReturnType<typeof world>, h: H, job: ScheduledJob, when: Date) => {
    w.tables.clock = when;
    w.tables.reports.at(-1)!.status = "failed";
    const again = await h.run(job);
    expect(again.status).toBe("queued");
    return again;
  };
  /** Leases at each queued time (alert-only leases included) until a run starts. */
  const untilRunning = async (w: ReturnType<typeof world>, h: H, job: ScheduledJob, out: JobOutcome) => {
    while (out.status === "queued") {
      w.tables.clock = new Date(out.available_at!);
      out = await h.run(job);
    }
    expect(out.status).toBe("waiting");
    return out;
  };

  /** A social report whose every run stops a minute after it starts, until `until`. */
  async function quickFailures(withAlert: boolean, until: number) {
    const w = world({ kinds: ["social"] });
    const slack = collect(w);
    const h = harness(w, "accept", withAlert ? { alert: slack.alert } : {});
    const job = jobFor("social");
    const starts: string[] = [];
    const leases: Array<{ at: string; out: JobOutcome; reports: number }> = [];
    let out = await h.run(job);
    starts.push(w.tables.clock.toISOString());
    while (w.tables.clock.getTime() < NOW.getTime() + until) {
      if (out.status === "waiting") {
        w.tables.clock = new Date(w.tables.clock.getTime() + MIN);
        w.tables.reports.at(-1)!.status = "failed";
      } else {
        w.tables.clock = new Date(out.available_at!);
      }
      const reports = w.tables.reports.length;
      out = await h.run(job);
      leases.push({ at: w.tables.clock.toISOString(), out, reports: w.tables.reports.length - reports });
      if (out.status === "waiting") starts.push(w.tables.clock.toISOString());
    }
    return { w, h, job, slack, starts, leases };
  }

  it("counts a day from when the occurrence's first run started", () => {
    expect(ALERT_AFTER_MINUTES).toBe(24 * 60);
  });

  it("alerts a report that keeps stopping at exactly a day after its first run started, and the runs keep their times", async () => {
    const plain = await quickFailures(false, 40 * HOUR);
    const alerted = await quickFailures(true, 40 * HOUR);
    const day = new Date(NOW.getTime() + 24 * HOUR).toISOString();
    expect(alerted.slack.sent).toEqual([{ at: day, text: stuck("social", "September 2026", "the n8n workflow did not finish it") }]);
    // Without the alert the next run would start at 31.6 hours; it still does.
    expect(alerted.starts).toEqual(plain.starts);
    expect(plain.starts).toContain(new Date(NOW.getTime() + 1896 * MIN).toISOString());
    // The lease at the day only alerted: no run started, the next run's time is kept, and it does not count as an attempt.
    const lease = alerted.leases.find((l) => l.at === day)!;
    expect(lease.reports).toBe(0);
    expect(lease.out).toMatchObject({ status: "queued", deferred: true, available_at: new Date(NOW.getTime() + 1896 * MIN).toISOString() });
    expect(alerted.h.posts.length).toBe(plain.h.posts.length);
    expect(plain.leases.map((l) => l.at)).not.toContain(day);
    expect(alerted.job.result?.alerted_at).toBe(day);
    expect(alerted.job.result?.alert_due_at).toBeUndefined();
  });

  it("does not count the alert's lease as an attempt", async () => {
    const { job, leases } = await quickFailures(true, 25 * HOUR);
    const lease = leases.find((l) => l.at === new Date(NOW.getTime() + 24 * HOUR).toISOString())!;
    // The worker's finish() gives back the attempt the lease took for a deferred outcome.
    const patches: Array<Record<string, unknown>> = [];
    const db = { from: () => ({ update: (patch: Record<string, unknown>) => { patches.push(patch); return { eq: async () => ({ data: null, error: null }) }; } }) };
    await makeJobStore(db as never).finish({ ...job, attempts: 2 }, lease.out);
    expect(patches[0]).toMatchObject({ status: "queued", attempts: 1 });
  });

  it("alerts once, keeps alerted_at through every later run, and sends one ready message when the report is made", async () => {
    const { w, h, job, slack } = await quickFailures(true, 40 * HOUR);
    expect(slack.sent).toHaveLength(1);
    const alertedAt = job.result?.alerted_at;
    let out: JobOutcome = await stopAt(w, h, job, new Date(w.tables.clock.getTime() + MIN));
    out = await untilRunning(w, h, job, out);
    out = await stopAt(w, h, job, new Date(w.tables.clock.getTime() + HOUR));
    expect(slack.sent).toHaveLength(1);
    expect(job.result?.alerted_at).toBe(alertedAt);
    await untilRunning(w, h, job, out);
    w.tables.reports.at(-1)!.status = "completed";
    expect((await h.run(job)).status).toBe("done");
    expect(slack.sent.map((m) => m.text)).toEqual([stuck("social", "September 2026", "the n8n workflow did not finish it"), ready("social", "September 2026")]);
    expect(w.tables.schedules[0].next_run_at).toBe(NEXT);
  });

  it("never alerts for a report made at 23 hours, even after runs that stopped", async () => {
    const w = world({ kinds: ["social"] });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert });
    const job = jobFor("social");
    await h.run(job);
    let out = await stopAt(w, h, job, new Date(NOW.getTime() + HOUR));
    out = await untilRunning(w, h, job, out);
    out = await stopAt(w, h, job, new Date(NOW.getTime() + 20 * HOUR));
    await untilRunning(w, h, job, out);
    w.tables.clock = new Date(NOW.getTime() + 23 * HOUR);
    w.tables.reports.at(-1)!.status = "completed";
    expect((await h.run(job)).status).toBe("done");
    expect(slack.sent).toEqual([]);
    expect(job.result?.alerted_at).toBeUndefined();
  });

  it("posts nothing and keeps nothing without the webhook; once it is set, the next run that stops alerts", async () => {
    const w = world({ kinds: ["social"] });
    let webhook: string | undefined;
    const posted: string[] = [];
    const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => { posted.push(JSON.parse(String(init!.body)).text); return new Response("ok"); };
    const h = harness(w, "accept", { alert: (text) => postIssue(webhook, text, fetchImpl as typeof fetch) });
    const job = jobFor("social");
    await h.run(job);
    // Stopped at 23h45: the next run is at 24h15, so the job is first leased at the day for the alert.
    let out = await stopAt(w, h, job, new Date(NOW.getTime() + 23 * HOUR + 45 * MIN));
    expect(out.available_at).toBe(new Date(NOW.getTime() + 24 * HOUR).toISOString());
    w.tables.clock = new Date(out.available_at!);
    out = await h.run(job);
    // Tried, nothing posted, nothing recorded, and never leased again for it; the run keeps its time.
    expect(out).toMatchObject({ status: "queued", deferred: true, available_at: new Date(NOW.getTime() + 24 * HOUR + 15 * MIN).toISOString() });
    expect(posted).toEqual([]);
    expect(job.result?.alerted_at).toBeUndefined();
    expect(job.result?.alert_due_at).toBeUndefined();
    // The report keeps running again, as before.
    out = await untilRunning(w, h, job, out);
    webhook = "https://hooks.slack.test/services/fixture";
    out = await stopAt(w, h, job, new Date(w.tables.clock.getTime() + HOUR));
    expect(posted).toEqual([stuck("social", "September 2026", "the n8n workflow did not finish it")]);
    expect(job.result?.alerted_at).toBe(w.tables.clock.toISOString());
    out = await untilRunning(w, h, job, out);
    await stopAt(w, h, job, new Date(w.tables.clock.getTime() + HOUR));
    expect(posted).toHaveLength(1);
  });

  it("sends no alert for an occurrence a person moved before the alert's lease: the lease skips it quietly (final review)", async () => {
    const w = world({ kinds: ["social"] });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert });
    const job = jobFor("social");
    await h.run(job);
    // Stopped at 23h45: the next run is at 24h15, so the job is first leased at the day for the alert.
    let out = await stopAt(w, h, job, new Date(NOW.getTime() + 23 * HOUR + 45 * MIN));
    expect(out.available_at).toBe(new Date(NOW.getTime() + 24 * HOUR).toISOString());
    // A person moves the schedule meanwhile: this occurrence will not run again.
    w.tables.schedules[0].next_run_at = "2026-10-21T07:00:00.000Z";
    w.tables.clock = new Date(out.available_at!);
    out = await h.run(job);
    expect(out).toMatchObject({ status: "skipped" });
    expect(out.reason).toContain("The schedule moved");
    expect(slack.sent).toEqual([]);
  });

  it("an alert that fails changes nothing about the run and keeps nothing", async () => {
    const plain = world({ kinds: ["social"] });
    const ph = harness(plain);
    const pj = jobFor("social");
    await ph.run(pj);
    const expected = await stopAt(plain, ph, pj, new Date(NOW.getTime() + 25 * HOUR));

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = world({ kinds: ["social"] });
    const h = harness(w, "accept", { alert: async () => { throw new Error("Slack is down"); } });
    const job = jobFor("social");
    await h.run(job);
    const outcome = await stopAt(w, h, job, new Date(NOW.getTime() + 25 * HOUR));
    expect(outcome).toEqual(expected);
    expect(job.result?.alerted_at).toBeUndefined();
    expect(w.writes).toEqual(plain.writes);
    expect(warn.mock.calls.map((c) => c.join(" "))).toEqual([expect.stringContaining("was not sent (Error)")]);
    warn.mockRestore();
  });

  it("names a competitive report and links the client's competitive reports page", async () => {
    const w = world({ kinds: ["competitive"] });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert });
    const job = jobFor("competitive");
    await h.run(job);
    w.tables.clock = new Date(NOW.getTime() + 25 * HOUR);
    w.tables.competitive.at(-1)!.status = "failed";
    expect((await h.run(job)).status).toBe("queued");
    expect(slack.sent.map((m) => m.text)).toEqual([stuck("competitive", "September 2026", "the n8n workflow did not finish it")]);
  });

  it("a manual run alerts the same way, for the person's period", async () => {
    const w = world({ kinds: ["social"] });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert });
    const job = manualJob("social");
    await h.run(job);
    await stopAt(w, h, job, new Date(NOW.getTime() + 25 * HOUR));
    expect(slack.sent.map((m) => m.text)).toEqual([stuck("social", "August 2026", "the n8n workflow did not finish it")]);
  });

  it("a dry run never alerts", async () => {
    const w = world({ kinds: ["social"] });
    w.tables.reports.push({ id: "social-0", client_id: "client-1", status: "failed", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: DUE });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert, dryRun: true });
    const r = await h.run(jobFor("social", { phase: "sent", report_id: "social-0", result: { range: { start: "2026-09-01", end: "2026-09-30" }, runs: [{ report_id: "social-0", started_at: new Date(NOW.getTime() - 48 * HOUR).toISOString() }] } }));
    expect(r.status).toBe("waiting");
    expect(slack.sent).toEqual([]);
  });

  it("keeps the runs and the alert when RivalIQ cannot be asked until the job blocks: no second alert, one ready message", async () => {
    const w = world({ kinds: ["competitive"] });
    const slack = collect(w);
    const opts: { alert: (text: string) => Promise<boolean>; tracking: LandscapeCheck } = { alert: slack.alert, tracking: TRACKED };
    const h = harness(w, "accept", opts);
    const job = jobFor("competitive");
    await h.run(job);
    w.tables.clock = new Date(NOW.getTime() + 25 * HOUR);
    w.tables.competitive.at(-1)!.status = "failed";
    const again = await h.run(job);
    expect(slack.sent).toHaveLength(1);
    // RivalIQ is busy until the attempts are used up: blocked, with the memory kept.
    opts.tracking = BUSY;
    w.tables.clock = new Date(again.available_at!);
    expect((await h.run(job)).status).toBe("queued");
    Object.assign(job, { attempts: 3 });
    const blocked = await h.run(job);
    expect(blocked.status).toBe("blocked");
    expect(blocked.result).toMatchObject({ code: BUSY.ok ? undefined : BUSY.code, alerted_at: slack.sent[0].at, runs: [expect.objectContaining({ report_id: "comp-1" })] });
    // Put back in the queue the next day; the next run is found stopped more than a day after it started.
    Object.assign(job, { attempts: 1, status: "queued" });
    opts.tracking = TRACKED;
    w.tables.clock = new Date(NOW.getTime() + 50 * HOUR);
    expect((await h.run(job)).status).toBe("waiting");
    w.tables.clock = new Date(NOW.getTime() + 76 * HOUR);
    w.tables.competitive.at(-1)!.status = "failed";
    const third = await h.run(job);
    expect(third.status).toBe("queued");
    expect(slack.sent).toHaveLength(1);
    await untilRunning(w, h, job, third);
    w.tables.competitive.at(-1)!.status = "complete";
    expect((await h.run(job)).status).toBe("done");
    expect(slack.sent.map((m) => m.text)).toEqual([stuck("competitive", "September 2026", "the n8n workflow did not finish it"), ready("competitive", "September 2026")]);
  });

  it("a held analysis still held at the day alerts then, once; redos that end held send no ready message", async () => {
    const w = world({ kinds: ["competitive"] });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert });
    const job = jobFor("competitive");
    let out = await h.run(job);
    for (let redo = 0; redo <= HELD_REDOS; redo++) {
      out = await untilRunning(w, h, job, out);
      Object.assign(w.tables.competitive.at(-1)!, { status: "complete", held: true });
      w.tables.clock = new Date(w.tables.clock.getTime() + HOUR);
      out = await h.run(job);
      expect(out.status).toBe(redo < HELD_REDOS ? "queued" : "done");
    }
    expect(slack.sent).toEqual([{ at: new Date(NOW.getTime() + 24 * HOUR).toISOString(), text: stuck("competitive", "September 2026", "the analysis did not pass its checks") }]);
    expect((job.result as { runs: Array<{ end?: string }> }).runs.map((r) => r.end)).toEqual(new Array(HELD_REDOS + 1).fill("held"));
  });

  it("a held analysis that passes after the alert sends the ready message", async () => {
    const w = world({ kinds: ["competitive"] });
    const slack = collect(w);
    const h = harness(w, "accept", { alert: slack.alert });
    const job = jobFor("competitive");
    let out = await h.run(job);
    Object.assign(w.tables.competitive.at(-1)!, { status: "complete", held: true });
    w.tables.clock = new Date(NOW.getTime() + HOUR);
    out = await h.run(job);
    await untilRunning(w, h, job, out);
    expect(slack.sent).toHaveLength(1);
    w.tables.competitive.at(-1)!.status = "complete";
    expect((await h.run(job)).status).toBe("done");
    expect(slack.sent.map((m) => m.text)).toEqual([stuck("competitive", "September 2026", "the analysis did not pass its checks"), ready("competitive", "September 2026")]);
  });

  it("words every code in plain words, and a run with no code as one with no recorded reason", () => {
    expect(PLAIN_REASONS).toEqual({
      app_stopped: "the in-app run stopped",
      app_gone: "the in-app run stopped",
      app_stopped_answering: "the in-app run stopped answering",
      app_ended_without_report: "the in-app run ended without the report",
      app_not_queued: "the in-app run could not start",
      no_pipeline: "the in-app pipeline could not start",
      engine_unreadable: "the report engine setting could not be read",
      report_removed: "the report was removed before it finished",
      interrupted: "the job was interrupted before the report could start",
      n8n: "the n8n workflow did not finish it",
      held: "the analysis did not pass its checks",
      still_running: "it is still running",
      error: "the run ended without a recorded reason",
      needs_tracking: "tracking for the confirmed competitors has not started",
    });
    expect(plainReason(undefined)).toBe("the run ended without a recorded reason");
    for (const text of Object.values(PLAIN_REASONS)) expect(text).not.toMatch(/[—–]| - /);
  });

  describe("the code each call site on the n8n route passes", () => {
    const endOf = (job: ScheduledJob) => (job.result as { runs: Array<{ end?: string }> }).runs.at(-1)?.end;
    it("a report the workflow did not finish, stopped answering for, or refused: n8n", async () => {
      for (const make of [
        async (w: ReturnType<typeof world>, h: H, job: ScheduledJob) => { await h.run(job); w.tables.reports[0].status = "failed"; return h.run(job); },
        async (w: ReturnType<typeof world>, h: H, job: ScheduledJob) => { await h.run(job); w.tables.clock = new Date(NOW.getTime() + 91 * MIN); return h.run(job); },
        async (_w: ReturnType<typeof world>, h: H, job: ScheduledJob) => { h.setTransport("reject"); return h.run(job); },
      ]) {
        const w = world({ kinds: ["social"] });
        const job = jobFor("social");
        expect((await make(w, harness(w), job)).status).toBe("queued");
        expect(endOf(job)).toBe("n8n");
      }
    });

    it("a request that was never answered: n8n", async () => {
      const w = world({ kinds: ["social"] });
      w.tables.reports.push({ id: "social-0", client_id: "client-1", status: "running", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: new Date(NOW.getTime() - 2 * HOUR).toISOString() });
      const job = jobFor("social", { phase: "posting", report_id: "social-0", attempts: 2, result: { range: { start: "2026-09-01", end: "2026-09-30" }, runs: [{ report_id: "social-0", started_at: DUE }] } });
      expect((await harness(w).run(job)).status).toBe("queued");
      expect(endOf(job)).toBe("n8n");
    });

    it("a report taken away while it ran: report_removed", async () => {
      const w = world({ kinds: ["social"] });
      const h = harness(w);
      const job = jobFor("social");
      await h.run(job);
      w.tables.reports.splice(0);
      expect((await h.run(job)).status).toBe("queued");
      expect(endOf(job)).toBe("report_removed");
    });

    it("a worker that kept stopping after the report was made: interrupted", async () => {
      const w = world({ kinds: ["social"] });
      w.tables.reports.push({ id: "social-0", client_id: "client-1", status: "running", date_range_start: "2026-09-01", date_range_end: "2026-09-30", created_at: DUE });
      const job = jobFor("social", { phase: "prepared", report_id: "social-0", attempts: 4, result: { range: { start: "2026-09-01", end: "2026-09-30" }, runs: [{ report_id: "social-0", started_at: DUE }] } });
      expect((await harness(w).run(job)).status).toBe("queued");
      expect(endOf(job)).toBe("interrupted");
    });

    it("anything that throws once the report exists: error", async () => {
      const w = world({ kinds: ["competitive"] });
      w.store.holdSocial = async () => { throw new Error("duplicate key value violates unique constraint"); };
      const job = jobFor("competitive");
      expect((await harness(w).run(job)).status).toBe("queued");
      expect(endOf(job)).toBe("error");
    });
  });
});

// A strategy-only client (no active account in Sprout) gets no monthly
// social report: a social dispatch that is in the queue anyway makes nothing.
// Its competitive report is dispatched as any client's (1 Dec 2026). A client can read as
// strategy-only for a moment while its accounts change, so the job looks
// again a few minutes later and only its last attempt ends it.
describe("a strategy-only client gets no monthly social report", () => {
  const REASON = "The client has no social accounts connected in Sprout yet, so its monthly social report waits until they are.";
  const LAST = { attempts: 3, max_attempts: 3 };

  for (const kind of ["social"] as const) {
    it(`a ${kind} dispatch looks again a few minutes later first: nothing is made and the schedule is not touched`, async () => {
      const w = world({ kinds: [kind] });
      const h = harness(w, "accept", { strategyOnly: () => true });
      for (const attempts of [1, 2]) {
        const out = await h.run(jobFor(kind, { attempts }));
        expect(out).toMatchObject({ status: "queued", reason: REASON, available_at: at(RETRY_MINUTES).toISOString() });
      }
      expect(h.posts).toEqual([]);
      expect(w.tables.reports).toEqual([]);
      expect(w.writes).toEqual([]);
      expect(w.tables.schedules[0].next_run_at).toBe(DUE);
    });

    it(`a ${kind} dispatch ends quietly on its last attempt: no report, no request, and the schedule's next run takes over`, async () => {
      const w = world({ kinds: [kind] });
      const alert = vi.fn(async () => true);
      const h = harness(w, "accept", { strategyOnly: () => true, alert });
      const out = await h.run(jobFor(kind, LAST));
      expect(out).toEqual({ status: "skipped", reason: REASON });
      expect(h.posts).toEqual([]);
      expect(h.checks).toEqual([]);
      expect(w.tables.reports).toEqual([]);
      expect(w.tables.competitive.map((r) => r.id)).toEqual(["old-complete"]);
      // The occurrence closes the way one does when no run finished in time: nothing to show, and the next run's date.
      expect(w.writes).toEqual([`close sched-${kind}`]);
      expect(w.tables.schedules[0]).toMatchObject({ next_run_at: NEXT, last_result: null });
      expect(alert).not.toHaveBeenCalled();
    });
  }

  it("a competitive dispatch for a strategy-only client runs exactly as for a client in Sprout, without asking", async () => {
    const plain = world({ kinds: ["competitive"] });
    const before = harness(plain);
    const expected = await before.run(jobFor("competitive"));
    const w = world({ kinds: ["competitive"] });
    const asked = vi.fn(() => true);
    const h = harness(w, "accept", { strategyOnly: asked });
    const out = await h.run(jobFor("competitive"));
    expect(out.status).toBe(expected.status);
    expect(out.reason).not.toBe(REASON);
    expect(h.posts).toEqual(before.posts);
    expect(w.writes).toEqual(plain.writes);
    expect(asked).not.toHaveBeenCalled();
  });

  it("a client that read as strategy-only for a moment keeps its report: the next look makes it", async () => {
    const w = world({ kinds: ["social"] });
    let only = true;
    const h = harness(w, "accept", { strategyOnly: () => only });
    const job = jobFor("social");
    expect((await h.run(job)).status).toBe("queued");
    // The accounts step brought the kept account back, or the person added the new one.
    only = false;
    job.attempts = 2;
    expect((await h.run(job)).status).toBe("waiting");
    expect(h.posts).toHaveLength(1);
    expect(w.tables.reports).toHaveLength(1);
    expect(w.writes).not.toContain("close sched-social");
    expect(w.tables.schedules[0].next_run_at).toBe(DUE);
  });

  it("keeps what the job remembered through the wait", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w, "accept", { strategyOnly: () => true });
    const memory = { range: { start: "2026-09-01", end: "2026-09-30" }, runs: [{ report_id: "social-0", started_at: DUE, ended_at: DUE, outcome: "stopped" as const }] };
    const out = await h.run(jobFor("social", { result: memory }));
    expect(out.result).toEqual(memory);
  });

  it("never writes over a next run a person chose, on any attempt", async () => {
    for (const attempts of [1, 3]) {
      const w = world({ kinds: ["social"] });
      const CHOSEN = "2026-10-20T07:15:00.000Z";
      w.tables.schedules[0].next_run_at = CHOSEN;
      const h = harness(w, "accept", { strategyOnly: () => true });
      const out = await h.run(jobFor("social", { attempts }));
      expect(out.status).toBe("skipped");
      expect(w.writes).toEqual([]);
      expect(w.tables.schedules[0].next_run_at).toBe(CHOSEN);
    }
  });

  it("a manual run ends quietly too on its last attempt, with no schedule touched", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w, "accept", { strategyOnly: () => true });
    expect((await h.run(manualJob("social"))).status).toBe("queued");
    const out = await h.run(manualJob("social", LAST));
    expect(out.status).toBe("skipped");
    expect(h.posts).toEqual([]);
    expect(w.tables.reports).toEqual([]);
    expect(w.writes).toEqual([]);
    expect(w.tables.schedules[0].next_run_at).toBe(DUE);
  });

  it("a report that is already being made is left to finish", async () => {
    const w = world({ kinds: ["social"] });
    let only = false;
    const h = harness(w, "accept", { strategyOnly: () => only });
    const job = jobFor("social");
    expect((await h.run(job)).status).toBe("waiting");
    // Its last account goes while the report runs: the job goes on watching its report.
    only = true;
    w.tables.reports[0].status = "completed";
    expect((await h.run(job)).status).toBe("done");
    expect(w.writes).toContain("advance sched-social");
    expect(w.writes).not.toContain("close sched-social");
  });

  it("a dry run says so and writes nothing", async () => {
    const w = world({ kinds: ["social"] });
    const h = harness(w, "accept", { strategyOnly: () => true, dryRun: true });
    expect(await h.run(jobFor("social", LAST))).toMatchObject({ status: "skipped", reason: `dry run: ${REASON}` });
    expect(w.writes).toEqual([]);
    expect(w.tables.schedules[0].next_run_at).toBe(DUE);
  });

  it("a client with an account in Sprout is dispatched exactly as before, and so is one that got its account before the schedule's next run", async () => {
    const plain = world({ kinds: ["social"] });
    const before = harness(plain);
    await before.run(jobFor("social"));
    const w = world({ kinds: ["social"] });
    const h = harness(w, "accept", { strategyOnly: () => false });
    expect((await h.run(jobFor("social"))).status).toBe("waiting");
    expect(h.posts).toEqual(before.posts);
    expect(w.writes).toEqual(plain.writes);
    // The schedule's next run, queued once the client has an account, makes its report.
    const later = world({ kinds: ["social"] });
    let only = true;
    const g = harness(later, "accept", { strategyOnly: () => only });
    expect((await g.run(jobFor("social", LAST))).status).toBe("skipped");
    only = false;
    later.tables.clock = new Date(NEXT);
    expect((await g.run(jobFor("social", { id: "job-next", occurrence: NEXT, available_at: NEXT, created_at: NEXT, started_at: NEXT }))).status).toBe("waiting");
    expect(g.posts).toHaveLength(1);
    expect(later.tables.reports).toHaveLength(1);
  });
});
