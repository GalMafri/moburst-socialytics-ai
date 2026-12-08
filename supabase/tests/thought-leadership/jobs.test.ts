// @vitest-environment node
// What every thought leadership job shares (thought-leadership/jobs.ts): the
// seven kinds wired into the scheduled-jobs worker and handed to the
// function, one open job per person, piece or client, the run-time checks a
// job makes before it does anything, claims on a piece held by an open job,
// and the sweep that releases what a dead job left behind. Spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md, section 8.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Whether a Firecrawl key is set (S-07): on unless a test turns it off.
const keys = vi.hoisted(() => ({ firecrawl: true }));
vi.mock("../../functions/_shared/paid/index.ts", () => ({ hasKey: async (p: string) => (p === "firecrawl" ? keys.firecrawl : true) }));
import { functionsDir } from "../paths.ts";
import { memDb } from "./memDb.ts";
import { claim, dedupeKey, queueJob, spendOn, stillRunnable, sweepStuck, type TlJobKind } from "../../functions/thought-leadership/jobs.ts";
import { workerTick } from "../../functions/run-scheduled-jobs/worker.ts";
import { makeJobStore } from "../../functions/run-scheduled-jobs/store.ts";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

const KINDS: TlJobKind[] = ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"];
const NOW = new Date("2026-11-30T09:00:00.000Z");
const BUCKET = "design-references";

const client = (over: Record<string, unknown> = {}) => ({ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true, ...over });
const person = (over: Record<string, unknown> = {}) => ({ id: "p1", client_id: "c1", status: "ready", archived_at: null, auto_draft: true, ...over });
const piece = (over: Record<string, unknown> = {}) => ({
  id: "pc1", client_id: "c1", person_id: "p1", kind: "post", status: "idea", status_before_claim: null, claim_job_id: null, claimed_at: null, image_source: null, body: null, ...over,
});
const spend = (value = "true") => ({ key: "tl_spend_approved", value });
const jobRow = (over: Record<string, unknown>) => ({ client_id: "c1", status: "queued", attempts: 0, max_attempts: 3, available_at: NOW.toISOString(), payload: {}, ...over });

function job(over: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: "j1", kind: "tl_read", client_id: "c1", schedule_id: null, occurrence: null, priority: 40, stagger_seconds: 0, status: "running", phase: null,
    report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
    payload: { person_id: "p1", scheduled: true }, created_at: NOW.toISOString(), started_at: NOW.toISOString(), finished_at: null, ...over,
  };
}

describe("wiring", () => {
  const index = readFileSync(join(functionsDir, "run-scheduled-jobs", "index.ts"), "utf8");
  const types = readFileSync(join(functionsDir, "_shared", "scheduled-jobs", "types.ts"), "utf8");
  const config = readFileSync(join(functionsDir, "..", "config.toml"), "utf8");
  const labels = index.slice(index.indexOf("const JOB_LABELS"), index.indexOf("};", index.indexOf("const JOB_LABELS")));

  it.each(KINDS)("%s is a job kind with a label, handed to the thought-leadership-jobs function", (kind) => {
    expect(types).toContain(`"${kind}"`);
    expect(labels).toMatch(new RegExp(`\\b${kind}: "[a-z][^"]+",`));
    expect(index).toContain(`case "${kind}": return runElsewhere("thought-leadership-jobs", job);`);
  });

  it.each(["thought-leadership", "thought-leadership-jobs"])("%s has a config entry that checks its caller itself", (fn) => {
    expect(config).toMatch(new RegExp(`^\\[functions\\.${fn}\\]\\nverify_jwt = false$`, "m"));
  });
});

describe("dedupeKey", () => {
  it("is the kind, the ref and a fresh uuid, so the open-job index does the deduping", () => {
    const a = dedupeKey("tl_read", "p1");
    const b = dedupeKey("tl_read", "p1");
    expect(a).toMatch(/^tl_read:p1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe("queueJob", () => {
  it("queues one open job per person: a second one for the same person is not queued", async () => {
    const m = memDb();
    const first = await queueJob(m.db, "tl_read", "c1", { person_id: "p1", requested_by: "u1", requested_by_staff: false }, NOW);
    const second = await queueJob(m.db, "tl_read", "c1", { person_id: "p1", scheduled: true }, NOW);
    expect(first).toEqual({ queued: true, jobId: expect.any(String) });
    expect(second).toEqual({ queued: false });
    expect(m.rows("scheduled_jobs")).toHaveLength(1);
    expect(m.rows("scheduled_jobs")[0]).toMatchObject({
      id: first.jobId, kind: "tl_read", client_id: "c1", status: "queued", available_at: NOW.toISOString(),
      payload: { person_id: "p1", requested_by: "u1", requested_by_staff: false }, dedupe_key: expect.stringMatching(/^tl_read:p1:/),
    });
  });

  it("queues again once the open job has finished, and keeps people, kinds and pieces apart", async () => {
    const m = memDb();
    const first = await queueJob(m.db, "tl_read", "c1", { person_id: "p1" }, NOW);
    expect((await queueJob(m.db, "tl_read", "c1", { person_id: "p2" }, NOW)).queued).toBe(true);
    expect((await queueJob(m.db, "tl_learn", "c1", { person_id: "p1" }, NOW)).queued).toBe(true);
    expect((await queueJob(m.db, "tl_draft", "c1", { piece_id: "pc1", person_id: "p1" }, NOW)).queued).toBe(true);
    expect((await queueJob(m.db, "tl_draft", "c1", { piece_id: "pc1", person_id: "p1" }, NOW)).queued).toBe(false);
    expect((await queueJob(m.db, "tl_image", "c1", { piece_id: "pc1", person_id: "p1" }, NOW)).queued).toBe(true);
    m.rows("scheduled_jobs").find((r) => r.id === first.jobId)!.status = "failed";
    expect((await queueJob(m.db, "tl_read", "c1", { person_id: "p1" }, NOW)).queued).toBe(true);
  });

  it("keys the proof job on the client", async () => {
    const m = memDb();
    expect((await queueJob(m.db, "tl_proof", "c1", { scheduled: true }, NOW)).queued).toBe(true);
    expect((await queueJob(m.db, "tl_proof", "c1", { scheduled: true }, NOW)).queued).toBe(false);
    expect((await queueJob(m.db, "tl_proof", "c2", { scheduled: true }, NOW)).queued).toBe(true);
  });

  it("refuses a payload without the id its index is on", async () => {
    const m = memDb();
    await expect(queueJob(m.db, "tl_plan", "c1", { scheduled: true }, NOW)).rejects.toThrow(/person_id/);
    await expect(queueJob(m.db, "tl_image", "c1", { person_id: "p1" }, NOW)).rejects.toThrow(/piece_id/);
    expect(m.rows("scheduled_jobs")).toHaveLength(0);
  });

  it("throws any other database error", async () => {
    const db = { from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "42501", message: "permission denied" } }) }) }) }) };
    await expect(queueJob(db, "tl_read", "c1", { person_id: "p1" }, NOW)).rejects.toThrow(/permission denied/);
  });
});

describe("spendOn", () => {
  it("is on only when spend is approved globally and allowed for the client", async () => {
    expect(await spendOn(memDb({ app_settings: [spend()], clients: [client()] }).db, "c1")).toBe(true);
    expect(await spendOn(memDb({ app_settings: [spend("false")], clients: [client()] }).db, "c1")).toBe(false);
    expect(await spendOn(memDb({ app_settings: [], clients: [client()] }).db, "c1")).toBe(false);
    expect(await spendOn(memDb({ app_settings: [spend()], clients: [client({ tl_spend_allowed: false })] }).db, "c1")).toBe(false);
    expect(await spendOn(memDb({ app_settings: [spend()], clients: [] }).db, "c1")).toBe(false);
  });
});

describe("stillRunnable", () => {
  const seed = (over: { client?: Record<string, unknown>; person?: Record<string, unknown>; setting?: string; pieces?: Record<string, unknown>[] } = {}) =>
    memDb({ app_settings: [spend(over.setting)], clients: [client(over.client), client({ id: "c2" })], tl_people: [person(over.person)], tl_pieces: over.pieces ?? [piece()] });

  it("lets a job run when everything still holds", async () => {
    expect(await stillRunnable(seed().db, job(), {})).toBeNull();
    expect(await stillRunnable(seed().db, job({ kind: "tl_draft", payload: { piece_id: "pc1", person_id: "p1", scheduled: true } }), { autoDraft: true })).toBeNull();
    expect(await stillRunnable(seed().db, job({ kind: "tl_proof", payload: { scheduled: true } }), {})).toBeNull();
  });

  it("is spend_off when only the client's spend is off, or only the global switch", async () => {
    expect(await stillRunnable(seed({ client: { tl_spend_allowed: false } }).db, job(), {})).toBe("spend_off");
    expect(await stillRunnable(seed({ setting: "false" }).db, job(), {})).toBe("spend_off");
    expect(await stillRunnable(seed({ client: { tl_spend_allowed: false } }).db, job({ kind: "tl_proof", payload: { scheduled: true } }), {})).toBe("spend_off");
  });

  it("is switch_off when the client's tab is off, unless a staff member started the job", async () => {
    expect(await stillRunnable(seed({ client: { thought_leadership_enabled: false } }).db, job(), {})).toBe("switch_off");
    expect(await stillRunnable(seed({ client: { thought_leadership_enabled: false } }).db, job({ payload: { person_id: "p1", requested_by: "u9", requested_by_staff: false } }), {})).toBe("switch_off");
    expect(await stillRunnable(seed({ client: { thought_leadership_enabled: false } }).db, job({ payload: { person_id: "p1", requested_by: "u9", requested_by_staff: true } }), {})).toBeNull();
  });

  it("is archived when the person is archived or gone, or the client is archived", async () => {
    expect(await stillRunnable(seed({ person: { archived_at: NOW.toISOString() } }).db, job(), {})).toBe("archived");
    expect(await stillRunnable(seed().db, job({ payload: { person_id: "p-gone" } }), {})).toBe("archived");
    expect(await stillRunnable(seed({ client: { archived_at: NOW.toISOString() } }).db, job(), {})).toBe("archived");
    expect(await stillRunnable(seed().db, job({ kind: "tl_draft", payload: { piece_id: "pc-gone", person_id: "p1" } }), {})).toBe("archived");
  });

  it("is client_mismatch when the person or the piece belongs to another client than the job", async () => {
    expect(await stillRunnable(seed().db, job({ client_id: "c2" }), {})).toBe("client_mismatch");
    expect(await stillRunnable(seed({ pieces: [piece({ client_id: "c2" })] }).db, job({ kind: "tl_draft", payload: { piece_id: "pc1", person_id: "p1" } }), {})).toBe("client_mismatch");
    expect(await stillRunnable(seed({ pieces: [piece({ person_id: "p2" })] }).db, job({ kind: "tl_draft", payload: { piece_id: "pc1", person_id: "p1" } }), {})).toBe("client_mismatch");
  });

  it("is auto_draft_off for scheduled drafting when the person's Auto-draft is off", async () => {
    const draft = job({ kind: "tl_draft", payload: { piece_id: "pc1", person_id: "p1", scheduled: true } });
    expect(await stillRunnable(seed({ person: { auto_draft: false } }).db, draft, { autoDraft: true })).toBe("auto_draft_off");
    expect(await stillRunnable(seed({ person: { auto_draft: false } }).db, draft, {})).toBeNull();
  });

  it("reports the archive and the switch before spend, so spend coming back never requeues them", async () => {
    expect(await stillRunnable(seed({ person: { archived_at: NOW.toISOString() }, setting: "false" }).db, job(), {})).toBe("archived");
    expect(await stillRunnable(seed({ client: { thought_leadership_enabled: false }, setting: "false" }).db, job(), {})).toBe("switch_off");
  });
});

describe("claim", () => {
  const seed = (pieces = [piece()], jobs: Record<string, unknown>[] = []) =>
    memDb({ tl_pieces: pieces, scheduled_jobs: [jobRow({ id: "jA", kind: "tl_draft", status: "running", payload: { piece_id: "pc1" } }), ...jobs] });

  it("takes an unclaimed piece, keeping where it goes back to", async () => {
    const m = seed();
    expect(await claim(m.db, "pc1", "jA", NOW)).toBe(true);
    expect(m.rows("tl_pieces")[0]).toMatchObject({ status: "drafting", status_before_claim: "idea", claim_job_id: "jA", claimed_at: NOW.toISOString() });
    expect(await claim(m.db, "pc1", "jA", NOW)).toBe(true);
  });

  it("is refused to a second job while the first is open, and given to it once the first has failed", async () => {
    const m = seed([piece({ status: "draft" })], [jobRow({ id: "jB", kind: "tl_draft", status: "queued", payload: { piece_id: "pc1", x: 1 } })]);
    expect(await claim(m.db, "pc1", "jA", NOW)).toBe(true);
    expect(await claim(m.db, "pc1", "jB", NOW)).toBe(false);
    m.rows("scheduled_jobs").find((r) => r.id === "jA")!.status = "queued";
    expect(await claim(m.db, "pc1", "jB", NOW)).toBe(false);
    m.rows("scheduled_jobs").find((r) => r.id === "jA")!.status = "failed";
    const later = new Date(NOW.getTime() + 60_000);
    expect(await claim(m.db, "pc1", "jB", later)).toBe(true);
    expect(m.rows("tl_pieces")[0]).toMatchObject({ status: "drafting", status_before_claim: "draft", claim_job_id: "jB", claimed_at: later.toISOString() });
  });

  it("takes a piece whose claiming job is gone", async () => {
    const m = seed([piece({ status: "drafting", status_before_claim: "approved", claim_job_id: "j-deleted" })]);
    expect(await claim(m.db, "pc1", "jA", NOW)).toBe(true);
    expect(m.rows("tl_pieces")[0]).toMatchObject({ status_before_claim: "approved", claim_job_id: "jA" });
  });

  it("never takes a published or discarded piece, or one that is not there", async () => {
    expect(await claim(seed([piece({ status: "published" })]).db, "pc1", "jA", NOW)).toBe(false);
    expect(await claim(seed([piece({ status: "discarded" })]).db, "pc1", "jA", NOW)).toBe(false);
    expect(await claim(seed([]).db, "pc1", "jA", NOW)).toBe(false);
  });

  it("loses the race when another job took the piece between the read and the write", async () => {
    const m = seed();
    const racing = {
      from(t: string) {
        const b = m.db.from(t);
        if (t !== "tl_pieces") return b;
        const update = b.update.bind(b);
        b.update = (p: Record<string, unknown>) => {
          m.rows("tl_pieces")[0].claim_job_id = "jOther";
          return update(p);
        };
        return b;
      },
    };
    expect(await claim(racing, "pc1", "jA", NOW)).toBe(false);
    expect(m.rows("tl_pieces")[0].claim_job_id).toBe("jOther");
  });
});

describe("sweepStuck without a Firecrawl key (S-07)", () => {
  it("queues no proof job for a pending page, however often it sweeps", async () => {
    keys.firecrawl = false;
    try {
      const m = memDb({
        app_settings: [spend()], clients: [client()], tl_people: [], tl_pieces: [],
        tl_proof: [{ id: "pr1", client_id: "c1", status: "pending", removed_at: null }], scheduled_jobs: [],
      });
      for (let i = 0; i < 4; i++) await sweepStuck(m.db, "c1", NOW);
      expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof")).toHaveLength(0);
      keys.firecrawl = true;
      await sweepStuck(m.db, "c1", NOW);
      expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof")).toHaveLength(1);
    } finally {
      keys.firecrawl = true;
    }
  });
});

describe("sweepStuck", () => {
  const seed = (over: { setting?: string; client?: Record<string, unknown>; jobs?: Record<string, unknown>[]; proof?: Record<string, unknown>[] } = {}) => memDb({
    app_settings: [spend(over.setting)],
    clients: [client(over.client)],
    tl_people: [
      person({ id: "p-dead", status: "reading" }),
      person({ id: "p-reread", status: "reading", last_good_read_at: "2026-11-01T00:00:00.000Z", voice: null, topics: [{ name: "Zero trust", state: "learned" }] }),
      // Read well, but its first learning died: nothing learned, so never ready.
      person({ id: "p-unlearned", status: "reading", last_good_read_at: "2026-11-30T08:00:00.000Z", voice: null, topics: [] }),
      person({ id: "p-live", status: "reading" }),
      person({ id: "p-ready", status: "ready" }),
      person({ id: "p-other", client_id: "c2", status: "reading" }),
    ],
    tl_pieces: [
      piece({ id: "pc-dead", status: "drafting", status_before_claim: "waiting_approval", claim_job_id: "j-failed" }),
      piece({ id: "pc-live", status: "drafting", status_before_claim: "idea", claim_job_id: "j-draft" }),
      piece({ id: "pc-img-dead", status: "draft", image_source: "pending" }),
      piece({ id: "pc-img-live", status: "draft", image_source: "pending" }),
      piece({ id: "pc-other", client_id: "c2", status: "drafting", status_before_claim: "idea", claim_job_id: "j-x" }),
    ],
    tl_proof: over.proof ?? [{ id: "pr1", client_id: "c1", status: "pending", removed_at: null }],
    scheduled_jobs: over.jobs ?? [
      jobRow({ id: "j-failed", kind: "tl_draft", status: "failed", payload: { piece_id: "pc-dead", person_id: "p1" } }),
      jobRow({ id: "j-draft", kind: "tl_draft", status: "running", payload: { piece_id: "pc-live", person_id: "p1" } }),
      jobRow({ id: "j-learn", kind: "tl_learn", status: "queued", payload: { person_id: "p-live" } }),
      jobRow({ id: "j-read-done", kind: "tl_read", status: "done", payload: { person_id: "p-dead" } }),
      jobRow({ id: "j-img", kind: "tl_image", status: "running", payload: { piece_id: "pc-img-live", person_id: "p1" } }),
      jobRow({ id: "j-img-old", kind: "tl_image", status: "failed", payload: { piece_id: "pc-img-dead", person_id: "p1" } }),
    ],
  }, {
    files: {
      [BUCKET]: [
        "c1/people/p-dead/candidates/1.jpg", "c1/people/p-dead/candidates/2.jpg", "c1/people/p-dead/look-1.png",
        "c1/people/p-live/candidates/1.jpg",
        "c1/people/p-ready/candidates/9.jpg",
        "c2/people/p-other/candidates/1.jpg",
      ],
    },
  });

  it("releases what a dead job left and leaves live work alone", async () => {
    const m = seed();
    const r = await sweepStuck(m.db, "c1", NOW);
    expect(r).toEqual({ pieces: 1, people: 3, images: 1 });
    const pc = (id: string) => m.rows("tl_pieces").find((p) => p.id === id)!;
    const pe = (id: string) => m.rows("tl_people").find((p) => p.id === id)!;
    expect(pc("pc-dead")).toMatchObject({ status: "waiting_approval", status_before_claim: null, claim_job_id: null, claimed_at: null });
    expect(pc("pc-live")).toMatchObject({ status: "drafting", claim_job_id: "j-draft" });
    expect(pc("pc-other")).toMatchObject({ status: "drafting", claim_job_id: "j-x" });
    expect(pe("p-dead").status).toBe("read_failed");
    // A person with a good read and a learning before keeps working: a dead re-read sends them back to ready.
    expect(pe("p-reread").status).toBe("ready");
    // A good read whose first learning died is a failed read: never ready with nothing learned.
    expect(pe("p-unlearned").status).toBe("read_failed");
    expect(pe("p-live").status).toBe("reading");
    expect(pe("p-other").status).toBe("reading");
    expect(pc("pc-img-dead").image_source).toBe("none");
    expect(pc("pc-img-live").image_source).toBe("pending");
    // The pending proof row gets a proof job.
    const proofJobs = m.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof");
    expect(proofJobs).toHaveLength(1);
    expect(proofJobs[0]).toMatchObject({ client_id: "c1", status: "queued", available_at: NOW.toISOString() });
    // Candidates of people no longer reading are deleted; kept graphics, a person still reading and other clients are not touched.
    expect(m.files(BUCKET)).toEqual([
      "c1/people/p-dead/look-1.png",
      "c1/people/p-live/candidates/1.jpg",
      "c2/people/p-other/candidates/1.jpg",
    ]);
  });

  it("does nothing the second time", async () => {
    const m = seed();
    await sweepStuck(m.db, "c1", NOW);
    expect(await sweepStuck(m.db, "c1", NOW)).toEqual({ pieces: 0, people: 0, images: 0 });
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof")).toHaveLength(1);
  });

  it("queues no proof job while spend or the client's tab is off, or one is already open", async () => {
    for (const m of [seed({ setting: "false" }), seed({ client: { tl_spend_allowed: false } }), seed({ client: { thought_leadership_enabled: false } })]) {
      await sweepStuck(m.db, "c1", NOW);
      expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof")).toHaveLength(0);
    }
    const open = seed({ jobs: [jobRow({ id: "j-proof", kind: "tl_proof", status: "running", payload: { scheduled: true } })] });
    await sweepStuck(open.db, "c1", NOW);
    expect(open.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof")).toHaveLength(1);
  });

  it("queues no proof job when no proof row is pending", async () => {
    const m = seed({ proof: [{ id: "pr1", client_id: "c1", status: "read", removed_at: null }, { id: "pr2", client_id: "c1", status: "pending", removed_at: NOW.toISOString() }] });
    await sweepStuck(m.db, "c1", NOW);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_proof")).toHaveLength(0);
  });

  it("leaves a read and an image started while it runs alone (job queued first, then the row set)", async () => {
    // "Read again" and "Generate image" land between the sweep's first read and its second one.
    const m = memDb({
      app_settings: [spend()], clients: [client()], tl_proof: [], scheduled_jobs: [],
      tl_people: [person({ id: "p-new", status: "ready" })],
      tl_pieces: [piece({ id: "pc-new", status: "draft", image_source: null })],
    }, { files: { [BUCKET]: ["c1/people/p-new/candidates/1.jpg"] } });
    let fired = false;
    const act = () => {
      m.rows("scheduled_jobs").push(jobRow({ id: "j-read", kind: "tl_read", payload: { person_id: "p-new" } }), jobRow({ id: "j-image", kind: "tl_image", payload: { piece_id: "pc-new", person_id: "p-new" } }));
      m.rows("tl_people")[0].status = "reading";
      m.rows("tl_pieces")[0].image_source = "pending";
    };
    const racing = {
      storage: m.db.storage,
      from(t: string) {
        const b = m.db.from(t);
        const then = b.then.bind(b);
        b.then = ((resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => then((v) => {
          if (!fired) {
            fired = true;
            act();
          }
          return resolve(v);
        }, reject)) as typeof b.then;
        return b;
      },
    };
    expect(await sweepStuck(racing, "c1", NOW)).toEqual({ pieces: 0, people: 0, images: 0 });
    expect(fired).toBe(true);
    expect(m.rows("tl_people")[0].status).toBe("reading");
    expect(m.rows("tl_pieces")[0].image_source).toBe("pending");
    expect(m.files(BUCKET)).toEqual(["c1/people/p-new/candidates/1.jpg"]);
  });

  it("keeps the candidates of a person whose read is queued but who is not reading yet", async () => {
    const m = memDb({
      app_settings: [spend()], clients: [client()], tl_proof: [], tl_pieces: [],
      tl_people: [person({ id: "p-queued", status: "read_failed" }), person({ id: "p-old", status: "ready" })],
      scheduled_jobs: [jobRow({ id: "j-read", kind: "tl_read", payload: { person_id: "p-queued" } })],
    }, { files: { [BUCKET]: ["c1/people/p-queued/candidates/1.jpg", "c1/people/p-old/candidates/1.jpg"] } });
    await sweepStuck(m.db, "c1", NOW);
    expect(m.files(BUCKET)).toEqual(["c1/people/p-queued/candidates/1.jpg"]);
  });

  it("sends a drafting piece with no previous status back to a draft or an idea", async () => {
    const m = memDb({
      app_settings: [spend()], clients: [client()], tl_people: [], tl_proof: [], scheduled_jobs: [],
      tl_pieces: [piece({ id: "a", status: "drafting", claim_job_id: null, body: "Some words" }), piece({ id: "b", status: "drafting", claim_job_id: "j-gone" })],
    });
    expect(await sweepStuck(m.db, "c1", NOW)).toEqual({ pieces: 2, people: 0, images: 0 });
    expect(m.rows("tl_pieces").map((p) => p.status)).toEqual(["draft", "idea"]);
  });
});

describe("a job of many stages under the worker's attempt cap", () => {
  // The lease as scheduled_jobs_lease (migration 20261113103000) does it:
  // a job leased more than max_attempts times is closed as failed, and each
  // lease counts an attempt.
  function leaseFrom(rows: Record<string, unknown>[], now: () => Date) {
    return async (): Promise<ScheduledJob | null> => {
      for (const r of rows) {
        const exhausted = (r.attempts as number) > (r.max_attempts as number);
        if (exhausted && r.status === "queued") Object.assign(r, { status: "failed", reason: `Tried ${r.attempts} times without finishing.`, finished_at: now().toISOString() });
      }
      const due = rows.find((r) => r.status === "queued" && Date.parse(String(r.available_at)) <= now().getTime() && (r.attempts as number) <= (r.max_attempts as number));
      if (!due) return null;
      Object.assign(due, { status: "running", attempts: (due.attempts as number) + 1 });
      return { ...due } as unknown as ScheduledJob;
    };
  }

  async function runStages(moveOn: Partial<JobOutcome>) {
    let clock = NOW.getTime();
    const now = () => new Date(clock);
    const m = memDb({ scheduled_jobs: [jobRow({ id: "j8", kind: "tl_learn", payload: { person_id: "p1", state: { stage: 0 } } })] });
    const store = makeJobStore(m.db as never);
    const seen: string[] = [];
    const run = async (j: ScheduledJob): Promise<JobOutcome> => {
      const stage = Number((j.payload?.state as { stage: number }).stage);
      seen.push(String(j.payload?.person_id));
      if (stage === 7) return { status: "done", result: { stages: 8 } };
      return { status: "queued", reason: `Stage ${stage} done.`, available_at: now().toISOString(), payload: { person_id: "p1", state: { stage: stage + 1 } }, ...moveOn };
    };
    for (let tick = 0; tick < 20; tick++) {
      await workerTick({
        now, lease: leaseFrom(m.rows("scheduled_jobs"), now), run, finish: (j, o) => store.finish(j, o),
        closeAbandoned: async () => [], releaseReady: async () => 0,
      });
      clock += 60_000;
    }
    return { row: m.rows("scheduled_jobs")[0], seen };
  }

  it("finishes all 8 stages because each stage that moves on starts its attempts again", async () => {
    const { row, seen } = await runStages({ resetAttempts: true });
    expect(row).toMatchObject({ status: "done", result: { stages: 8 } });
    expect(seen).toEqual(Array(8).fill("p1"));
  });

  it("would be closed for attempts without that", async () => {
    const { row } = await runStages({});
    expect(row).toMatchObject({ status: "failed", reason: "Tried 4 times without finishing." });
  });
});
