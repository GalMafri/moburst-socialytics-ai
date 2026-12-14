// @vitest-environment node
// A company that buys only thought leadership (clients.tl_only, 3 Dec 2026).
// The database never queues its social work (20261203130000_tl_only_clients.sql);
// the worker also skips any job of a TL-only client that is not thought
// leadership, whatever queued it (a trigger on another table, an old job), so
// no paid social work runs for it.
import { describe, expect, it } from "vitest";
import { isTlOnly, runsForTlOnly, skipTlOnly, TL_ONLY_JOB_REASON } from "../../functions/run-scheduled-jobs/tlOnly.ts";
import { eqs, fakeDb } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

const TL = "00000000-0000-4000-8000-000000000002";
const SOCIAL = "00000000-0000-4000-8000-000000000001";
const job = (kind: string, client_id: string | null) => ({ id: `job-${kind}`, kind, client_id, attempts: 0, max_attempts: 3 }) as unknown as ScheduledJob;
const db = () => fakeDb((call) => ({ data: { tl_only: eqs(call).id === TL } }));

describe("runsForTlOnly", () => {
  it("lets only thought leadership jobs run for a TL-only company", () => {
    for (const kind of ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"]) expect(runsForTlOnly(kind)).toBe(true);
    for (const kind of ["lifecycle", "lifecycle_step", "week_plan", "dispatch", "social_read", "sprout_onboarding", "trend_refresh", "report_pipeline", "voice_profile"]) expect(runsForTlOnly(kind)).toBe(false);
  });
});

describe("isTlOnly", () => {
  it("reads the client's flag", async () => {
    const { db: d, calls } = db();
    expect(await isTlOnly(d, TL)).toBe(true);
    expect(await isTlOnly(d, SOCIAL)).toBe(false);
    expect(calls[0].table).toBe("clients");
  });

  it("is false for no client or a client that is gone, and throws when the database does not answer", async () => {
    expect(await isTlOnly(db().db, null)).toBe(false);
    expect(await isTlOnly(fakeDb(() => ({ data: null })).db, TL)).toBe(false);
    await expect(isTlOnly(fakeDb(() => ({ error: { message: "down" } })).db, TL)).rejects.toThrow(/down/);
  });
});

describe("skipTlOnly", () => {
  const ran: string[] = [];
  const run = async (j: ScheduledJob) => { ran.push(`${j.kind} ${j.client_id}`); return { status: "done" as const }; };

  it("skips a TL-only company's social job with the reason, and runs the rest", async () => {
    ran.length = 0;
    const { db: d, calls } = db();
    const guarded = skipTlOnly(d, run);
    expect(await guarded(job("lifecycle", TL))).toEqual({ status: "skipped", reason: TL_ONLY_JOB_REASON });
    expect(await guarded(job("week_plan", TL))).toEqual({ status: "skipped", reason: TL_ONLY_JOB_REASON });
    expect(await guarded(job("tl_draft", TL))).toEqual({ status: "done" });
    expect(await guarded(job("lifecycle", SOCIAL))).toEqual({ status: "done" });
    expect(await guarded(job("platform_sizes", null))).toEqual({ status: "done" });
    expect(ran).toEqual([`tl_draft ${TL}`, `lifecycle ${SOCIAL}`, "platform_sizes null"]);
    // A thought leadership job and a job with no client are not read for.
    expect(calls).toHaveLength(3);
  });

  it("says why in plain words", () => {
    expect(TL_ONLY_JOB_REASON).toMatch(/thought leadership only/);
    expect(TL_ONLY_JOB_REASON).not.toMatch(/—|–/);
  });
});

describe("the worker", () => {
  it("runs every job, in every lane, through the guard", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { functionsDir } = await import("../paths.ts");
    const src = readFileSync(join(functionsDir, "run-scheduled-jobs", "index.ts"), "utf8");
    expect(src).toContain('import { skipTlOnly } from "./tlOnly.ts";');
    expect(src).toMatch(/const runJob = skipTlOnly\(db, skipSatellite\(db, \(job: ScheduledJob\): Promise<JobOutcome> => \{\s+switch \(job\.kind\) \{/);
    // The main loop and the pressed lane run the same guarded runJob; the pipeline lane its own guarded step.
    expect(src.match(/\brun: runJob,/g)).toHaveLength(2);
    expect(src).toContain("run: skipTlOnly(db, skipSatellite(db, (job) => runPipelineJob(job, pipelineDeps))),");
    expect(src.match(/\brun: /g)).toHaveLength(3);
  });
});
