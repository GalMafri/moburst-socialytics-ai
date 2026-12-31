// @vitest-environment node
// The dispatch and the in-app run that makes the report: it queues the run and
// watches its heartbeat, runs the report again when the run stopped or none
// could start, closes a month with nothing in it, and waits for a set's first
// profile reads. The shared rules (held social reports, redos, waits) are in
// dispatch.test.ts.
import { describe, expect, it, vi } from "vitest";
import { DEMO_COPY_JOB_REASON, PROFILES_NEVER_READ, PROFILES_NOT_READ, RETRY_FIRST_MINUTES, runDispatch, type DispatchDeps, type DispatchStore, type ScheduleRow } from "../../functions/run-scheduled-jobs/dispatch";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types";
import type { ReportPipelineStart } from "../../functions/run-scheduled-jobs/pipelines/startReport";
import type { AppRunView } from "../../functions/_shared/pipelines/store";
import type { PipelineDefinition } from "../../functions/_shared/pipelines/types";
import { REGISTRY } from "../../functions/_shared/pipelines/registry";

const NOW = new Date("2026-11-07T07:20:00Z");
const DUE = "2026-11-07T07:15:00.000Z";
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

type Row = { id: string; client_id: string; status: string; date_range_start: string | null; date_range_end: string | null; set_id?: string; created_at?: string; error?: string };

function world(kinds: Array<"competitive" | "social"> = ["social"], set: { id: string; rivaliq_landscape_id: string | null } = { id: "set-1", rivaliq_landscape_id: "ls-1" }) {
  const schedules: Array<ScheduleRow & { last_result?: string | null }> = kinds.map((kind) => ({
    id: `sched-${kind}`, client_id: "client-1", report_kind: kind, is_active: true, next_run_at: DUE,
    run_day_of_month: 7, frequency: "monthly", range_mode: "previous_month", created_by: "user-1", pending_competitive_report_id: null,
  }));
  const tables = {
    schedules,
    competitive: [{ id: "old-complete", client_id: "client-1", status: "complete", date_range_start: "2026-09-01", date_range_end: "2026-09-30", set_id: "set-1" }] as Row[],
    reports: [] as Row[],
    clock: NOW,
  };
  const writes: string[] = [];
  const made = { social: 0, competitive: 0 };
  const rows = (t: string) => (t === "reports" ? tables.reports : tables.competitive);
  const store: DispatchStore = {
    async schedule(id) { const s = tables.schedules.find((x) => x.id === id); return s ? { ...s } : null; },
    async client(id) { return id === "client-1" ? { id, name: "Fixture", archived_at: null } : null; },
    async competitorSet() { return set; },
    async competitiveReport(id, clientId) { return tables.competitive.find((r) => r.id === id && r.client_id === clientId) ?? null; },
    async recordRedo(id) { writes.push(`redo ${id}`); },
    async reportRun(table, id) { const r = rows(table).find((x) => x.id === id); return r ? { status: r.status, created_at: r.created_at ?? null, error: r.error ?? null, held: false } : null; },
    async pairedCompetitivePending() { return false; },
    async releaseHeldSocial(clientId) { writes.push(`release social ${clientId}`); },
    async insertCompetitiveReport(row) { const id = `comp-${++made.competitive}`; tables.competitive.push({ id, client_id: row.client_id, status: "running", date_range_start: row.date_range_start, date_range_end: row.date_range_end, set_id: row.set_id, created_at: row.created_at }); writes.push(`insert competitive ${id}`); return id; },
    async insertSocialReport(row) { const id = `social-${++made.social}`; tables.reports.push({ id, client_id: row.client_id, status: "running", date_range_start: row.date_range_start, date_range_end: row.date_range_end, created_at: tables.clock.toISOString() }); writes.push(`insert social ${id}`); return id; },
    async holdSocial(_c, reportId) { writes.push(`hold ${reportId}`); },
    async setAnalyzing(setId) { writes.push(`analyzing ${setId}`); },
    async dropReport(table, id) { const list = rows(table); const i = list.findIndex((x) => x.id === id && x.status !== "complete" && x.status !== "completed"); if (i >= 0) list.splice(i, 1); writes.push(`drop ${table} ${id}`); },
    async releaseSet(setId) { writes.push(`release set ${setId}`); },
    async advance(schedule, nextRunAt, result) { Object.assign(tables.schedules.find((x) => x.id === schedule.id)!, { next_run_at: nextRunAt, last_result: result }); writes.push(`advance ${schedule.id}`); },
    async close(schedule, nextRunAt) { Object.assign(tables.schedules.find((x) => x.id === schedule.id)!, { next_run_at: nextRunAt }); writes.push(`close ${schedule.id}`); },
    async note(scheduleId, result) { writes.push(`note ${scheduleId} ${result ?? "-"}`); },
  };
  return { tables, store, writes };
}

const job = (kind: "competitive" | "social", over: Partial<ScheduledJob> = {}): ScheduledJob => ({
  id: `job-${kind}`, kind: "dispatch", client_id: "client-1", schedule_id: `sched-${kind}`, occurrence: DUE,
  priority: kind === "competitive" ? 20 : 30, stagger_seconds: 0, status: "running", phase: null, report_id: null,
  attempts: 1, max_attempts: 3, available_at: DUE, lease_until: null, reason: null, result: null,
  created_at: DUE, started_at: DUE, finished_at: null, ...over,
});

/** app-no-pipeline: no pipeline of the kind can run in this deployment. */
type Switch = "app" | "app-no-pipeline";
const placeholder = (kind: "social" | "competitive") => REGISTRY.get(`placeholder_${kind}`)!;
const appPipeline = (kind: "social" | "competitive"): PipelineDefinition => ({ ...placeholder(kind), name: `real_${kind}`, modes: ["shadow", "app"], appCapable: true });

function harness(w: ReturnType<typeof world>, sw: Switch, opts: { startFails?: boolean; appRun?: () => AppRunView | null; alert?: (text: string) => Promise<boolean>; profilesRead?: boolean; dryRun?: boolean } = {}) {
  const saved: Array<Record<string, unknown>> = [];
  const starts: ReportPipelineStart[] = [];
  const deps = (j: ScheduledJob): DispatchDeps => ({
    store: w.store,
    now: () => w.tables.clock,
    pipelineFor: (kind) => (sw === "app" ? { pipeline: appPipeline(kind) } : { refused: `No app-capable ${kind} pipeline with its secrets set is in this deployment.` }),
    async startPipeline(a) { starts.push(a); if (opts.startFails) throw new Error("report_pipeline_start failed"); return { run_id: `run-${starts.length}` }; },
    async pipelineRun() { return opts.appRun ? opts.appRun() : null; },
    async buildSocialPayload(a) { return { report_id: a.reportId, date_range_start: a.range.start, date_range_end: a.range.end }; },
    async buildCompetitivePayload(a) { return { report_id: a.reportId, set_id: a.set.id, attempt_started_at: a.attemptStartedAt }; },
    async profilesRead() { return opts.profilesRead ?? true; },
    async saveJob(patch) { saved.push(JSON.parse(JSON.stringify(patch))); Object.assign(j, patch); },
    ...(opts.alert ? { alert: opts.alert } : {}),
    ...(opts.dryRun ? { dryRun: true } : {}),
  });
  const run = async (j: ScheduledJob): Promise<JobOutcome> => {
    const outcome = await runDispatch(j, deps(j));
    if (outcome.result !== undefined) j.result = outcome.result ?? null;
    j.status = outcome.status;
    return outcome;
  };
  return { saved, starts, run };
}

describe("app: the in-app pipeline makes the report", () => {
  it("queues the app run for the report, and watches it", async () => {
    const w = world(["social"]);
    const h = harness(w, "app", { appRun: () => ({ status: "running", heartbeat_at: w.tables.clock.toISOString(), outcome: null }) });
    const j = job("social");
    const first = await h.run(j);
    expect(h.starts).toEqual([expect.objectContaining({ mode: "app", kind: "social", reportId: "social-1", pipeline: expect.objectContaining({ name: "real_social" }) })]);
    expect(first).toMatchObject({ status: "waiting", result: { engine: "app", pipeline_run_id: "run-1" } });
    expect(j.phase).toBe("sent");
    expect(w.tables.reports[0].status).toBe("running");
  });

  it("keeps waiting past 90 minutes while the run is taken step by step", async () => {
    const w = world(["social"]);
    const h = harness(w, "app", { appRun: () => ({ status: "running", heartbeat_at: minutes(170).toISOString(), outcome: null }) });
    const j = job("social");
    await h.run(j);
    w.tables.clock = minutes(180);
    const later = await h.run({ ...j, status: "running" });
    expect(later).toMatchObject({ status: "waiting", reason: "The report is running." });
    expect(w.writes).not.toContain("drop reports social-1");
  });

  it("runs the report again when the run stopped, or nothing touched it for 90 minutes", async () => {
    for (const view of [
      { status: "stopped" as const, heartbeat_at: minutes(30).toISOString(), outcome: "Step fetch did not finish in 5 tries" },
      { status: "running" as const, heartbeat_at: minutes(1).toISOString(), outcome: null },
    ]) {
      const w = world(["social"]);
      const h = harness(w, "app", { appRun: () => view });
      const j = job("social");
      await h.run(j);
      w.tables.clock = minutes(120);
      const again = await h.run({ ...j, status: "running" });
      expect(again.status).toBe("queued");
      expect(again.reason).toContain(view.status === "stopped" ? "the in-app pipeline stopped (Step fetch" : "stopped answering");
      expect(w.writes).toContain("drop reports social-1");
      expect((again.result as Record<string, unknown>).engine).toBeUndefined();
    }
  });

  it("finishes when the run completed the report", async () => {
    const w = world(["social"]);
    const h = harness(w, "app", { appRun: () => ({ status: "done", heartbeat_at: NOW.toISOString(), outcome: null }) });
    const j = job("social");
    await h.run(j);
    w.tables.reports[0].status = "completed";
    expect((await h.run({ ...j, status: "running" })).status).toBe("done");
    expect(w.writes).toContain("advance sched-social");
  });

  it("runs the report again when the app run cannot be queued", async () => {
    const w = world(["social"]);
    const h = harness(w, "app", { startFails: true });
    const outcome = await h.run(job("social"));
    expect(outcome.status).toBe("queued");
    expect(outcome.reason).toContain("could not be queued");
    expect(w.writes).toContain("drop reports social-1");
  });

  // Answerburst, 9 Dec 2026: its first report covered a month with no posts and no stored trends. The pipeline stops
  // such a scheduled run with a no_activity fact (pipelines/social/noActivity.ts); the occurrence closes, unretried and unalerted.
  it("closes the occurrence, with no retry and no alert, when the month had nothing in it", async () => {
    const w = world(["social"]);
    const alert = vi.fn(async () => true);
    const h = harness(w, "app", { alert, appRun: () => ({ status: "stopped", heartbeat_at: NOW.toISOString(), outcome: "no_activity: no posts were published on the client's Sprout accounts from 2026-10-01 to 2026-10-31, and no industry trends are stored for that period, so no report was made." }) });
    const j = job("social");
    await h.run(j);
    w.tables.clock = minutes(26 * 60);
    const out = await h.run({ ...j, status: "running" });
    expect(out.status).toBe("skipped");
    expect(w.writes).toContain("drop reports social-1");
    expect(w.writes).toContain("advance sched-social");
    expect(w.tables.schedules[0].last_result).toBe("No report for 2026-10-01 to 2026-10-31: no posts and no industry trends in the period.");
    expect(w.tables.schedules[0].next_run_at).not.toBe(DUE);
    expect(alert).not.toHaveBeenCalled();
    expect((out.result as { runs: Array<{ end?: string }> }).runs.at(-1)?.end).toBe("no_activity");
  });

});

describe("a report that cannot be made now runs again later", () => {
  it("runs again in the app, with the same waits, however many in-app runs of one report have stopped", async () => {
    const w = world(["social"]);
    const h = harness(w, "app", { appRun: () => ({ status: "stopped", heartbeat_at: w.tables.clock.toISOString(), outcome: "Step fetch did not finish in 5 tries" }) });
    const j = job("social");
    const waits: number[] = [];
    for (let i = 1; i <= 4; i++) {
      await h.run(j);
      expect(h.starts).toHaveLength(i);
      w.tables.clock = minutes(i * 600);
      const again = await h.run({ ...j, status: "running" });
      expect(again.status).toBe("queued");
      waits.push((Date.parse(again.available_at!) - w.tables.clock.getTime()) / 60_000);
      Object.assign(j, { status: "running", phase: null, report_id: null, result: again.result });
    }
    expect(waits).toEqual([30, 60, 120, 240]);
    expect((j.result as { runs: Array<{ outcome?: string }> }).runs.map((r) => r.outcome)).toEqual(["stopped", "stopped", "stopped", "stopped"]);
  });

  it("a missing pipeline (or its secret) waits and runs again later like a stopped run", async () => {
    for (const kind of ["social", "competitive"] as const) {
      const w = world([kind]);
      const h = harness(w, "app-no-pipeline");
      const j = job(kind);
      const first = await h.run(j);
      expect(first.status).toBe("queued");
      expect(first.available_at).toBe(minutes(RETRY_FIRST_MINUTES).toISOString());
      expect(first.reason).toContain(`No app-capable ${kind} pipeline`);
      expect(h.starts).toEqual([]);
      const id = kind === "social" ? "social-1" : "comp-1";
      expect(w.writes).toContain(`drop ${kind === "social" ? "reports" : "competitive_reports"} ${id}`);
      if (kind === "competitive") expect(w.writes).toEqual(expect.arrayContaining(["release set set-1", "release social client-1"]));
      // The next wait doubles, as after a stopped run.
      w.tables.clock = minutes(40);
      Object.assign(j, { status: "running", phase: null, report_id: null, result: first.result });
      const second = await h.run(j);
      expect(second.available_at).toBe(minutes(40 + 2 * RETRY_FIRST_MINUTES).toISOString());
    }
  });

  it("a missing pipeline closes the occurrence quietly when no run fits before the schedule's next run", async () => {
    const w = world(["social"]);
    const h = harness(w, "app-no-pipeline");
    // Two hours before the next monthly run: inside the last three hours, so no run fits.
    w.tables.clock = new Date("2026-12-07T05:15:00Z");
    const outcome = await h.run(job("social"));
    expect(outcome.status).toBe("skipped");
    expect(w.writes).toContain("close sched-social");
  });

  it("starts the in-app run for each kind of report", async () => {
    for (const kind of ["social", "competitive"] as const) {
      const w = world([kind]);
      const h = harness(w, "app", { appRun: () => ({ status: "running", heartbeat_at: w.tables.clock.toISOString(), outcome: null }) });
      const outcome = await h.run(job(kind));
      expect(outcome).toMatchObject({ status: "waiting", reason: "The report is running." });
      expect(h.starts).toEqual([expect.objectContaining({ mode: "app", kind })]);
    }
  });

});

describe("app: one Slack alert for a report still not made after a day", () => {
  const HOUR = 60;
  const PAGE = (kind: "social" | "competitive") => `https://socialytics.moburst.com/clients/client-1/${kind === "social" ? "" : "competitive/"}reports`;
  const stuck = (kind: "social" | "competitive", reason: string) => `<@U03AZ88435H> The ${kind} report for Fixture (October 2026) still isn't ready a day after the first try. Reason: ${reason}. ${PAGE(kind)}`;
  const collect = (w: ReturnType<typeof world>) => {
    const sent: Array<{ at: string; text: string }> = [];
    return { sent, alert: async (text: string) => { sent.push({ at: w.tables.clock.toISOString(), text }); return true; } };
  };

  it("a run still going at the day alerts then, once, that it is still running; one ready message when it is made", async () => {
    const w = world(["social"]);
    const slack = collect(w);
    const h = harness(w, "app", { appRun: () => ({ status: "running", heartbeat_at: w.tables.clock.toISOString(), outcome: null }), alert: slack.alert });
    const j = job("social");
    expect((await h.run(j)).result).toMatchObject({ alert_due_at: minutes(24 * HOUR).toISOString() });
    // release_ready_dispatches lets the waiting job out at alert_due_at.
    w.tables.clock = minutes(24 * HOUR);
    const at24 = await h.run(j);
    expect(at24).toMatchObject({ status: "waiting", reason: "The report is running." });
    expect(slack.sent).toEqual([{ at: minutes(24 * HOUR).toISOString(), text: stuck("social", "it is still running") }]);
    expect(at24.result).toMatchObject({ alerted_at: minutes(24 * HOUR).toISOString() });
    expect((at24.result as Record<string, unknown>).alert_due_at).toBeUndefined();
    // Recorded at once, before the lease ends.
    expect(h.saved.at(-1)).toMatchObject({ result: { alerted_at: minutes(24 * HOUR).toISOString() } });
    w.tables.clock = minutes(25 * HOUR);
    expect((await h.run(j)).status).toBe("waiting");
    expect(slack.sent).toHaveLength(1);
    w.tables.clock = minutes(26 * HOUR);
    w.tables.reports.at(-1)!.status = "completed";
    expect((await h.run(j)).status).toBe("done");
    expect(slack.sent.map((m) => m.text)).toEqual([stuck("social", "it is still running"), `<@U03AZ88435H> The social report for Fixture (October 2026) is ready now. ${PAGE("social")}`]);
  });

  it("a report made at 23 hours never alerts", async () => {
    const w = world(["social"]);
    const slack = collect(w);
    const h = harness(w, "app", { appRun: () => ({ status: "running", heartbeat_at: w.tables.clock.toISOString(), outcome: null }), alert: slack.alert });
    const j = job("social");
    await h.run(j);
    w.tables.clock = minutes(23 * HOUR);
    expect((await h.run(j)).status).toBe("waiting");
    w.tables.reports.at(-1)!.status = "completed";
    expect((await h.run(j)).status).toBe("done");
    expect(slack.sent).toEqual([]);
  });

  /** Every in-app run stops a minute after it starts; each lease at its queued time, until `until` minutes. */
  async function quickStops(withAlert: boolean, until: number) {
    const w = world(["social"]);
    const slack = collect(w);
    const h = harness(w, "app", { appRun: () => ({ status: "stopped", heartbeat_at: w.tables.clock.toISOString(), outcome: "Step fetch did not finish in 5 tries" }), ...(withAlert ? { alert: slack.alert } : {}) });
    const j = job("social");
    let out = await h.run(j);
    const starts = [w.tables.clock.toISOString()];
    while (w.tables.clock.getTime() < minutes(until).getTime()) {
      w.tables.clock = out.status === "waiting" ? new Date(w.tables.clock.getTime() + 60_000) : new Date(out.available_at!);
      out = await h.run(j);
      if (out.status === "waiting") starts.push(w.tables.clock.toISOString());
    }
    return { slack, starts, h };
  }

  it("a quick in-app failure alerts at exactly a day, not at the 31.6-hour retry, and the runs keep their times", async () => {
    const plain = await quickStops(false, 40 * HOUR);
    const alerted = await quickStops(true, 40 * HOUR);
    expect(alerted.slack.sent).toEqual([{ at: minutes(24 * HOUR).toISOString(), text: stuck("social", "the in-app run stopped") }]);
    expect(alerted.starts).toEqual(plain.starts);
    expect(plain.starts).toContain(minutes(1896).toISOString());
    expect(alerted.h.starts).toHaveLength(plain.h.starts.length);
  });

  for (const [sw, reason] of [
    ["app-no-pipeline", "the in-app pipeline could not start"],
  ] as const) {
    it(`words a report that could not start (${sw}) plainly, and alerts once`, async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      for (const kind of ["social", "competitive"] as const) {
        const w = world([kind]);
        const slack = collect(w);
        const h = harness(w, sw, { alert: slack.alert });
        const j = job(kind);
        for (const at of [0, 25 * HOUR, 27 * HOUR]) {
          w.tables.clock = minutes(at);
          const out = await h.run(j);
          expect(out.status).toBe("queued");
          Object.assign(j, { status: "running", phase: null, report_id: null, result: out.result });
        }
        expect(slack.sent.map((m) => m.text)).toEqual([stuck(kind, reason)]);
      }
      warn.mockRestore();
    });
  }

  describe("the code each call site on the app route passes", () => {
    const endOf = (out: JobOutcome) => (out.result as { runs: Array<{ end?: string }> }).runs.at(-1)?.end;
    /** The first lease starts the in-app run; the second, two hours later, finds how it ended. */
    const ended = async (view: AppRunView | null, before?: (w: ReturnType<typeof world>) => void) => {
      const w = world(["social"]);
      const h = harness(w, "app", { appRun: () => view });
      const j = job("social");
      await h.run(j);
      w.tables.clock = minutes(2 * HOUR);
      before?.(w);
      const out = await h.run({ ...j, status: "running" });
      expect(out.status).toBe("queued");
      return endOf(out);
    };
    it("an in-app run that stopped, is gone, stopped answering, or ended without the report", async () => {
      expect(await ended({ status: "stopped", heartbeat_at: NOW.toISOString(), outcome: "x" })).toBe("app_stopped");
      expect(await ended(null)).toBe("app_gone");
      expect(await ended({ status: "running", heartbeat_at: NOW.toISOString(), outcome: null })).toBe("app_stopped_answering");
      expect(await ended({ status: "done", heartbeat_at: NOW.toISOString(), outcome: null })).toBe("app_ended_without_report");
      expect(await ended({ status: "running", heartbeat_at: minutes(2 * HOUR).toISOString(), outcome: null }, (w) => w.tables.reports.splice(0))).toBe("report_removed");
    });
    it("an in-app run that could not be queued, and no pipeline", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      for (const [sw, opts, code] of [
        ["app", { startFails: true }, "app_not_queued"],
        ["app-no-pipeline", {}, "no_pipeline"],
      ] as const) {
        const w = world(["social"]);
        expect(endOf(await harness(w, sw, opts).run(job("social"))), sw).toBe(code);
      }
      warn.mockRestore();
    });
  });
});

// Every set is reported from Socialytics' own public profile reads, in the app (29 Nov 2026; every set since 1 Dec 2026).
describe("a set reported from the public profile reads", () => {
  const PUBLIC_SET = { id: "set-1", rivaliq_landscape_id: null };
  it("starts in the app once a profile is read", async () => {
    const w = world(["competitive"], PUBLIC_SET);
    const h = harness(w, "app", { profilesRead: true });
    await h.run(job("competitive"));
    expect(h.starts).toHaveLength(1);
  });
  it("waits, with nothing made, until one of its profiles is read", async () => {
    const w = world(["competitive"], PUBLIC_SET);
    const h = harness(w, "app", { profilesRead: false });
    const out = await h.run(job("competitive"));
    expect(out).toMatchObject({ status: "waiting", reason: PROFILES_NOT_READ });
    expect(h.starts).toHaveLength(0);
    expect(w.writes.filter((x) => /insert competitive/.test(x))).toEqual([]);
  });
  // Aranelli and Natural Intelligence, 8 Dec 2026: demo clients are never read (social-read/plan.ts), so their
  // competitive schedules waited "for this set's first profile reads" every day, for good.
  for (const [who, flags] of [["a demo client", { demo_job_id: "demo-1" }], ["a test client", { exclude_from_reporting: true }]] as const) {
    it(`ends the occurrence quietly for ${who}, whose profiles are never read, and moves the schedule on`, async () => {
      const w = world(["competitive"], PUBLIC_SET);
      w.store.client = async (id) => (id === "client-1" ? { id, name: "Fixture", archived_at: null, ...flags } : null);
      const h = harness(w, "app", { profilesRead: false });
      const out = await h.run(job("competitive"));
      expect(out).toMatchObject({ status: "skipped", reason: PROFILES_NEVER_READ });
      expect(h.starts).toHaveLength(0);
      expect(w.writes).toContain("close sched-competitive");
      expect(w.writes).toContain("release social client-1");
      expect(w.writes.filter((x) => /insert competitive|note /.test(x))).toEqual([]);
      expect(w.tables.schedules[0].next_run_at).not.toBe(DUE);
    });
  }
});

// Natural Intelligence and Aranelli, 7 Dec 2026: demo copies whose monthly social schedule fired in the daily run made
// empty reports with decks. The demo makes its own report (a manual run); its schedule makes none.
describe("a demo copy's social schedule (15 Dec 2026)", () => {
  const demoCopy = (w: ReturnType<typeof world>) => {
    w.store.client = async (id) => (id === "client-1" ? { id, name: "Fixture", archived_at: null, demo_job_id: "demo-1" } : null);
  };
  it("ends the scheduled occurrence quietly, starts nothing, and moves the schedule on", async () => {
    const w = world(["social"]);
    demoCopy(w);
    const h = harness(w, "app");
    const out = await h.run(job("social"));
    expect(out).toMatchObject({ status: "skipped", reason: DEMO_COPY_JOB_REASON });
    expect(h.starts).toHaveLength(0);
    expect(w.writes).toContain("close sched-social");
    expect(w.writes.filter((x) => /insert social|note /.test(x))).toEqual([]);
    expect(w.tables.schedules[0].next_run_at).not.toBe(DUE);
  });
  it("still starts the demo's own report, a manual run", async () => {
    const w = world(["social"]);
    demoCopy(w);
    const h = harness(w, "app");
    await h.run(job("social", { schedule_id: null, payload: { run: "manual", kind: "social", range: { start: "2026-11-01", end: "2026-11-30" }, requested_at: DUE, requested_by: "user-1" } }));
    expect(h.starts).toHaveLength(1);
  });
  it("changes nothing on a dry run", async () => {
    const w = world(["social"]);
    demoCopy(w);
    const h = harness(w, "app", { dryRun: true });
    const out = await h.run(job("social"));
    expect(out.status).toBe("skipped");
    expect(out.reason).toBe(`dry run: ${DEMO_COPY_JOB_REASON}`);
    expect(w.writes).toEqual([]);
  });
});
