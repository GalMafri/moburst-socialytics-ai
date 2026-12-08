// @vitest-environment node
// Hypothesis: tl_read inserts a tl_reads row (status running) BEFORE the paid Apify run starts. When startRun throws
// (Apify 5xx, out of credit) the job throws, the worker retries it with the same payload (no state), and every retry
// inserts another running row that nothing ever finishes. After the last attempt the job is failed and the read rows
// are still "running" forever (the screen/staff view of reads shows reads in progress that are dead).
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { runTlRead } from "../../functions/thought-leadership-jobs/readJob.ts";

const NOW = new Date("2026-12-08T09:00:00.000Z");

describe("tl_read start failure", () => {
  it("leaves no read row 'running' once the job has thrown on its last attempt", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: "p1", client_id: "c1", linkedin_slug: "dana", kind: "person", full_name: "Dana", headline: null, about: null, role: null, status: "reading", archived_at: null, last_good_read_at: null, auto_draft: true }],
      tl_reads: [],
    });
    const apify = { startRun: async () => { throw new Error("Apify answered 503"); }, getRun: async () => ({}), datasetItems: async () => [] };
    const job = {
      id: "job-1", kind: "tl_read", client_id: "c1", payload: { person_id: "p1" }, attempts: 1, max_attempts: 3, status: "running",
    } as never;
    for (let attempt = 1; attempt <= 3; attempt++) {
      (job as { attempts: number }).attempts = attempt;
      await expect(runTlRead(m.db, job, { now: () => NOW, apify: () => apify as never, fetchImage: async () => null, storage: m.db.storage })).rejects.toThrow(/503/);
    }
    const running = m.rows("tl_reads").filter((r) => r.status === "running");
    expect(running).toHaveLength(0);
  });
});

describe("tl_read after the paid run has started", () => {
  it("keeps the run on the job when saving the read's runs fails, so the retry collects it and starts no second paid run", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "true" }],
      clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: "p1", client_id: "c1", linkedin_slug: "dana", kind: "page", full_name: "Dana", headline: null, about: null, role: null, status: "reading", archived_at: null, last_good_read_at: null, auto_draft: true }],
      tl_reads: [],
    });
    let started = 0;
    const apify = { startRun: async () => ({ id: `run-${++started}`, status: "RUNNING" }), getRun: async () => ({ status: "RUNNING" }), datasetItems: async () => [] };
    const flaky = { ...m.db, from: (t: string) => {
      const q = m.db.from(t);
      return t === "tl_reads" ? { ...q, update: () => ({ eq: async () => ({ data: null, error: { message: "database busy" } }) }) } : q;
    } };
    const deps = { now: () => NOW, apify: () => apify as never, fetchImage: async () => null, storage: m.db.storage };
    const job = { id: "job-1", kind: "tl_read", client_id: "c1", payload: { person_id: "p1" }, attempts: 1, max_attempts: 3, status: "running" } as { payload: Record<string, unknown>; attempts: number };
    const first = await runTlRead(flaky as never, job as never, deps);
    expect(first.status).toBe("queued");
    job.payload = first.payload as Record<string, unknown>;
    job.attempts = 2;
    await runTlRead(flaky as never, job as never, deps);
    expect(started).toBe(1);
  });
});
