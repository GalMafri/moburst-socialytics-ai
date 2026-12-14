// @vitest-environment node
// A Satellite site is a client with clients.satellite_site_id set. The database never queues its social work
// (20261213120100_satellite_exclusions.sql); the worker also skips any job of a Satellite client that is not its
// calendar or Satellite work, whatever queued it, so no paid social work runs for it.
import { describe, expect, it } from "vitest";
import { isSatellite, runsForSatellite, SATELLITE_JOB_REASON, skipSatellite } from "../../functions/run-scheduled-jobs/satellite.ts";
import { eqs, fakeDb } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

const SAT = "00000000-0000-4000-8000-000000000003";
const SOCIAL = "00000000-0000-4000-8000-000000000001";
const job = (kind: string, client_id: string | null) => ({ id: `job-${kind}`, kind, client_id, attempts: 0, max_attempts: 3 }) as unknown as ScheduledJob;
const db = () => fakeDb((call) => ({ data: { satellite_site_id: eqs(call).id === SAT ? 42 : null } }));

describe("runsForSatellite", () => {
  it("lets only its calendar and Satellite jobs run", () => {
    for (const kind of ["week_plan", "week_moments", "satellite_setup", "satellite_pack"]) expect(runsForSatellite(kind)).toBe(true);
    // A rewrite from a note has no article rules: Satellites rewrite copy through their own API route.
    for (const kind of ["week_revise", "lifecycle", "lifecycle_step", "dispatch", "social_read", "sprout_onboarding", "trend_refresh", "report_pipeline", "voice_profile", "feed_refresh", "tl_draft", "notes_read"]) expect(runsForSatellite(kind)).toBe(false);
  });
});

describe("isSatellite", () => {
  it("reads the client's site id", async () => {
    const { db: d, calls } = db();
    expect(await isSatellite(d, SAT)).toBe(true);
    expect(await isSatellite(d, SOCIAL)).toBe(false);
    expect(calls[0].table).toBe("clients");
  });

  it("is false for no client or a client that is gone, and throws when the database does not answer", async () => {
    expect(await isSatellite(db().db, null)).toBe(false);
    expect(await isSatellite(fakeDb(() => ({ data: null })).db, SAT)).toBe(false);
    await expect(isSatellite(fakeDb(() => ({ error: { message: "down" } })).db, SAT)).rejects.toThrow(/down/);
  });
});

describe("skipSatellite", () => {
  const ran: string[] = [];
  const run = async (j: ScheduledJob) => { ran.push(`${j.kind} ${j.client_id}`); return { status: "done" as const }; };

  it("skips a Satellite client's social_read job before it runs", async () => {
    ran.length = 0;
    const guarded = skipSatellite(db().db, run);
    expect(await guarded(job("social_read", SAT))).toEqual({ status: "skipped", reason: SATELLITE_JOB_REASON });
    expect(await guarded(job("lifecycle", SAT))).toEqual({ status: "skipped", reason: SATELLITE_JOB_REASON });
    expect(await guarded(job("trend_refresh", SAT))).toEqual({ status: "skipped", reason: SATELLITE_JOB_REASON });
    expect(ran).toEqual([]);
  });

  it("runs its week_plan and satellite_pack jobs, and every other client's jobs", async () => {
    ran.length = 0;
    const { db: d, calls } = db();
    const guarded = skipSatellite(d, run);
    expect(await guarded(job("week_plan", SAT))).toEqual({ status: "done" });
    expect(await guarded(job("satellite_pack", SAT))).toEqual({ status: "done" });
    expect(await guarded(job("lifecycle", SOCIAL))).toEqual({ status: "done" });
    expect(await guarded(job("platform_sizes", null))).toEqual({ status: "done" });
    expect(ran).toEqual([`week_plan ${SAT}`, `satellite_pack ${SAT}`, `lifecycle ${SOCIAL}`, "platform_sizes null"]);
    // Its own jobs and a job with no client are not read for.
    expect(calls).toHaveLength(1);
  });

  it("says why in plain words", () => {
    expect(SATELLITE_JOB_REASON).toBe("This is a Satellite site, so only its calendar and Satellite work run.");
    expect(SATELLITE_JOB_REASON).not.toMatch(/—|–/);
  });
});

describe("the worker", () => {
  it("runs every job, in every lane, through both guards", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { functionsDir } = await import("../paths.ts");
    const src = readFileSync(join(functionsDir, "run-scheduled-jobs", "index.ts"), "utf8");
    expect(src).toContain('import { skipSatellite } from "./satellite.ts";');
    expect(src).toMatch(/const runJob = skipTlOnly\(db, skipSatellite\(db, \(job: ScheduledJob\): Promise<JobOutcome> => \{\s+switch \(job\.kind\) \{/);
    // The main loop and the pressed lane run the same guarded runJob; the pipeline lane its own guarded step.
    expect(src.match(/\brun: runJob,/g)).toHaveLength(2);
    expect(src).toContain("run: skipTlOnly(db, skipSatellite(db, (job) => runPipelineJob(job, pipelineDeps))),");
    expect(src.match(/\brun: /g)).toHaveLength(3);
  });
});
