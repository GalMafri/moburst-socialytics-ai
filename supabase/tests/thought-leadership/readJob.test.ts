// @vitest-environment node
// A person's LinkedIn posts read as one tl_read job (thought-leadership/readJob.ts):
// the run-time checks before any Apify call, start-then-look with the
// worker's semantics (queued + deferred, resetAttempts on a stage that moves
// on), the posts stored on (person_id, key), up to 8 LinkedIn-hosted images
// copied as candidates, tl_learn queued, and a failed read that is never
// "no posts". Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.1.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";
import { memDb } from "./memDb.ts";
import { ApifyTokenMissing, type ApifyClient, type ApifyRun } from "../../functions/_shared/apify/client.ts";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import { PAGE_POSTS_ACTOR, pagePostsInput, POSTS_ACTOR, postsInput, PROFILE_ACTOR, profileInput } from "../../functions/thought-leadership/reader.ts";
import {
  FIRST_READ_DAYS, GIVE_UP_MINUTES, LOOK_AGAIN_MINUTES, MAX_LOOK_IMAGES, READ_MAX_POSTS, RESULTS_READ_DAYS, RUN_RETRIES, runTlRead,
} from "../../functions/thought-leadership-jobs/readJob.ts";

const NOW = new Date("2026-11-30T09:00:00.000Z");
const BUCKET = "design-references";
const FOLDER = "c1/people/p1/sources";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

type Script = { status: string; items: unknown[]; usd?: number; looks?: number };

/** script: the posts runs, in order. profile: the one profile run (default: succeeded with no items; "refused": the start throws). */
function fakeApify(script: Script[], profile: Script | "refused" = { status: "SUCCEEDED", items: [], usd: 0 }) {
  const started: Array<{ actor: string; input: unknown; opts: unknown }> = [];
  const profileStarted: Array<{ actor: string; input: unknown }> = [];
  const runs = new Map<string, Script & { seen: number }>();
  const client: ApifyClient = {
    async startRun(actor, input, opts) {
      if (actor === PROFILE_ACTOR.id) {
        profileStarted.push({ actor, input });
        if (profile === "refused") throw new Error("Apify refused the profile run");
        const id = `profile-${profileStarted.length}`;
        runs.set(id, { ...profile, seen: 0 });
        return { id, status: "RUNNING", defaultDatasetId: `ds-${id}` } as ApifyRun;
      }
      started.push({ actor, input, opts });
      const next = script.shift() ?? { status: "SUCCEEDED", items: [] };
      const id = `run-${started.length}`;
      runs.set(id, { ...next, seen: 0 });
      return { id, status: "RUNNING", defaultDatasetId: `ds-${id}` } as ApifyRun;
    },
    async getRun(id) {
      const r = runs.get(id)!;
      r.seen++;
      const status = r.seen <= (r.looks ?? 0) ? "RUNNING" : r.status;
      return { id, status, defaultDatasetId: `ds-${id}`, usageTotalUsd: r.usd ?? 0.01 } as ApifyRun;
    },
    async datasetPage() {
      return [];
    },
    async datasetItems(ds) {
      return runs.get(ds.replace(/^ds-/, ""))!.items;
    },
  };
  return { client, started, profileStarted };
}

function images(fail: string[] = []) {
  const fetched: string[] = [];
  const fetchImage = async (url: string) => {
    fetched.push(url);
    if (fail.includes(url)) return null;
    return url.endsWith(".png") ? PNG : JPEG;
  };
  return { fetchImage, fetched };
}

const client = (over: Record<string, unknown> = {}) => ({ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true, ...over });
const person = (over: Record<string, unknown> = {}) => ({
  id: "p1", client_id: "c1", linkedin_slug: "jane-doe", linkedin_url: "https://www.linkedin.com/in/jane-doe", status: "reading", archived_at: null, auto_draft: true,
  headline: null, last_read_at: null, last_good_read_at: null, ...over,
});

function setup(over: { client?: Record<string, unknown>; person?: Record<string, unknown>; spend?: string; extra?: Record<string, Record<string, unknown>[]>; files?: string[] } = {}) {
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: over.spend ?? "true" }],
    clients: [client(over.client), client({ id: "c2", name: "Other" })],
    tl_people: [person(over.person)],
    ...(over.extra ?? {}),
  }, { files: { [BUCKET]: over.files ?? [] } });
}

const BASE = { person_id: "p1", requested_by: "u1", requested_by_staff: true };
/** What an earlier learning left on the person (learn/learnJob.ts finish). */
const LEARNED = { voice: null, topics: [{ name: "Zero trust", state: "learned" }] };

function job(payload: Record<string, unknown> = BASE, over: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: "j1", kind: "tl_read", client_id: "c1", schedule_id: null, occurrence: null, priority: 40, stagger_seconds: 0, status: "running", phase: null,
    report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
    payload, created_at: NOW.toISOString(), started_at: NOW.toISOString(), finished_at: null, ...over,
  };
}

const at = (i: number) => new Date(NOW.getTime() + i * LOOK_AGAIN_MINUTES * 60_000);

/** Runs the job, feeding each outcome's payload back in as the worker does, until it ends. */
async function drive(db: unknown, apify: ApifyClient, fetchImage: (url: string) => Promise<Uint8Array | null>, storage: unknown, payload: Record<string, unknown> = BASE) {
  const outcomes: JobOutcome[] = [];
  for (let i = 0; i < 20; i++) {
    const out = await runTlRead(db, job(payload), { now: () => at(i), apify: () => apify, fetchImage, storage });
    outcomes.push(out);
    if (out.status !== "queued") break;
    payload = out.payload as Record<string, unknown>;
  }
  return outcomes;
}

const author = { publicIdentifier: "jane-doe", name: "Jane Doe", info: "Founder at Acme", linkedinUrl: "https://www.linkedin.com/in/jane-doe" };
const item = (id: string, date: string, over: Record<string, unknown> = {}) => ({
  type: "post", id, linkedinUrl: `https://www.linkedin.com/posts/jane-doe_${id}`, content: `Post ${id}`, author, postedAt: { date },
  engagement: { likes: 10, comments: 2, shares: 1 }, ...over,
});
const img = (...urls: string[]) => ({ postImages: urls.map((url) => ({ url })) });
const repost = (id: string, date: string) => item(id, date, { repost: true, author: { ...author, publicIdentifier: "someone-else" } });

describe("runTlRead: checks before any Apify call", () => {
  const cases: Array<[string, Parameters<typeof setup>[0], Record<string, unknown>?]> = [
    ["spend_off", { spend: "false" }],
    ["spend_off", { client: { tl_spend_allowed: false } }],
    ["switch_off", { client: { thought_leadership_enabled: false } }, { person_id: "p1", requested_by: "u2", requested_by_staff: false }],
    ["archived", { person: { archived_at: "2026-11-29T00:00:00.000Z" } }],
    ["client_mismatch", { person: { client_id: "c2" } }],
  ];
  it.each(cases)("ends as skipped with %s, nothing started or recorded", async (reason, over, payload) => {
    const m = setup(over);
    const { client: apify, started } = fakeApify([]);
    const { fetchImage, fetched } = images();
    const out = await runTlRead(m.db, job(payload ?? BASE), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
    expect(out).toMatchObject({ status: "skipped", reason, payload: { person_id: "p1", state: null } });
    expect(started).toHaveLength(0);
    expect(fetched).toHaveLength(0);
    expect(m.rows("tl_reads")).toHaveLength(0);
  });

  it("sends a person with a good read and a learning before back to ready when a skip leaves them reading", async () => {
    const good = "2026-06-01T00:00:00.000Z";
    for (const [over, apifyThrows] of [[{ spend: "false" }, false], [{ client: { thought_leadership_enabled: false } }, false], [{}, true]] as const) {
      const m = setup({ ...over, person: { last_good_read_at: good, ...LEARNED } });
      const { client: apify } = fakeApify([]);
      const { fetchImage } = images();
      const out = await runTlRead(m.db, job({ person_id: "p1" }), { now: () => NOW, apify: () => { if (apifyThrows) throw new ApifyTokenMissing(); return apify; }, fetchImage, storage: m.db.storage });
      expect(out.status).toBe("skipped");
      expect(m.rows("tl_people")[0]).toMatchObject({ status: "ready", last_good_read_at: good, last_read_at: null });
    }
  });

  it("never makes a person ready when their read was good but their learning failed (a retry that is skipped)", async () => {
    // The first read succeeded (last_good_read_at set), the learning failed (read_failed), staff retried (reading).
    for (const [over, apifyThrows] of [[{ spend: "false" }, false], [{ client: { thought_leadership_enabled: false } }, false], [{}, true]] as const) {
      const m = setup({ ...over, person: { last_good_read_at: "2026-11-30T08:00:00.000Z", voice: null, topics: [] } });
      const { client: apify } = fakeApify([]);
      const { fetchImage } = images();
      const out = await runTlRead(m.db, job({ person_id: "p1" }), { now: () => NOW, apify: () => { if (apifyThrows) throw new ApifyTokenMissing(); return apify; }, fetchImage, storage: m.db.storage });
      expect(out.status).toBe("skipped");
      // Left to the sweep, which marks it read_failed.
      expect(m.rows("tl_people")[0].status).toBe("reading");
    }
  });

  it("leaves a person with no good read to the sweep when a skip leaves them reading, and never touches an archived or other client's person", async () => {
    for (const over of [{ spend: "false" }, { person: { archived_at: "2026-11-29T00:00:00.000Z", last_good_read_at: "2026-06-01T00:00:00.000Z" } }, { person: { client_id: "c2", last_good_read_at: "2026-06-01T00:00:00.000Z" } }]) {
      const m = setup(over);
      const { client: apify } = fakeApify([]);
      const { fetchImage } = images();
      await runTlRead(m.db, job(), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
      expect(m.rows("tl_people")[0].status).toBe("reading");
    }
  });

  it("skips without an Apify token, with nothing started", async () => {
    const m = setup();
    const { fetchImage } = images();
    const out = await runTlRead(m.db, job(), { now: () => NOW, apify: () => { throw new ApifyTokenMissing(); }, fetchImage, storage: m.db.storage });
    expect(out).toMatchObject({ status: "skipped", reason: "no_apify_token", payload: { person_id: "p1", state: null } });
    expect(m.rows("tl_reads")).toHaveLength(0);
    expect(m.rows("tl_person_posts")).toHaveLength(0);
  });

  it("fails a job that names no person", async () => {
    const m = setup();
    const { client: apify, started } = fakeApify([]);
    const { fetchImage } = images();
    const out = await runTlRead(m.db, job({}), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
    expect(out.status).toBe("failed");
    expect(started).toHaveLength(0);
  });
});

describe("runTlRead: start then look", () => {
  it("starts the posts run for three years, at most 100 posts, beside the profile run, and looks again in 3 minutes", async () => {
    const m = setup();
    const { client: apify, started } = fakeApify([{ status: "SUCCEEDED", items: [] }]);
    const { fetchImage } = images();
    const out = await runTlRead(m.db, job(), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
    expect(out).toMatchObject({
      status: "queued", deferred: true, resetAttempts: true, available_at: new Date(NOW.getTime() + 3 * 60_000).toISOString(),
      payload: { person_id: "p1", requested_by: "u1", requested_by_staff: true, state: { stage: "posts", run_id: "run-1", tries: 0 } },
    });
    expect(LOOK_AGAIN_MINUTES).toBe(3);
    // 3 Dec 2026: a year held 2 of Jonathan Wolf's posts; his posts on housing policy and data were older. Three years,
    // still at most 100 posts, so a frequent poster costs no more.
    expect(FIRST_READ_DAYS).toBe(3 * 365);
    expect(READ_MAX_POSTS).toBe(100);
    const since = new Date(NOW.getTime() - 3 * 365 * 86_400_000).toISOString().slice(0, 10);
    expect(started).toEqual([{ actor: POSTS_ACTOR.id, input: postsInput("jane-doe", since, 100), opts: { timeoutSecs: POSTS_ACTOR.timeoutSecs, memoryMbytes: POSTS_ACTOR.memoryMbytes } }]);
    expect(m.rows("tl_reads")).toEqual([expect.objectContaining({
      person_id: "p1", client_id: "c1", job_id: "j1", status: "running",
      runs: [expect.objectContaining({ run_id: "run-1", actor: POSTS_ACTOR.name }), expect.objectContaining({ run_id: "profile-1", actor: PROFILE_ACTOR.name })],
    })]);
  });

  it("looks again while the run is under way, without moving on", async () => {
    const m = setup();
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [], looks: 2 }]);
    const { fetchImage } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(outcomes.map((o) => o.status)).toEqual(["queued", "queued", "queued", "queued", "done"]);
    // start, two looks still running, the look that moves on to the images, done
    expect(outcomes.map((o) => o.resetAttempts ?? false)).toEqual([true, false, false, true, false]);
    for (const o of outcomes.slice(0, 4)) expect(o).toMatchObject({ deferred: true, available_at: expect.any(String) });
    for (const o of outcomes) expect((o.payload as Record<string, unknown>).person_id).toBe("p1");
    expect(outcomes.some((o) => (o.status as string) === "waiting")).toBe(false);
  });

  it("takes a run still going after an hour as failed and starts it again", async () => {
    const m = setup();
    const { client: apify, started } = fakeApify([{ status: "SUCCEEDED", items: [], looks: 1000 }, { status: "SUCCEEDED", items: [] }]);
    const { fetchImage } = images();
    const first = await runTlRead(m.db, job(), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
    const late = new Date(NOW.getTime() + (GIVE_UP_MINUTES + 1) * 60_000);
    const out = await runTlRead(m.db, job(first.payload as Record<string, unknown>), { now: () => late, apify: () => apify, fetchImage, storage: m.db.storage });
    expect(out).toMatchObject({ status: "queued", deferred: true, resetAttempts: true, payload: { person_id: "p1", state: { run_id: "run-2", tries: 1 } } });
    expect(started).toHaveLength(2);
    const posts = (m.rows("tl_reads")[0].runs as Array<{ actor: string; status: string }>).filter((r) => r.actor === POSTS_ACTOR.name);
    expect(posts.map((r) => r.status)).toEqual(["TIMED-OUT", "RUNNING"]);
  });
});

describe("runTlRead: a read that succeeds", () => {
  const LICDN = (n: number, ext = "jpg") => `https://media.licdn.com/dms/image/${n}.${ext}`;

  it("stores the posts, copies only LinkedIn-hosted images to the sources, queues tl_learn and leaves the person reading", async () => {
    const m = setup({ files: [`${FOLDER}/old.jpg`, "c1/people/p1/kept.png"] });
    const { client: apify } = fakeApify([{
      status: "SUCCEEDED", usd: 0.18, items: [
        item("7001", "2026-11-20T10:00:00.000Z", img(LICDN(1), "https://evil.example.com/a.jpg")),
        item("7002", "2026-11-10T10:00:00.000Z", { ...img(LICDN(2, "png")), document: { title: "Deck" } }),
        item("7003", "2026-11-01T10:00:00.000Z"),
        item("7004", "2026-10-01T10:00:00.000Z", { postVideo: { url: LICDN(9) } }),
        item("7005", "2026-09-01T10:00:00.000Z", img("http://media.licdn.com/insecure.jpg", "https://licdn.com.evil.io/x.jpg")),
        repost("7006", "2026-11-25T10:00:00.000Z"),
      ],
    }]);
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(outcomes.map((o) => o.status)).toEqual(["queued", "queued", "done"]);
    const end = at(2).toISOString();

    expect(m.rows("tl_person_posts").map((p) => p.key).sort()).toEqual(["7001", "7002", "7003", "7004", "7005"]);
    expect(m.rows("tl_person_posts").find((p) => p.key === "7001")).toMatchObject({
      person_id: "p1", client_id: "c1", published_at: "2026-11-20T10:00:00.000Z", text: "Post 7001", format: "image", reactions: 10, comments: 2, reposts: 1,
    });
    expect(fetched).toEqual([LICDN(1), LICDN(2, "png")]);
    // The post images are kept in the person's sources folder for later learning, replacing the last read's (8 Dec 2026).
    expect(m.files(BUCKET)).toEqual(["c1/people/p1/kept.png", "c1/people/p1/sources/1.jpg", "c1/people/p1/sources/2.png"]);

    const learn = m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn");
    expect(learn).toEqual([expect.objectContaining({ client_id: "c1", status: "queued", payload: { person_id: "p1", requested_by: "u1", requested_by_staff: true, images_found: 2 } })]);
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "reading", headline: "Founder at Acme", last_read_at: end, last_good_read_at: end });
    expect(m.rows("tl_reads")).toEqual([expect.objectContaining({ job_id: "j1", status: "done", usd: 0.18, finished_at: end, reason: null })]);
    expect(outcomes.at(-1)).toMatchObject({ result: { posts: 5, images: 2, learn_queued: true, usd: 0.18 }, payload: { person_id: "p1", state: null } });
  });

  // Owner, 3 Dec 2026: the person's picture is their real profile photo. LinkedIn's photo address expires, so the
  // read keeps a copy where the screens show images from.
  it("keeps the person's LinkedIn profile photo, and leaves the one they have when the read finds none", async () => {
    const photo = "https://media.licdn.com/dms/image/v2/abc/profile-displayphoto-shrink_800_800/0/1?e=1&t=x";
    const m = setup();
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", { author: { ...author, avatar: { url: photo, width: 800, height: 800 } } })] }]);
    const { fetchImage, fetched } = images();
    await drive(m.db, apify, fetchImage, m.db.storage);
    expect(fetched).toContain(photo);
    expect(m.files("generated-media")).toEqual(["c1/people/p1/photo.jpg"]);
    expect(m.rows("tl_people")[0]).toMatchObject({ photo_path: "c1/people/p1/photo.jpg" });

    const again = setup({ person: { photo_path: "c1/people/p1/photo.png" } });
    const { client: none } = fakeApify([{ status: "SUCCEEDED", items: [item("7002", "2026-11-21T10:00:00.000Z")] }]);
    await drive(again.db, none, images().fetchImage, again.db.storage);
    expect(again.rows("tl_people")[0]).toMatchObject({ photo_path: "c1/people/p1/photo.png" });
  });

  // 3 Dec 2026: the posts reader gave Jonathan Wolf's posts with no avatar, so his picture stayed "JW". The profile
  // reader gives the photo, the About text and the current title; the photo is kept, the rest fill what is empty.
  it("takes the photo and About from the profile when the posts carry no avatar", async () => {
    const photo = "https://media.licdn.com/dms/image/v2/xyz/profile-displayphoto-shrink_800_800/0/2?e=1&t=y";
    const m = setup({ person: { about: null, role: null } });
    const profile = {
      status: "SUCCEEDED", usd: 0.004,
      items: [{ publicIdentifier: "jane-doe", headline: "Founder and CEO of Acme", about: "I build homes people can afford.", photo, currentPosition: [{ companyName: "Acme" }], experience: [{ position: "Founder and CEO", companyName: "Acme" }] }],
    };
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }], profile);
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(fetched).toContain(photo);
    expect(m.rows("tl_people")[0]).toMatchObject({ photo_path: "c1/people/p1/photo.jpg", about: "I build homes people can afford.", role: "Founder and CEO" });
    expect(m.rows("tl_reads")[0]).toMatchObject({ status: "done", runs: [expect.objectContaining({ actor: POSTS_ACTOR.name }), expect.objectContaining({ actor: PROFILE_ACTOR.name, status: "SUCCEEDED", usd: 0.004 })] });
    expect(outcomes.at(-1)).toMatchObject({ status: "done" });
  });

  it("keeps About and a title the team wrote, and finishes the read when the profile run is refused or fails", async () => {
    const photo = "https://media.licdn.com/dms/image/v2/xyz/profile-displayphoto-shrink_800_800/0/2?e=1&t=y";
    const kept = setup({ person: { about: "Written by the team.", role: "President" } });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }], {
      status: "SUCCEEDED", items: [{ publicIdentifier: "jane-doe", about: "From LinkedIn.", photo, currentPosition: [{ companyName: "Acme" }], experience: [{ position: "Founder and CEO" }] }],
    });
    await drive(kept.db, apify, images().fetchImage, kept.db.storage);
    expect(kept.rows("tl_people")[0]).toMatchObject({ about: "Written by the team.", role: "President", photo_path: "c1/people/p1/photo.jpg" });

    for (const profile of ["refused", { status: "FAILED", items: [] }] as const) {
      const m = setup();
      const { client } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }], profile);
      const outcomes = await drive(m.db, client, images().fetchImage, m.db.storage);
      expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 1 } });
      expect(m.rows("tl_reads")[0]).toMatchObject({ status: "done" });
    }
  });

  // 3 Dec 2026: a photo the team set with Change photo (the person's LinkedIn photo is for members only) stays.
  it("never replaces a photo the team uploaded", async () => {
    const photo = "https://media.licdn.com/dms/image/v2/xyz/profile-displayphoto-shrink_800_800/0/2?e=1&t=y";
    const m = setup({ person: { photo_path: "c1/people/p1/photo-uploaded-1.png" } });
    const { client } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }], { status: "SUCCEEDED", items: [{ publicIdentifier: "jane-doe", photo }] });
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, client, fetchImage, m.db.storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done" });
    expect(fetched).not.toContain(photo);
    expect(m.rows("tl_people")[0]).toMatchObject({ photo_path: "c1/people/p1/photo-uploaded-1.png" });
  });

  it("never takes a photo from another person's profile or off LinkedIn's media host", async () => {
    for (const p of [{ publicIdentifier: "someone-else", photo: "https://media.licdn.com/a.jpg" }, { publicIdentifier: "jane-doe", photo: "https://evil.example/a.jpg" }]) {
      const m = setup();
      const { client } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }], { status: "SUCCEEDED", items: [p] });
      const { fetchImage, fetched } = images();
      await drive(m.db, client, fetchImage, m.db.storage);
      expect(fetched).not.toContain(p.photo);
      expect(m.rows("tl_people")[0].photo_path ?? null).toBeNull();
    }
  });

  it("copies at most 8 images, newest posts first, and skips one that cannot be fetched", async () => {
    const m = setup();
    const posts = Array.from({ length: 12 }, (_, i) => item(`80${String(i).padStart(2, "0")}`, new Date(Date.parse("2026-11-20T10:00:00.000Z") - i * 86_400_000).toISOString(), img(LICDN(i))));
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: posts }]);
    const { fetchImage, fetched } = images([LICDN(1)]);
    await drive(m.db, apify, fetchImage, m.db.storage);
    expect(MAX_LOOK_IMAGES).toBe(8);
    expect(fetched).toEqual(Array.from({ length: 8 }, (_, i) => LICDN(i)));
    // named by the candidate's place, so the one that failed leaves its number unused
    expect(m.files(BUCKET)).toEqual([1, 3, 4, 5, 6, 7, 8].map((n) => `${FOLDER}/${n}.jpg`));
    expect(m.rows("tl_reads")[0]).toMatchObject({ status: "done" });
  });

  it("skips an image whose upload fails, and still finishes the read", async () => {
    const m = setup();
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", img(LICDN(1), LICDN(2)))] }]);
    const { fetchImage } = images();
    const real = m.db.storage.from(BUCKET);
    const storage = {
      from: () => ({
        list: real.list, remove: real.remove,
        upload: async (path: string, body: unknown, o: Record<string, unknown>) => (path.endsWith("1.jpg") ? { data: null, error: { message: "boom" } } : real.upload(path, body, o)),
      }),
    };
    const outcomes = await drive(m.db, apify, fetchImage, storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { images: 1 } });
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn")).toHaveLength(1);
  });

  it("keeps a headline already set, and updates a post read before on (person_id, key)", async () => {
    const m = setup({
      person: { headline: "CEO", last_good_read_at: "2026-01-01T00:00:00.000Z" },
      extra: { tl_person_posts: [{ id: "old", person_id: "p1", client_id: "c1", key: "7001", reactions: 3, angle: "story", topic: "hiring" }] },
    });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage);
    expect(m.rows("tl_person_posts")).toEqual([expect.objectContaining({ id: "old", key: "7001", reactions: 10, angle: "story", topic: "hiring" })]);
    expect(m.rows("tl_people")[0]).toMatchObject({ headline: "CEO", last_good_read_at: at(2).toISOString() });
  });

  it("with only reposts stores no posts and still queues tl_learn", async () => {
    const m = setup();
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [repost("1", "2026-11-20T10:00:00.000Z"), repost("2", "2026-11-19T10:00:00.000Z")] }]);
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 0, images: 0, learn_queued: true } });
    expect(m.rows("tl_person_posts")).toHaveLength(0);
    expect(fetched).toHaveLength(0);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn")).toHaveLength(1);
    expect(m.rows("tl_reads")[0]).toMatchObject({ status: "done" });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "reading", last_good_read_at: at(2).toISOString() });
  });

  it("a look-only read passes only and upgrade to the learning it queues", async () => {
    const m = setup({ person: { status: "ready" } });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage, { person_id: "p1", only: "look", upgrade: true, scheduled: true });
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")!.payload).toEqual({ person_id: "p1", scheduled: true, only: "look", upgrade: true, images_found: 0 });
  });

  // Review 8 Dec 2026: a failed copy must not destroy the images the last read kept.
  it("keeps the last read's images when none of this read's could be copied, and tells the learning how many it found", async () => {
    const m = setup({ files: [`${FOLDER}/1.jpg`] });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", img(LICDN(1), LICDN(2)))] }]);
    const { fetchImage } = images([LICDN(1), LICDN(2)]);
    await drive(m.db, apify, fetchImage, m.db.storage);
    expect(m.files(BUCKET)).toEqual([`${FOLDER}/1.jpg`]);
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")!.payload).toMatchObject({ images_found: 2 });
  });

  it("drops a last read's image this read did not replace", async () => {
    const m = setup({ files: [`${FOLDER}/1.jpg`, `${FOLDER}/2.jpg`, `${FOLDER}/3.png`] });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", img(LICDN(1, "png")))] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage);
    expect(m.files(BUCKET)).toEqual([`${FOLDER}/1.png`]);
  });

  // Review 8 Dec 2026: the upgrade's read is the system's, so it leaves the person's dates and details as they were.
  it("a look-only read leaves the person's read dates, headline and photo as they were", async () => {
    const m = setup({ person: { status: "ready", last_good_read_at: "2026-11-01T00:00:00.000Z", last_read_at: "2026-11-01T00:00:00.000Z", headline: null } });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage, { person_id: "p1", only: "look", upgrade: true, scheduled: true });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "ready", last_good_read_at: "2026-11-01T00:00:00.000Z", last_read_at: "2026-11-01T00:00:00.000Z", headline: null });
  });

  it("a look-only read the team asked for meanwhile (person reading) becomes a full read and learning", async () => {
    const m = setup({ person: { status: "reading", headline: null } });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage, { person_id: "p1", only: "look", upgrade: true, scheduled: true });
    expect(m.rows("tl_people")[0].last_good_read_at).not.toBeNull();
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")!.payload).not.toHaveProperty("only");
  });

  it("copies the scheduled flag to tl_learn", async () => {
    const m = setup();
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage, { person_id: "p1", scheduled: true });
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")).toMatchObject({ payload: { person_id: "p1", scheduled: true } });
  });
});

describe("runTlRead: a read that fails", () => {
  it("starts a failed run again, then records the read as failed, never as no posts", async () => {
    const m = setup();
    const { client: apify, started } = fakeApify(Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "FAILED", items: [] })));
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(started).toHaveLength(RUN_RETRIES + 1);
    // every retry moves on to a new run
    expect(outcomes.slice(0, -1).every((o) => o.status === "queued" && o.resetAttempts === true && o.deferred === true)).toBe(true);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_failed" }, payload: { person_id: "p1", state: null } });
    expect(m.rows("tl_reads")).toEqual([expect.objectContaining({ status: "failed", reason: "posts_run_failed", job_id: "j1" })]);
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "read_failed", last_read_at: at(outcomes.length - 1).toISOString(), last_good_read_at: null });
    expect(m.rows("tl_person_posts")).toHaveLength(0);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn")).toHaveLength(0);
    expect(fetched).toHaveLength(0);
    expect(m.files(BUCKET)).toEqual([]);
  });

  it("marks a retry after a failed learning read_failed when its posts run fails, never ready", async () => {
    const m = setup({ person: { last_good_read_at: "2026-11-30T08:00:00.000Z", voice: null, topics: [] } });
    const { client: apify } = fakeApify(Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "FAILED", items: [] })));
    const { fetchImage } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_failed" } });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "read_failed", last_good_read_at: "2026-11-30T08:00:00.000Z" });
  });

  it("keeps a person with a good read and a learning before working: back to ready, the failure recorded, last_good_read_at unchanged", async () => {
    const good = "2026-06-01T00:00:00.000Z";
    const m = setup({ person: { last_good_read_at: good, headline: "CEO", ...LEARNED } });
    const { client: apify } = fakeApify(Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "FAILED", items: [] })));
    const { fetchImage } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_failed" } });
    expect(m.rows("tl_reads")[0]).toMatchObject({ status: "failed", reason: "posts_run_failed" });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "ready", last_read_at: at(outcomes.length - 1).toISOString(), last_good_read_at: good, headline: "CEO" });
    expect(m.rows("tl_person_posts")).toHaveLength(0);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn")).toHaveLength(0);
  });

  it("records a read that found only someone else's posts as failed, with its reason, never as a good read with no posts", async () => {
    const m = setup();
    const other = { ...author, publicIdentifier: "someone-else", linkedinUrl: "https://www.linkedin.com/in/someone-else" };
    const { client: apify, started } = fakeApify([{ status: "SUCCEEDED", items: [item("1", "2026-11-20T10:00:00.000Z", { author: other }), item("2", "2026-11-19T10:00:00.000Z", { author: other })] }]);
    const { fetchImage } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(started).toHaveLength(1);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_by_someone_else" }, payload: { state: null } });
    expect(m.rows("tl_reads")[0]).toMatchObject({ status: "failed", reason: "posts_by_someone_else" });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "read_failed", last_good_read_at: null });
    expect(m.rows("tl_person_posts")).toHaveLength(0);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn")).toHaveLength(0);
  });

  it("takes a run that answered only with errors as failed", async () => {
    const m = setup();
    const { client: apify, started } = fakeApify(Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "SUCCEEDED", items: [{ error: "Profile not available" }] })));
    const { fetchImage } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(started).toHaveLength(RUN_RETRIES + 1);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_error" } });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "read_failed" });
  });

  it("stops a read whose spend was turned off mid-way, without starting another run", async () => {
    const m = setup();
    const { client: apify, started } = fakeApify([{ status: "FAILED", items: [] }]);
    const { fetchImage } = images();
    const first = await runTlRead(m.db, job(), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
    m.rows("app_settings")[0].value = "false";
    const out = await runTlRead(m.db, job(first.payload as Record<string, unknown>), { now: () => at(1), apify: () => apify, fetchImage, storage: m.db.storage });
    expect(out).toMatchObject({ status: "skipped", reason: "spend_off", payload: { person_id: "p1", state: null } });
    expect(started).toHaveLength(1);
    expect(m.rows("tl_reads")[0]).toMatchObject({ status: "skipped", reason: "spend_off" });
  });
});

describe("runTlRead: a company page", () => {
  const PAGE = { kind: "page", linkedin_slug: "acme-housing", linkedin_url: "https://www.linkedin.com/company/acme-housing", full_name: null };
  const logo = "https://media.licdn.com/dms/image/v2/logo/company-logo_200_200/0/1?e=1&t=x";
  const pageAuthor = { type: "company", name: "Acme Housing", linkedinUrl: "https://www.linkedin.com/company/acme-housing/posts", avatar: { url: logo } };
  const pagePost = (id: string, date: string, over: Record<string, unknown> = {}) =>
    item(id, date, { linkedinUrl: `https://www.linkedin.com/posts/acme-housing_${id}`, author: pageAuthor, ...over });

  it("reads the page with the company posts reader and starts no profile run", async () => {
    const m = setup({ person: PAGE });
    const { client: apify, started, profileStarted } = fakeApify([{ status: "SUCCEEDED", items: [] }]);
    await runTlRead(m.db, job(), { now: () => NOW, apify: () => apify, fetchImage: images().fetchImage, storage: m.db.storage });
    const since = new Date(NOW.getTime() - FIRST_READ_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(started).toEqual([{ actor: PAGE_POSTS_ACTOR.id, input: pagePostsInput("acme-housing", since, READ_MAX_POSTS), opts: { timeoutSecs: PAGE_POSTS_ACTOR.timeoutSecs, memoryMbytes: PAGE_POSTS_ACTOR.memoryMbytes } }]);
    expect(profileStarted).toHaveLength(0);
    expect(m.rows("tl_reads")[0].runs).toEqual([expect.objectContaining({ run_id: "run-1", actor: PAGE_POSTS_ACTOR.name })]);
  });

  it("keeps the page's own posts, and takes its name and logo when it has none", async () => {
    const m = setup({ person: PAGE });
    const { client: apify, profileStarted } = fakeApify([{
      status: "SUCCEEDED", items: [
        pagePost("9001", "2026-11-20T10:00:00.000Z"),
        pagePost("9002", "2026-11-10T10:00:00.000Z", { author: { ...pageAuthor, linkedinUrl: "https://www.linkedin.com/company/other-co" } }),
      ],
    }]);
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 1 } });
    expect(profileStarted).toHaveLength(0);
    expect(m.rows("tl_person_posts").map((p) => p.key)).toEqual(["9001"]);
    expect(fetched).toContain(logo);
    expect(m.rows("tl_people")[0]).toMatchObject({ full_name: "Acme Housing", photo_path: "c1/people/p1/photo.jpg", headline: null });
  });

  it("keeps a name the team wrote", async () => {
    const m = setup({ person: { ...PAGE, full_name: "Acme" } });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [pagePost("9001", "2026-11-20T10:00:00.000Z")] }]);
    await drive(m.db, apify, images().fetchImage, m.db.storage);
    expect(m.rows("tl_people")[0]).toMatchObject({ full_name: "Acme" });
  });

  it("records a page read that found only other pages' posts as failed", async () => {
    const m = setup({ person: PAGE });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [pagePost("9002", "2026-11-10T10:00:00.000Z", { author: { ...pageAuthor, linkedinUrl: "https://www.linkedin.com/company/other-co" } })] }]);
    const outcomes = await drive(m.db, apify, images().fetchImage, m.db.storage);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_by_someone_else" } });
  });
});

describe("wiring", () => {
  it("is the tl_read handler, its Apify calls costed to the job's client as tl.read", () => {
    const index = readFileSync(join(functionsDir, "thought-leadership-jobs", "index.ts"), "utf8");
    expect(index).toMatch(/tl_read: \(db, job, now\) =>\s*runTlRead\(/);
    expect(index).toContain('costCtx({ clientId: j.client_id, feature: TL_READ_FEATURE, actor: "schedule", executionId: j.id })');
    const readJob = readFileSync(join(functionsDir, "thought-leadership-jobs", "readJob.ts"), "utf8");
    expect(readJob).toContain('export const TL_READ_FEATURE = "tl.read";');
    expect(readJob).not.toMatch(/sweepStuck/);
  });
});

// 23 Dec 2026: every week the person's results are read again, and nothing else about them is touched.
describe("runTlRead: the weekly results read", () => {
  const LICDN = (n: number) => `https://media.licdn.com/dms/image/${n}.jpg`;
  const WEEKLY = { person_id: "p1", only: "results", scheduled: true };
  const before = { status: "ready", last_good_read_at: "2026-11-01T00:00:00.000Z", last_read_at: "2026-11-01T00:00:00.000Z", headline: null };

  it("reads the last 180 days with no profile run and no images, and leaves the person and the kept images as they were", async () => {
    const m = setup({ person: before, files: [`${FOLDER}/1.jpg`] });
    const { client: apify, started, profileStarted } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", img(LICDN(1)))] }]);
    const { fetchImage, fetched } = images();
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage, WEEKLY);
    const since = new Date(NOW.getTime() - RESULTS_READ_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(started.map((s) => s.input)).toEqual([postsInput("jane-doe", since, READ_MAX_POSTS)]);
    expect(profileStarted).toEqual([]);
    expect(fetched).toEqual([]);
    expect(m.files(BUCKET)).toEqual([`${FOLDER}/1.jpg`]);
    expect(m.rows("tl_people")[0]).toMatchObject(before);
    expect(m.rows("tl_person_posts")).toHaveLength(1);
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")!.payload).toEqual(WEEKLY);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 1, images: 0 } });
  });

  it("becomes the full read when the team asked for one meanwhile", async () => {
    const m = setup({ person: { ...before, status: "reading" } });
    const { client: apify, started, profileStarted } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", img(LICDN(1)))] }]);
    const { fetchImage } = images();
    await drive(m.db, apify, fetchImage, m.db.storage, WEEKLY);
    const since = new Date(NOW.getTime() - FIRST_READ_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(started.map((s) => s.input)).toEqual([postsInput("jane-doe", since, READ_MAX_POSTS)]);
    expect(profileStarted).toHaveLength(1);
    expect(m.files(BUCKET)).toEqual([`${FOLDER}/1.jpg`]);
    expect(m.rows("tl_people")[0].last_good_read_at).not.toBe(before.last_good_read_at);
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")!.payload).not.toHaveProperty("only");
  });

  // Review, 23 Dec 2026: the short read used to stand in for the full one, with no profile and only recent images.
  it("reads in full after the weekly run when the team asks while it is under way", async () => {
    const m = setup({ person: before, files: [`${FOLDER}/1.jpg`, `${FOLDER}/2.jpg`] });
    const { client: apify, started, profileStarted } = fakeApify([
      { status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z")] },
      { status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z"), item("6001", "2025-02-01T10:00:00.000Z", img(LICDN(1), LICDN(2)))] },
    ]);
    const { fetchImage } = images();
    const first = await runTlRead(m.db, job(WEEKLY), { now: () => NOW, apify: () => apify, fetchImage, storage: m.db.storage });
    m.rows("tl_people")[0].status = "reading";
    const outcomes = await drive(m.db, apify, fetchImage, m.db.storage, first.payload as Record<string, unknown>);
    expect(started).toHaveLength(2);
    expect(profileStarted).toHaveLength(1);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 2, images: 2 } });
    expect(m.rows("tl_reads").map((r) => r.status)).toEqual(["done", "done"]);
    expect(m.rows("scheduled_jobs").find((j) => j.kind === "tl_learn")!.payload).not.toHaveProperty("only");
  });

  it("a failed weekly read leaves the person ready, with their dates", async () => {
    const m = setup({ person: before });
    const { client: apify } = fakeApify(Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "FAILED", items: [] })));
    await drive(m.db, apify, images().fetchImage, m.db.storage, WEEKLY);
    expect(m.rows("tl_people")[0]).toMatchObject(before);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_learn")).toEqual([]);
  });

  it("marks a piece it finds on LinkedIn as posted", async () => {
    const words = "We stopped testing our onboarding every week and started calling ten new customers instead of guessing.";
    const m = setup({ person: before, extra: { tl_pieces: [{ id: "d1", person_id: "p1", client_id: "c1", kind: "post", status: "approved", hook: null, body: words, published_url: null, current_version_id: "v1", approved_version_id: "v1", created_at: "2026-11-10T00:00:00.000Z" }] } });
    const { client: apify } = fakeApify([{ status: "SUCCEEDED", items: [item("7001", "2026-11-20T10:00:00.000Z", { content: words })] }]);
    await drive(m.db, apify, images().fetchImage, m.db.storage, WEEKLY);
    expect(m.rows("tl_pieces")[0]).toMatchObject({ status: "published", published_url: "https://www.linkedin.com/posts/jane-doe_7001" });
    expect(m.rows("tl_person_posts")[0].piece_id).toBe("d1");
  });
});
