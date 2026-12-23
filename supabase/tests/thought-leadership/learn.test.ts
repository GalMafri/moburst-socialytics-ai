// @vitest-environment node
// What a person's posts teach (thought-leadership/learn): what performs (no
// model call), then the tl_learn job's stages, one model call per run at
// most (voice, angles in batches of 25, topics, graphic style, finish), and
// the tl_pref job that merges signals into the person's preferences.
// Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.3 and 8.8.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import type { PersonPost } from "../../functions/thought-leadership/reader.ts";
import { changeSince, engagement, lengthBandOf, performanceBest, performanceOf, performanceStatements, readStatement } from "../../functions/thought-leadership-jobs/learn/performance.ts";
import { ANGLE_BATCH, runTlLearn, runTlPref } from "../../functions/thought-leadership-jobs/learn/learnJob.ts";
import { DECIDE, decideAt, lookPrompt, topicsPrompt } from "../../functions/thought-leadership-jobs/learn/prompts.ts";
import { LOOK_VERSION, lookVersion } from "../../functions/_shared/design-prompts/personLook.ts";
import { mergePrompt } from "../../functions/_shared/voice/voice.ts";

const NOW = new Date("2026-11-30T09:00:00.000Z");
const DAY = 86_400_000;
const BUCKET = "design-references";
/** The first bytes of a PNG of this size: enough for imageSize (logoPick.ts) to read. */
function pngOf(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
}
const SOURCES_DIR = "c1/people/p1/sources";

// ── Performance ─────────────────────────────────────────────────────────────

function post(i: number, daysAgo: number, eng: number, format: PersonPost["format"] = "text", topic?: string): PersonPost & { topic?: string } {
  return {
    key: `k${i}`, publishedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString(), url: null, text: "A post about the work we do every day.".padEnd(150, "."),
    format, imageUrls: [], reactions: eng, comments: 0, reposts: 0, ...(topic ? { topic } : {}),
  };
}

describe("engagement", () => {
  it("is reactions + 2 x comments + 3 x reposts, and null with no counts at all", () => {
    expect(engagement({ ...post(1, 10, 10), comments: 2, reposts: 1 })).toBe(17);
    expect(engagement({ ...post(1, 10, 0), reactions: null, comments: 4, reposts: null })).toBe(8);
    expect(engagement({ ...post(1, 10, 0), reactions: null, comments: null, reposts: null })).toBeNull();
  });
});

describe("performanceOf", () => {
  it("states nothing under 15 posts (14 is not enough)", () => {
    const posts = Array.from({ length: 14 }, (_, i) => post(i, 10 + i * 5, i % 2 ? 300 : 100, i % 2 ? "carousel" : "text"));
    expect(performanceOf(posts, NOW)).toEqual({ statements: [], enough: false });
  });

  it("leaves out posts under 7 days old", () => {
    const old = Array.from({ length: 14 }, (_, i) => post(i, 10 + i * 5, 100));
    const recent = Array.from({ length: 5 }, (_, i) => post(100 + i, 1 + i, 1000, "carousel"));
    // 19 posts, but only 14 are a week old or more.
    expect(performanceOf([...old, ...recent], NOW).enough).toBe(false);
    const more = [...old, post(50, 90, 100), ...recent];
    const out = performanceOf(more, NOW);
    expect(out.enough).toBe(true);
    expect(out.statements.some((s) => /carousel/i.test(s.text))).toBe(false);
  });

  it("states a band of 5 posts and never a band of 4", () => {
    const text = Array.from({ length: 20 }, (_, i) => post(i, 10 + i * 6, 100));
    const four = Array.from({ length: 4 }, (_, i) => post(100 + i, 13 + i * 30, 300, "carousel"));
    expect(performanceOf([...text, ...four], NOW).statements.some((s) => /carousel/i.test(s.text))).toBe(false);
    const five = Array.from({ length: 5 }, (_, i) => post(100 + i, 13 + i * 24, 300, "carousel"));
    const out = performanceOf([...text, ...five], NOW);
    const s = out.statements.find((x) => /carousel/i.test(x.text));
    expect(s).toBeDefined();
    expect(s!.posts).toBe(5);
    expect(s!.text).toMatch(/3 times|three times/i);
  });

  it("does not let one viral post set the pattern", () => {
    const posts = Array.from({ length: 24 }, (_, i) => post(i, 10 + i * 5, 100 + (i % 3), i % 2 ? "image" : "text"));
    posts[6] = { ...posts[6], reactions: 100_000 };
    const out = performanceOf(posts, NOW);
    expect(out.enough).toBe(true);
    expect(out.statements).toEqual([]);
  });

  it("compares each post with the median of the posts around it in time, so follower growth is not a pattern", () => {
    // Engagement grows threefold over the year; the newest 6 posts are carousels at their time's usual level.
    const posts = Array.from({ length: 30 }, (_, i) => post(i, 10 + (29 - i) * 11, Math.round(100 * 3 ** (i / 29)), i >= 24 ? "carousel" : "text"));
    const out = performanceOf(posts, NOW);
    expect(out.enough).toBe(true);
    expect(out.statements.some((s) => /carousel/i.test(s.text))).toBe(false);
  });

  // QA 2 Dec 2026, T2-02: an article or video share's length is not the person's writing, and a post with no words has none.
  it("puts only posts with words of their own in a length band, so article shares are not stated again as short posts", () => {
    const words = "I learned this the hard way while building our security team. ".repeat(8); // about 500 characters
    const posts = [
      ...Array.from({ length: 20 }, (_, i) => ({ ...post(i, 10 + i * 9, 100), text: words })),
      ...[0, 1, 2, 3, 4, 5].map((n) => ({ ...post(100 + n, 14 + n * 27, 10, "article"), text: "" })),
    ];
    const out = performanceOf(posts, NOW);
    expect(out.statements.some((s) => /^Articles/.test(s.text))).toBe(true);
    expect(out.statements.filter((s) => /Short posts/.test(s.text))).toEqual([]);
  });

  it("states a topic band from the posts' topics", () => {
    const posts = Array.from({ length: 20 }, (_, i) => post(i, 10 + i * 6, 100, "text", "Hiring"));
    for (const i of [1, 5, 9, 13, 17]) posts[i] = post(i, 10 + i * 6, 250, "text", "Security");
    const s = performanceOf(posts, NOW).statements.find((x) => /Security/.test(x.text));
    expect(s?.posts).toBe(5);
  });

  // Lital, 23 Dec 2026: "Works best" said "Articles do worst". Nearly every post of theirs was an image, so images were
  // the usual and could never beat it, and nothing said that images do best.
  it("names the format that does best even when it is what the person usually posts", () => {
    const posts = Array.from({ length: 30 }, (_, i) => post(i, 10 + i * 3, 150, "image"));
    for (const i of [2, 8, 14, 20, 26]) posts[i] = post(i, 10 + i * 3, 16, "article");
    const out = performanceOf(posts, NOW);
    expect(out.statements.map((s) => s.text)).toEqual([expect.stringMatching(/^Articles get about .* less engagement than usual\.$/)]);
    expect(performanceBest(out)).toEqual([{ text: "Image posts do best of all their formats.", posts: 25, read: { dimension: "format", subject: "image", better: true } }]);
  });

  it("names no best format when two do about as well, when only one has 5 posts, or when a finding says it already", () => {
    const even = Array.from({ length: 20 }, (_, i) => post(i, 10 + i * 3, i % 2 ? 110 : 100, i % 2 ? "image" : "video"));
    expect(performanceBest(performanceOf(even, NOW))).toEqual([]);
    const four = Array.from({ length: 20 }, (_, i) => post(i, 10 + i * 3, i % 5 === 2 ? 10 : 100, i % 5 === 2 ? "article" : "image"));
    expect(performanceBest(performanceOf(four, NOW))).toEqual([]);
    const stated = Array.from({ length: 25 }, (_, i) => post(i, 10 + i * 3, i % 5 === 2 ? 300 : 100, i % 5 === 2 ? "carousel" : "image"));
    expect(performanceOf(stated, NOW).statements.some((s) => /^Carousels get about 3 times/.test(s.text))).toBe(true);
    expect(performanceBest(performanceOf(stated, NOW))).toEqual([]);
  });

  it("reads no best from a performance stored before it was worked out, or from too few posts", () => {
    expect(performanceBest({ enough: true, statements: [] })).toEqual([]);
    expect(performanceBest({ enough: false, best: [{ label: "Image posts", posts: 9 }] })).toEqual([]);
    expect(performanceBest(null)).toEqual([]);
  });
});

// What the plan and the draft read from a stored performance: nothing unless it is enough, and each statement's
// dimension (format, length or topic), subject and direction, read from its words (rows stored before this change
// hold only the words).
describe("performanceStatements and readStatement", () => {
  it("gives the statements only when the performance is enough", () => {
    const statements = [{ text: "Carousels get about twice the usual engagement.", posts: 6 }];
    expect(performanceStatements({ enough: true, statements })).toEqual(statements);
    expect(performanceStatements({ enough: false, statements })).toEqual([]);
    expect(performanceStatements({ statements })).toEqual([]);
    expect(performanceStatements(null)).toEqual([]);
    expect(performanceStatements({ enough: true, statements: [{ text: " " }, { posts: 3 }] })).toEqual([]);
  });

  it("reads format, length and topic statements, better or worse", () => {
    expect(readStatement("Articles get about 87% less engagement than usual.")).toEqual({ dimension: "format", subject: "article", better: false });
    expect(readStatement("Carousels get about twice the usual engagement.")).toEqual({ dimension: "format", subject: "carousel", better: true });
    expect(readStatement("Image posts get about 2.5 times the usual engagement.")).toEqual({ dimension: "format", subject: "image", better: true });
    expect(readStatement("Short posts (under 300 characters) get about 80% less engagement than usual.")).toEqual({ dimension: "length", subject: "short", better: false });
    expect(readStatement("Medium-length posts (300 to 1,200 characters) get about 45% more engagement than usual.")).toEqual({ dimension: "length", subject: "medium", better: true });
    expect(readStatement("Long posts (over 1,200 characters) get about half the usual engagement.")).toEqual({ dimension: "length", subject: "long", better: false });
    expect(readStatement("Posts about Mobile growth get about 60% more engagement than usual.")).toEqual({ dimension: "topic", subject: "Mobile growth", better: true });
    expect(readStatement("Something else entirely.")).toBeNull();
  });

  it("reads every statement performanceOf writes", () => {
    const posts = Array.from({ length: 20 }, (_, i) => post(i, 10 + i * 6, 100, "text", "Hiring"));
    for (const i of [1, 5, 9, 13, 17]) posts[i] = post(i, 10 + i * 6, 250, "carousel", "Security");
    for (const s of performanceOf(posts, NOW).statements) expect(readStatement(s.text), s.text).not.toBeNull();
  });

  it("puts a post's length in the band performanceOf states it in", () => {
    expect(lengthBandOf("x".repeat(299))).toBe("short");
    expect(lengthBandOf("x".repeat(300))).toBe("medium");
    expect(lengthBandOf("x".repeat(1200))).toBe("medium");
    expect(lengthBandOf("x".repeat(1201))).toBe("long");
  });
});

// ── The learning job ────────────────────────────────────────────────────────

type Call = { feature: string; clientId: string | null; executionId: string | null | undefined; body: Record<string, unknown> };

const VOICE = {
  summary: "Plain and direct, first person.", opening: "A question", length: "3 short paragraphs", structure: "Line breaks", emoji: "None",
  hashtags: "Two at the end", cta: "Asks for views", person: "I", formality: "Casual", phrases: ["Here is what I learned"],
};

function promptOf(body: Record<string, unknown>): string {
  const content = (body.messages as Array<{ content: unknown }>)[0].content;
  if (typeof content === "string") return content;
  return (content as Array<{ type: string; text?: string }>).filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

function fakeAsk(replies: Partial<Record<string, string | ((body: Record<string, unknown>) => string)>> = {}) {
  const calls: Call[] = [];
  const ask = async (cost: { feature: string; clientId: string | null; executionId?: string | null }, body: Record<string, unknown>) => {
    calls.push({ feature: cost.feature, clientId: cost.clientId, executionId: cost.executionId, body });
    const r = replies[cost.feature] ?? DEFAULT_REPLIES[cost.feature];
    const text = typeof r === "function" ? r(body) : r ?? "";
    return { text, stopReason: "end_turn", raw: null };
  };
  return { ask, calls };
}

const anglesReply = (body: Record<string, unknown>) => {
  const ids = [...promptOf(body).matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1]);
  return JSON.stringify({ posts: ids.map((id) => ({ id, angle: `Angle of ${id}`, topic: "Security" })) });
};

const DEFAULT_REPLIES: Record<string, string | ((body: Record<string, unknown>) => string)> = {
  "tl.voice": JSON.stringify({ platforms: { LinkedIn: VOICE }, overall: VOICE }),
  "tl.angles": anglesReply,
  "tl.topics": JSON.stringify({ topics: [{ name: "Zero trust", why: "Writes about it most" }, { name: "Security hiring", why: "Performs" }, { name: "AI risk", why: "In the field" }, { name: "Board reporting", why: "Expertise" }] }),
  "tl.look": JSON.stringify({ images: [], style: {} }),
  "tl.preferences": JSON.stringify({ ops: [] }),
};

function posts(n: number, opts: { angle?: boolean } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    id: `post-${i + 1}`, person_id: "p1", client_id: "c1", key: `urn:${i + 1}`, published_at: new Date(NOW.getTime() - (10 + i * 7) * DAY).toISOString(),
    url: null, text: `Post number ${i + 1}: what I learned running security for a growing team.`, format: i % 4 === 0 ? "image" : "text",
    reactions: 100 + i, comments: 3, reposts: 1, angle: opts.angle ? `Old angle ${i + 1}` : null, topic: opts.angle ? "Security" : null,
  }));
}

function seed(o: { posts?: unknown[]; person?: Record<string, unknown>; files?: string[]; pieces?: unknown[]; extra?: Record<string, unknown[]> } = {}) {
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true, content_pillars: [{ name: "Cloud security" }, "Culture"] }],
    tl_people: [{
      id: "p1", client_id: "c1", full_name: "Dana Levi", headline: "CISO at Acme", about: "Runs security.", role: "CISO", expertise: "Security", status: "reading",
      archived_at: null, auto_draft: true, voice: null, topics: [], look: null, preferences: {}, last_good_read_at: "2026-11-30T08:00:00.000Z", angles_built_at: null, performance: null,
      ...(o.person ?? {}),
    }],
    tl_person_posts: (o.posts ?? posts(6)) as Record<string, unknown>[],
    tl_pieces: (o.pieces ?? []) as Record<string, unknown>[],
    ...(o.extra as Record<string, Record<string, unknown>[]> ?? {}),
  }, { files: { [BUCKET]: o.files ?? [] } });
}

function job(payload: Record<string, unknown> = {}, extra: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: "job-1", kind: "tl_learn", client_id: "c1", schedule_id: null, occurrence: null, priority: 40, stagger_seconds: 0, status: "running", phase: null,
    report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
    payload: { person_id: "p1", requested_by: "u1", requested_by_staff: true, ...payload }, created_at: NOW.toISOString(), started_at: null, finished_at: null,
    ...extra,
  };
}

/** Runs the job as the worker would, stage after stage, until it ends; every outcome is kept. */
async function runAll(db: unknown, j: ScheduledJob, deps: Parameters<typeof runTlLearn>[2], max = 20): Promise<JobOutcome[]> {
  const out: JobOutcome[] = [];
  let cur = j;
  for (let i = 0; i < max; i++) {
    const o = await runTlLearn(db, cur, deps);
    out.push(o);
    if (o.status !== "queued") return out;
    cur = { ...cur, payload: o.payload ?? cur.payload, attempts: o.resetAttempts ? 1 : cur.attempts + 1 };
  }
  throw new Error("the job never ended");
}

const deps = (ask: ReturnType<typeof fakeAsk>["ask"], storage: unknown) => ({ now: () => NOW, ask, storage });

describe("runTlLearn", () => {
  it("checks spend, the switch and the person before anything, and makes no call when spend is off", async () => {
    const m = seed();
    m.rows("app_settings")[0].value = "false";
    const { ask, calls } = fakeAsk();
    const o = await runTlLearn(m.db, job(), deps(ask, m.db.storage));
    expect(o.status).toBe("skipped");
    expect(o.reason).toBe("spend_off");
    expect(calls).toHaveLength(0);
  });

  it("runs one stage per run with at most one call, keeps the person and who asked in every payload, and moves on with resetAttempts", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk();
    const outcomes = await runAll(m.db, job(), deps(ask, m.db.storage));
    expect(outcomes.at(-1)!.status).toBe("done");
    for (const o of outcomes) {
      expect(o.payload?.person_id).toBe("p1");
      expect(o.payload?.requested_by_staff).toBe(true);
      expect(o.payload?.requested_by).toBe("u1");
    }
    for (const o of outcomes.slice(0, -1)) {
      expect(o).toMatchObject({ status: "queued", available_at: NOW.toISOString(), resetAttempts: true });
      expect(o.status).not.toBe("waiting");
    }
    expect(calls.length).toBeLessThanOrEqual(outcomes.length);
    expect(calls.map((c) => c.feature)).toEqual(["tl.voice", "tl.angles", "tl.topics"]);
    for (const c of calls) {
      expect(c.clientId).toBe("c1");
      expect(c.executionId).toBe("job-1");
      expect(c.body.model).toBe("claude-opus-5-5");
      expect(typeof c.body.max_tokens).toBe("number");
      expect(c.body.max_tokens as number).toBeLessThanOrEqual(40_000);
    }
    const p = m.rows("tl_people")[0];
    expect(p.status).toBe("ready");
    expect((p.voice as { platforms: Record<string, unknown> }).platforms.LinkedIn).toMatchObject({ summary: VOICE.summary });
    expect(p.angles_built_at).toBe(NOW.toISOString());
    expect(p.performance).toMatchObject({ enough: false, statements: [] });
  });

  // Owner, 2 Dec 2026: a person with a thin history (Neria, 4 posts) had no voice at all, so drafts fell back to the
  // company's. They now get a provisional, lower-confidence voice from what exists, built after the topics.
  it("builds a provisional voice for a person with 3 usable posts from their posts, profile and topics, after the topics", async () => {
    const m = seed({ posts: posts(3), person: { expertise: "Incident response at scale", about: "I rebuilt two incident desks and write about what broke." } });
    const { ask, calls } = fakeAsk();
    const outcomes = await runAll(m.db, job(), deps(ask, m.db.storage));
    expect(outcomes.at(-1)!.status).toBe("done");
    expect(calls.map((c) => c.feature)).toEqual(["tl.angles", "tl.topics", "tl.voice"]);
    const prompt = promptOf(calls[2].body);
    for (const s of ["Post number 1: what I learned", "Post number 3", "CISO at Acme", "Incident response at scale", "I rebuilt two incident desks", "Zero trust"]) expect(prompt).toContain(s);
    expect(prompt).toMatch(/provisional/i);
    expect(prompt).toMatch(/lower-confidence/i);
    expect(prompt).toMatch(/never add facts about Dana Levi/i);
    expect(prompt).toMatch(/not shown yet/i);
    const p = m.rows("tl_people")[0];
    expect(p.status).toBe("ready");
    const v = p.voice as { provisional: boolean; post_count: number; platforms: Record<string, { summary: string }>; examples: Record<string, unknown[]> };
    expect(v.provisional).toBe(true);
    expect(v.post_count).toBe(3);
    expect(v.platforms.LinkedIn.summary).toMatch(/^Provisional, from 3 posts and their profile: Plain and direct, first person\.$/);
    expect(v.examples.LinkedIn.length).toBeGreaterThan(0);
    expect((p.topics as unknown[]).length).toBeGreaterThan(0);
    expect(outcomes.at(-1)!.result).toMatchObject({ voice: true, provisional_voice: true });
  });

  it("builds a provisional voice from the profile's own words when the person has no posts with text", async () => {
    const m = seed({ posts: [], person: { about: "I rebuilt two incident desks and write about what broke." } });
    const { ask, calls } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const voiceCall = calls.find((c) => c.feature === "tl.voice")!;
    expect(promptOf(voiceCall.body)).toMatch(/no posts yet/i);
    expect((m.rows("tl_people")[0].voice as { provisional: boolean }).provisional).toBe(true);
  });

  it("makes no voice call and stores voice null when there is nothing written to learn from (no post text, no about)", async () => {
    const m = seed({ posts: [], person: { about: null } });
    const { ask, calls } = fakeAsk();
    const outcomes = await runAll(m.db, job(), deps(ask, m.db.storage));
    expect(outcomes.at(-1)!.status).toBe("done");
    expect(calls.map((c) => c.feature)).not.toContain("tl.voice");
    expect(m.rows("tl_people")[0].voice).toBeNull();
  });

  it("finishes without a voice when the provisional voice call fails on its last attempt, never read_failed", async () => {
    const m = seed({ posts: posts(3) });
    const { ask } = fakeAsk({ "tl.voice": "not json" });
    const state = { stage: "provisional", voice: null, topics: [{ name: "Zero trust" }] };
    const retry = await runTlLearn(m.db, job({ state }, { attempts: 1, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(retry).toMatchObject({ status: "queued", payload: { state: { stage: "provisional" } } });
    const last = await runTlLearn(m.db, job({ state }, { attempts: 3, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(last).toMatchObject({ status: "queued", resetAttempts: true, payload: { state: { stage: "look", voice: null } } });
    expect(m.rows("tl_people")[0].status).toBe("reading");
  });

  it("gives a person with enough posts a full voice, never a provisional one", async () => {
    const m = seed({ posts: posts(6) });
    const { ask } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const v = m.rows("tl_people")[0].voice as { provisional?: boolean; platforms: Record<string, { summary: string }> };
    expect(v.provisional).toBeUndefined();
    expect(v.platforms.LinkedIn.summary).toBe(VOICE.summary);
  });

  it("keeps the voice corrections people made when the voice is learned again", async () => {
    const m = seed({ person: { voice: { built_at: "2026-10-01T00:00:00.000Z", post_count: 9, platforms: { LinkedIn: { ...VOICE, summary: "Old" } }, examples: {}, corrections: ["Never use the word synergy."] } } });
    const { ask } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const v = m.rows("tl_people")[0].voice as { platforms: Record<string, { summary: string }>; corrections: string[] };
    expect(v.platforms.LinkedIn.summary).toBe(VOICE.summary);
    expect(v.corrections).toEqual(["Never use the word synergy."]);
  });

  it("writes an angle and a topic for each post, 25 posts per run", async () => {
    const m = seed({ posts: posts(30) });
    const { ask, calls } = fakeAsk();
    const first = await runTlLearn(m.db, job({ state: { stage: "angles", voice: null } }), deps(ask, m.db.storage));
    expect(ANGLE_BATCH).toBe(25);
    expect(first).toMatchObject({ status: "queued", resetAttempts: true });
    expect(m.rows("tl_person_posts").filter((p) => p.angle).length).toBe(25);
    const second = await runTlLearn(m.db, job({ state: first.payload!.state }), deps(ask, m.db.storage));
    expect(m.rows("tl_person_posts").filter((p) => p.angle).length).toBe(30);
    // Every post has its angle: this run moves on to the topics without a call.
    const third = await runTlLearn(m.db, job({ state: second.payload!.state }), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).toEqual(["tl.angles", "tl.angles"]);
    expect(third).toMatchObject({ status: "queued", resetAttempts: true });
    expect(third.payload!.state).toMatchObject({ stage: "topics" });
    for (const p of m.rows("tl_person_posts")) {
      expect(p.angle).toBe(`Angle of ${p.id}`);
      expect(p.topic).toBe("Security");
    }
  });

  it("keeps the angles posts already have from an earlier learning", async () => {
    const m = seed({ posts: [...posts(4, { angle: true }), ...posts(6).slice(4)] });
    const { ask, calls } = fakeAsk();
    await runTlLearn(m.db, job({ state: { stage: "angles", voice: null } }), deps(ask, m.db.storage));
    expect(calls).toHaveLength(1);
    expect(promptOf(calls[0].body)).not.toContain("[post-1]");
    expect(m.rows("tl_person_posts")[0].angle).toBe("Old angle 1");
  });

  it("keeps a pinned topic and never brings a dropped one back", async () => {
    const m = seed({
      person: { topics: [{ name: "AI in security", state: "pinned" }, { name: "Crypto", state: "dropped" }, { name: "Old learned", state: "learned" }] },
    });
    const { ask } = fakeAsk({
      "tl.topics": JSON.stringify({ topics: [{ name: "crypto", why: "x" }, { name: "Zero trust", why: "y" }, { name: "AI in Security", why: "z" }, { name: "Board reporting", why: "w" }] }),
    });
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const topics = m.rows("tl_people")[0].topics as Array<{ name: string; state: string }>;
    expect(topics.filter((t) => t.state !== "dropped").map((t) => t.name.toLowerCase())).not.toContain("crypto");
    expect(topics.find((t) => t.name === "Crypto")).toMatchObject({ state: "dropped" });
    expect(topics.find((t) => t.name === "AI in security")).toMatchObject({ state: "pinned" });
    expect(topics.filter((t) => t.name.toLowerCase() === "ai in security")).toHaveLength(1);
    expect(topics.map((t) => t.name)).toContain("Zero trust");
    expect(topics.map((t) => t.name)).not.toContain("Old learned");
  });

  it("gives the topics call the profile, angles, pillars and the LinkedIn posts Trends already stored, with no other run", async () => {
    const m = seed({
      posts: posts(6, { angle: true }),
      extra: {
        trend_posts: [
          { id: "t1", client_id: "c1", platform: "linkedin", kept: true, text: "Boards now ask CISOs for risk in dollars", why: "Matches the field", engagement: 900, created_at: "2026-11-25T00:00:00.000Z" },
          { id: "t2", client_id: "c1", platform: "instagram", kept: true, text: "An Instagram trend", why: "", engagement: 900, created_at: "2026-11-25T00:00:00.000Z" },
          { id: "t3", client_id: "c1", platform: "linkedin", kept: false, text: "A dropped LinkedIn post", why: "", engagement: 900, created_at: "2026-11-25T00:00:00.000Z" },
        ],
      },
    });
    const { ask, calls } = fakeAsk();
    await runTlLearn(m.db, job({ state: { stage: "topics", voice: null } }), deps(ask, m.db.storage));
    const prompt = promptOf(calls[0].body);
    expect(calls[0].feature).toBe("tl.topics");
    expect(prompt).toContain("CISO");
    expect(prompt).toContain("Old angle 1");
    expect(prompt).toContain("Cloud security");
    expect(prompt).toContain("Boards now ask CISOs for risk in dollars");
    expect(prompt).not.toContain("An Instagram trend");
    expect(prompt).not.toContain("A dropped LinkedIn post");
  });

  it("keeps two graphics as the person's style and drops three photos, leaving the sources in place", async () => {
    const files = [1, 2, 3, 4, 5].map((n) => `${SOURCES_DIR}/${n}.jpg`);
    const m = seed({ files: [...files, "c1/people/p1/old-look.jpg"], person: { look: { synthesis: { color_usage: "Old" }, reference_paths: ["c1/people/p1/old-look.jpg"] } } });
    const { ask, calls } = fakeAsk({
      "tl.look": JSON.stringify({
        images: [{ n: 1, kind: "photo" }, { n: 2, kind: "graphic" }, { n: 3, kind: "photo" }, { n: 4, kind: "graphic" }, { n: 5, kind: "photo" }],
        style: { color_usage: "Navy and white with one orange accent", typography_treatment: "Bold sans headlines", composition_patterns: "Big number left, text right" },
      }),
    });
    const look = await runTlLearn(m.db, job({ state: { stage: "look", voice: null, topics: ["Zero trust"] } }), deps(ask, m.db.storage));
    expect(calls).toHaveLength(1);
    const content = (calls[0].body.messages as Array<{ content: Array<{ type: string }> }>)[0].content;
    expect(content.filter((b) => b.type === "image")).toHaveLength(5);
    expect(look.payload!.state).toMatchObject({ stage: "finish" });
    expect(m.files(BUCKET).filter((f) => f.startsWith(SOURCES_DIR))).toEqual(files);
    const done = await runTlLearn(m.db, job({ state: look.payload!.state }), deps(ask, m.db.storage));
    expect(done.status).toBe("done");
    const stored = m.rows("tl_people")[0].look as { synthesis: Record<string, unknown>; reference_paths: string[] };
    expect(stored.reference_paths).toHaveLength(2);
    for (const p of stored.reference_paths) {
      expect(p.startsWith("c1/people/p1/")).toBe(true);
      expect(p.includes("/sources/")).toBe(false);
      expect(m.files(BUCKET)).toContain(p);
    }
    expect(stored.reference_paths.some((p) => /2\.jpg$/.test(p))).toBe(true);
    expect(stored.reference_paths.some((p) => /4\.jpg$/.test(p))).toBe(true);
    expect(stored.synthesis).toMatchObject({ color_usage: "Navy and white with one orange accent", source_count: 2 });
    expect(stored).toMatchObject({ mix: { graphics: 2, photos: 3, templates: 0 } });
    // No photo style was described, so none is kept.
    expect(stored).not.toHaveProperty("photo_style");
    // The earlier look's file goes once the new look replaces it.
    expect(m.files(BUCKET)).not.toContain("c1/people/p1/old-look.jpg");
    expect(m.files(BUCKET).filter((f) => f.startsWith("c1/people/p1/") && !f.startsWith(SOURCES_DIR))).toHaveLength(2);
  });

  // 6 Dec 2026, owner: people who post photos got no look; "ask if they want an ai photo in xyz style".
  it("gives a feed of only photos a photo style in the photos' own shape, and no card style", async () => {
    const m = seed();
    for (const n of [1, 2, 3]) await m.db.storage.from(BUCKET).upload(`${SOURCES_DIR}/${n}.png`, pngOf(1080, 1350));
    const photo_style = { summary: "Warm natural-light shots of building sites", setting: "Sites and offices", light_and_colour: "Golden hour", framing: "Wide", finish: "Soft grain" };
    const { ask } = fakeAsk({
      "tl.look": JSON.stringify({ images: [{ n: 1, kind: "photo" }, { n: 2, kind: "photo" }, { n: 3, kind: "photo" }], style: { color_usage: "Warm stage lighting" }, photo_style }),
    });
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const look = m.rows("tl_people")[0].look as Record<string, unknown>;
    expect(look.synthesis ?? null).toBeNull();
    expect(look.reference_paths).toEqual([]);
    expect(look.photo_style).toEqual({ ...photo_style, aspect: "4:5" });
    expect(look.mix).toEqual({ graphics: 0, photos: 3, templates: 0 });
    expect(m.files(BUCKET).every((f) => f.startsWith(SOURCES_DIR))).toBe(true);
  });

  // Neria Baruch's look was learned from one image, the "two buttons" meme.
  it("makes no card style from one graphic, or from templates such as a meme, and no photo style from one photo", async () => {
    const files = [1, 2, 3, 4].map((n) => `${SOURCES_DIR}/${n}.jpg`);
    const m = seed({ files });
    const { ask } = fakeAsk({
      "tl.look": JSON.stringify({
        images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "template" }, { n: 3, kind: "template" }, { n: 4, kind: "photo" }],
        style: { color_usage: "Meme white" }, photo_style: { summary: "One stage shot" },
      }),
    });
    await runAll(m.db, job(), deps(ask, m.db.storage));
    // Learned under the current version and nothing usable found: an empty look that says so (8 Dec 2026, look upgrade).
    expect(m.rows("tl_people")[0].look).toEqual({ version: LOOK_VERSION, synthesis: null, reference_paths: [], mix: { graphics: 1, photos: 1, templates: 2 } });
    expect(m.files(BUCKET)).toEqual(files);
  });

  it("asks the model to tell the person's own graphics and photos from templates, and for a photo style without people", () => {
    const prompt = lookPrompt("Jonathan Wolf", 4);
    expect(prompt).toMatch(/template: .*meme/);
    expect(prompt).toMatch(/photo_style/);
    expect(prompt).toMatch(/never (describe )?people/i);
  });

  it("keeps a current look and its files when a re-read leaves no candidates to judge", async () => {
    const stored = { version: LOOK_VERSION, synthesis: { color_usage: "Navy" }, reference_paths: ["c1/people/p1/look-a-2.jpg"] };
    const m = seed({ files: ["c1/people/p1/look-a-2.jpg"], person: { look: stored, topics: [{ name: "Zero trust", state: "learned" }] } });
    const { ask, calls } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).not.toContain("tl.look");
    expect(m.rows("tl_people")[0].look).toEqual(stored);
    expect(m.files(BUCKET)).toContain("c1/people/p1/look-a-2.jpg");
  });

  it("learns the same look again when the look stage runs again after a crash, from the sources it left in place", async () => {
    const files = [1, 2, 3].map((n) => `${SOURCES_DIR}/${n}.jpg`);
    const m = seed({ files });
    const { ask } = fakeAsk({
      "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "photo" }, { n: 3, kind: "graphic" }], style: { color_usage: "Navy and white" } }),
    });
    const first = await runTlLearn(m.db, job({ state: { stage: "look", voice: null, topics: ["Zero trust"] } }), deps(ask, m.db.storage));
    const kept = (first.payload!.state as { look: { reference_paths: string[] } }).look;
    // The worker never saw that outcome: the job runs the look stage again from the payload it had.
    const again = await runTlLearn(m.db, job({ state: { stage: "look", voice: null, topics: ["Zero trust"] } }), deps(ask, m.db.storage));
    expect((again.payload!.state as { look: { reference_paths: string[] } }).look.reference_paths).toEqual(kept.reference_paths);
    await runTlLearn(m.db, job({ state: again.payload!.state }), deps(ask, m.db.storage));
    expect(m.files(BUCKET)).toEqual(expect.arrayContaining([...kept.reference_paths, ...files]));
    expect((m.rows("tl_people")[0].look as { reference_paths: string[] }).reference_paths).toEqual(kept.reference_paths);
  });

  // 8 Dec 2026 (look upgrade): the daily sweep brings an older look onto the current learning without touching the rest.
  it("a look-only learning changes the look and nothing else", async () => {
    const files = [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`);
    const kept = {
      status: "ready", voice: { built_at: "2026-12-01T00:00:00.000Z", post_count: 9, platforms: {}, examples: {} }, topics: [{ name: "Housing", state: "learned" }],
      performance: { statements: [], enough: false, posts: 9, built_at: "2026-12-01T00:00:00.000Z" }, angles_built_at: "2026-12-01T00:00:00.000Z", last_good_read_at: "2026-12-01T00:00:00.000Z",
    };
    const m = seed({ files: [...files, "c1/people/p1/look-old-1.jpg"], person: { ...kept, look: { synthesis: { color_usage: "Old", source_count: 1 }, reference_paths: ["c1/people/p1/look-old-1.jpg"] } } });
    const { ask, calls } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy and white" } }) });
    const out = await runAll(m.db, job({ only: "look", scheduled: true }), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).toEqual(["tl.look"]);
    const person = m.rows("tl_people")[0];
    expect(person).toMatchObject(kept);
    expect((person.look as { version: number; reference_paths: string[] }).version).toBe(LOOK_VERSION);
    expect((person.look as { reference_paths: string[] }).reference_paths).toHaveLength(2);
    expect(m.files(BUCKET)).not.toContain("c1/people/p1/look-old-1.jpg");
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_plan")).toEqual([]);
    expect(out.at(-1)).toMatchObject({ status: "done", result: { look_only: true, graphics: 2, remade: 0 } });
  });

  // A manual read that ended while the look-only learning ran could not queue its own learning (one open learning per
  // person): this one goes on as the full learning, so the person is never left reading.
  it("a look-only learning goes on as the full learning when a manual read ended meanwhile", async () => {
    const m = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`), person: { status: "reading" } });
    const { ask, calls } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy and white" } }) });
    const out = await runAll(m.db, job({ only: "look", upgrade: true, scheduled: true }), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).toContain("tl.voice");
    expect(m.rows("tl_people")[0].status).toBe("ready");
    expect(out.at(-1)!.payload).not.toHaveProperty("only");
  });

  it("a look-only learning ends as itself while a manual read is still running, which queues its own learning", async () => {
    const read = { id: "r1", kind: "tl_read", client_id: "c1", status: "running", payload: { person_id: "p1" } };
    const m = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`), person: { status: "reading" }, extra: { scheduled_jobs: [read] } });
    const { ask, calls } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy and white" } }) });
    const out = await runAll(m.db, job({ only: "look" }), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).toEqual(["tl.look"]);
    expect(out.at(-1)).toMatchObject({ status: "done", result: { look_only: true } });
  });

  it("an upgrade's look-only learning remakes the person's open app-made images in the new look", async () => {
    const pieces = [
      { id: "d1", person_id: "p1", client_id: "c1", status: "draft", image_source: "generated", image_path: "c1/d1.png", date_passed: false, planned_for: "2026-12-15" },
      { id: "a1", person_id: "p1", client_id: "c1", status: "approved", image_source: "generated", image_path: "c1/a1.png", date_passed: false, planned_for: "2026-12-15" },
    ];
    const m = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`), person: { status: "ready" }, pieces });
    const { ask } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy and white" } }) });
    const out = await runAll(m.db, job({ only: "look", upgrade: true, scheduled: true }), deps(ask, m.db.storage));
    expect(out.at(-1)).toMatchObject({ status: "done", result: { look_only: true, remade: 1 } });
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_image").map((j) => (j.payload as { piece_id: string }).piece_id)).toEqual(["d1"]);
  });

  it("a look-only learning without upgrade remakes nothing, and a failed upgrade learning remakes nothing", async () => {
    const pieces = [{ id: "d1", person_id: "p1", client_id: "c1", status: "draft", image_source: "generated", image_path: "c1/d1.png", date_passed: false, planned_for: null }];
    const a = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`), person: { status: "ready" }, pieces });
    const good = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy" } }) });
    await runAll(a.db, job({ only: "look" }), deps(good.ask, a.db.storage));
    expect(a.rows("scheduled_jobs").filter((j) => j.kind === "tl_image")).toEqual([]);
    const b = seed({ files: [`${SOURCES_DIR}/1.jpg`], person: { status: "ready" }, pieces });
    await runAll(b.db, job({ only: "look", upgrade: true }), deps(fakeAsk({ "tl.look": "not json" }).ask, b.db.storage));
    expect(b.rows("scheduled_jobs").filter((j) => j.kind === "tl_image")).toEqual([]);
  });

  // Review 8 Dec 2026: a host timeout must never wipe a learned style, nor stamp the person as upgraded.
  it("keeps an older look, unjudged, when the kept images could not be read", async () => {
    const stored = { synthesis: { color_usage: "Navy", source_count: 2 }, reference_paths: ["c1/people/p1/look-a-1.jpg", "c1/people/p1/look-a-2.jpg"] };
    const pieces = [{ id: "d1", person_id: "p1", client_id: "c1", status: "draft", image_source: "generated", image_path: "c1/d1.png", date_passed: false, planned_for: null }];
    const m = seed({ files: [...stored.reference_paths], person: { status: "ready", look: stored }, pieces });
    // Sources listed but empty: every download gives nothing.
    await m.db.storage.from(BUCKET).upload(`${SOURCES_DIR}/1.jpg`, new Uint8Array(0));
    const { ask, calls } = fakeAsk();
    const out = await runAll(m.db, job({ only: "look", upgrade: true }), deps(ask, m.db.storage));
    expect(calls).toEqual([]);
    expect(m.rows("tl_people")[0].look).toEqual(stored);
    expect(m.files(BUCKET)).toEqual(expect.arrayContaining(stored.reference_paths));
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_image")).toEqual([]);
    expect(out.at(-1)).toMatchObject({ status: "done", result: { look_only: true, remade: 0 } });
  });

  it("keeps an older look when the read found images but none were kept", async () => {
    const stored = { synthesis: { color_usage: "Navy", source_count: 2 }, reference_paths: ["c1/people/p1/look-a-1.jpg"] };
    const m = seed({ files: [...stored.reference_paths], person: { look: stored } });
    const { ask } = fakeAsk();
    await runAll(m.db, job({ images_found: 4 }), deps(ask, m.db.storage));
    expect(m.rows("tl_people")[0].look).toEqual(stored);
  });

  it("remakes nothing when neither the old look nor the new one has a style", async () => {
    const pieces = [{ id: "d1", person_id: "p1", client_id: "c1", status: "draft", image_source: "generated", image_path: "c1/d1.png", date_passed: false, planned_for: null }];
    const m = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`), person: { status: "ready", look: { synthesis: { color_usage: "Meme", source_count: 1 }, reference_paths: [] } }, pieces });
    const { ask } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "template" }, { n: 2, kind: "template" }], style: {} }) });
    const out = await runAll(m.db, job({ only: "look", upgrade: true }), deps(ask, m.db.storage));
    expect((m.rows("tl_people")[0].look as { version: number }).version).toBe(LOOK_VERSION);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_image")).toEqual([]);
    expect(out.at(-1)).toMatchObject({ result: { remade: 0 } });
  });

  it("remakes when the old look had a style the new one lacks", async () => {
    const pieces = [{ id: "d1", person_id: "p1", client_id: "c1", status: "draft", image_source: "generated", image_path: "c1/d1.png", date_passed: false, planned_for: null }];
    const m = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`), person: { status: "ready", look: { synthesis: { color_usage: "Navy", source_count: 3 }, reference_paths: [] } }, pieces });
    const { ask } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "template" }, { n: 2, kind: "template" }], style: {} }) });
    const out = await runAll(m.db, job({ only: "look", upgrade: true }), deps(ask, m.db.storage));
    expect(out.at(-1)).toMatchObject({ result: { remade: 1 } });
  });

  it("a look-only learning whose look stage fails keeps the old look", async () => {
    const stored = { synthesis: { color_usage: "Navy", source_count: 2 }, reference_paths: ["c1/people/p1/look-a-2.jpg"] };
    const m = seed({ files: [`${SOURCES_DIR}/1.jpg`, "c1/people/p1/look-a-2.jpg"], person: { status: "ready", look: stored } });
    const { ask } = fakeAsk({ "tl.look": "not json" });
    const out = await runAll(m.db, job({ only: "look" }), deps(ask, m.db.storage));
    expect(out.at(-1)).toMatchObject({ status: "done", result: { look_only: true } });
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "ready", look: stored });
    expect(m.files(BUCKET)).toContain("c1/people/p1/look-a-2.jpg");
  });

  it("learns from the kept sources and leaves them in place", async () => {
    const files = [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`);
    const m = seed({ files });
    const { ask, calls } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy and white" } }) });
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const content = (calls.find((c) => c.feature === "tl.look")!.body.messages as Array<{ content: Array<{ type: string }> }>)[0].content;
    expect(content.filter((b) => b.type === "image")).toHaveLength(2);
    expect(m.files(BUCKET)).toEqual(expect.arrayContaining(files));
    expect((m.rows("tl_people")[0].look as { reference_paths: string[] }).reference_paths).toHaveLength(2);
  });

  it("makes no look call when there are no candidates, and stores an empty look of the current version", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).not.toContain("tl.look");
    expect(m.rows("tl_people")[0].look).toEqual({ version: LOOK_VERSION, synthesis: null, reference_paths: [] });
  });

  it("stamps the learning's version on the look", async () => {
    const m = seed({ files: [1, 2].map((n) => `${SOURCES_DIR}/${n}.jpg`) });
    const { ask } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "graphic" }, { n: 2, kind: "graphic" }], style: { color_usage: "Navy and white" } }) });
    await runAll(m.db, job(), deps(ask, m.db.storage));
    expect((m.rows("tl_people")[0].look as { version: number }).version).toBe(LOOK_VERSION);
  });

  it("replaces an older look with an empty one of the current version when no images are left to read", async () => {
    const m = seed({ files: ["c1/people/p1/look-old-1.jpg"], person: { look: { synthesis: { color_usage: "Meme white", source_count: 1 }, reference_paths: ["c1/people/p1/look-old-1.jpg"] } } });
    const { ask } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    expect(m.rows("tl_people")[0].look).toEqual({ version: LOOK_VERSION, synthesis: null, reference_paths: [] });
    expect(m.files(BUCKET)).not.toContain("c1/people/p1/look-old-1.jpg");
  });

  it("reads a look's version, 1 for a look from before versions", () => {
    expect(lookVersion(null)).toBe(1);
    expect(lookVersion({})).toBe(1);
    expect(lookVersion({ version: 2 })).toBe(2);
    expect(lookVersion({ version: "2" })).toBe(1);
    expect(lookVersion({ version: 0 })).toBe(1);
  });

  it("tries a failed call again while attempts remain, keeping the stage", async () => {
    const m = seed();
    const { ask } = fakeAsk({ "tl.voice": "not json" });
    const o = await runTlLearn(m.db, job({}, { attempts: 1, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(o.status).toBe("queued");
    expect(o.resetAttempts).toBeFalsy();
    expect(o.deferred).toBeFalsy();
    expect(o.payload).toMatchObject({ person_id: "p1", requested_by_staff: true });
    expect(m.rows("tl_people")[0].status).toBe("reading");
  });

  it("marks a person never learned before read_failed when the model fails on the last attempt, never ready", async () => {
    const m = seed();
    const { ask } = fakeAsk({ "tl.voice": "not json" });
    const o = await runTlLearn(m.db, job({}, { attempts: 3, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(o.status).toBe("failed");
    expect(o.payload?.person_id).toBe("p1");
    expect(m.rows("tl_people")[0].status).toBe("read_failed");
    expect(m.rows("tl_people")[0].voice).toBeNull();
  });

  it("treats a call that throws like a failed call", async () => {
    const m = seed();
    const ask = async () => { throw new Error("Anthropic API error 529: overloaded"); };
    const o = await runTlLearn(m.db, job({}, { attempts: 3, max_attempts: 3 }), deps(ask as never, m.db.storage));
    expect(o.status).toBe("failed");
    expect(m.rows("tl_people")[0].status).toBe("read_failed");
  });

  it("sends a person with a voice from an earlier learning back to ready, keeping what they had, when learning fails", async () => {
    const old = { built_at: "2026-10-01T00:00:00.000Z", post_count: 9, platforms: { LinkedIn: VOICE }, examples: {} };
    const m = seed({ person: { voice: old, topics: [{ name: "Zero trust", state: "learned" }] } });
    const { ask } = fakeAsk({ "tl.topics": "nothing useful" });
    const o = await runTlLearn(m.db, job({ state: { stage: "topics", voice: null } }, { attempts: 3, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(o.status).toBe("failed");
    const p = m.rows("tl_people")[0];
    expect(p.status).toBe("ready");
    expect(p.voice).toEqual(old);
    expect(p.topics).toEqual([{ name: "Zero trust", state: "learned" }]);
  });

  it("finishes the learning without a new look when the look call fails on its last attempt, keeping the stored look", async () => {
    const stored = { synthesis: { color_usage: "Navy" }, reference_paths: ["c1/people/p1/look-a-2.jpg"] };
    const m = seed({ files: [`${SOURCES_DIR}/1.jpg`, "c1/people/p1/look-a-2.jpg"], person: { look: stored } });
    const { ask } = fakeAsk({ "tl.look": "not json" });
    const state = { stage: "look", voice: null, topics: ["Zero trust"] };
    const retry = await runTlLearn(m.db, job({ state }, { attempts: 1, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(retry).toMatchObject({ status: "queued", payload: { state: { stage: "look" } } });
    const last = await runTlLearn(m.db, job({ state }, { attempts: 3, max_attempts: 3 }), deps(ask, m.db.storage));
    expect(last).toMatchObject({ status: "queued", resetAttempts: true, payload: { state: { stage: "finish", topics: ["Zero trust"] } } });
    expect(last.payload!.state).not.toHaveProperty("look");
    const done = await runTlLearn(m.db, job({ state: last.payload!.state }), deps(ask, m.db.storage));
    expect(done.status).toBe("done");
    expect(m.rows("tl_people")[0]).toMatchObject({ status: "ready", look: stored });
    expect(m.files(BUCKET)).toContain("c1/people/p1/look-a-2.jpg");
  });

  it("also finishes when the look stage throws on its last attempt", async () => {
    const m = seed({ files: [`${SOURCES_DIR}/1.jpg`] });
    const ask = async (cost: { feature: string }) => {
      if (cost.feature === "tl.look") throw new Error("Anthropic API error 400: image too large");
      return { text: "", stopReason: "end_turn", raw: null };
    };
    const last = await runTlLearn(m.db, job({ state: { stage: "look", voice: null, topics: [] } }, { attempts: 3, max_attempts: 3 }), deps(ask as never, m.db.storage));
    expect(last).toMatchObject({ status: "queued", payload: { state: { stage: "finish" } } });
  });

  it("leaves an image over 3.5 MB out of the look call, so its base64 stays under the model's 5 MB", async () => {
    const m = seed();
    await m.db.storage.from(BUCKET).upload(`${SOURCES_DIR}/1.jpg`, new Uint8Array(3.4 * 1024 * 1024).fill(0xff));
    await m.db.storage.from(BUCKET).upload(`${SOURCES_DIR}/2.jpg`, new Uint8Array(3.6 * 1024 * 1024).fill(0xff));
    const { ask, calls } = fakeAsk({ "tl.look": JSON.stringify({ images: [{ n: 1, kind: "photo" }], style: {} }) });
    await runTlLearn(m.db, job({ state: { stage: "look", voice: null, topics: [] } }), deps(ask, m.db.storage));
    const content = (calls[0].body.messages as Array<{ content: Array<{ type: string }> }>)[0].content;
    expect(content.filter((b) => b.type === "image")).toHaveLength(1);
  });

  it("queues the first plan once, only for a person with no pieces", async () => {
    const m = seed();
    const { ask } = fakeAsk();
    await runAll(m.db, job(), deps(ask, m.db.storage));
    const plans = m.rows("scheduled_jobs").filter((j) => j.kind === "tl_plan");
    expect(plans).toHaveLength(1);
    expect(plans[0].payload).toMatchObject({ person_id: "p1", requested_by_staff: true, requested_by: "u1" });
    // The finish run again (a retry): still one plan.
    await runTlLearn(m.db, job({ state: { stage: "finish", voice: null, topics: ["Zero trust"], look: null } }), deps(ask, m.db.storage));
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_plan")).toHaveLength(1);

    const withPieces = seed({ pieces: [{ id: "piece-1", person_id: "p1", client_id: "c1", status: "draft" }] });
    await runAll(withPieces.db, job(), deps(fakeAsk().ask, withPieces.db.storage));
    expect(withPieces.rows("scheduled_jobs").filter((j) => j.kind === "tl_plan")).toHaveLength(0);
    expect(withPieces.rows("tl_people")[0].status).toBe("ready");
  });

  it("never touches the person's preferences", async () => {
    const prefs = { items: [{ id: "pr1", pattern_type: "tone", pattern_description: "Short sentences.", times_confirmed: 2, source: "tl_signal", last_confirmed_at: "2026-11-01T00:00:00.000Z" }] };
    const m = seed({ person: { preferences: prefs } });
    await runAll(m.db, job(), deps(fakeAsk().ask, m.db.storage));
    expect(m.rows("tl_people")[0].preferences).toEqual(prefs);
    expect(m.writes.some((w) => w.table === "brand_voice_learnings")).toBe(false);
  });
});

// ── Preferences ─────────────────────────────────────────────────────────────

describe("runTlPref", () => {
  const signals = [
    { id: "s1", person_id: "p1", client_id: "c1", kind: "edit", payload: { before: "We are thrilled to announce our new tool.", after: "We built a new tool." }, at: "2026-11-29T10:00:00.000Z", merged_at: null },
    { id: "s2", person_id: "p1", client_id: "c1", kind: "note", payload: { note: "Never open with a question, ever." }, at: "2026-11-29T11:00:00.000Z", merged_at: null },
    { id: "s3", person_id: "p1", client_id: "c1", kind: "drop", payload: { topic: "Crypto" }, at: "2026-11-29T12:00:00.000Z", merged_at: null },
    { id: "s0", person_id: "p1", client_id: "c1", kind: "pin", payload: { topic: "Old" }, at: "2026-11-01T12:00:00.000Z", merged_at: "2026-11-01T13:00:00.000Z" },
  ];
  const prefJob = () => job({}, { id: "job-pref", kind: "tl_pref" });

  it("merges three waiting signals into the person's preferences in one call and marks them merged", async () => {
    const existing = { id: "pr1", pattern_type: "tone", pattern_description: "Plain words.", times_confirmed: 1, source: "tl_signal", last_confirmed_at: "2026-11-01T00:00:00.000Z", platform: null };
    const m = seed({ person: { preferences: { items: [existing] } }, extra: { tl_signals: signals, brand_voice_learnings: [] } });
    const { ask, calls } = fakeAsk({
      "tl.preferences": JSON.stringify({ ops: [{ op: "confirm", id: "pr1" }, { op: "add", pattern_type: "structure", description: "Never open with a question.", platform: null }] }),
    });
    const o = await runTlPref(m.db, prefJob(), { now: () => NOW, ask });
    expect(o.status).toBe("done");
    expect(o.payload?.person_id).toBe("p1");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ feature: "tl.preferences", clientId: "c1", executionId: "job-pref" });
    expect(calls[0].body.model).toBe("claude-opus-5-5");
    const prompt = promptOf(calls[0].body);
    expect(prompt).toContain("We built a new tool.");
    expect(prompt).toContain("Never open with a question, ever.");
    expect(prompt).toContain("Crypto");
    expect(prompt).not.toContain("\"Old\"");
    const items = (m.rows("tl_people")[0].preferences as { items: Array<Record<string, unknown>> }).items;
    expect(items.find((i) => i.id === "pr1")).toMatchObject({ times_confirmed: 2, last_confirmed_at: NOW.toISOString() });
    expect(items.find((i) => i.pattern_description === "Never open with a question.")).toMatchObject({ pattern_type: "structure", times_confirmed: 1 });
    const merged = m.rows("tl_signals");
    for (const id of ["s1", "s2", "s3"]) expect(merged.find((s) => s.id === id)!.merged_at).toBe(NOW.toISOString());
    expect(merged.find((s) => s.id === "s0")!.merged_at).toBe("2026-11-01T13:00:00.000Z");
    expect(m.writes.some((w) => w.table === "brand_voice_learnings")).toBe(false);
    expect(m.rows("brand_voice_learnings")).toEqual([]);
  });

  it("makes no call with nothing waiting", async () => {
    const m = seed({ extra: { tl_signals: [signals[3]] } });
    const { ask, calls } = fakeAsk();
    const o = await runTlPref(m.db, prefJob(), { now: () => NOW, ask });
    expect(o.status).toBe("done");
    expect(calls).toHaveLength(0);
  });

  it("checks spend first and leaves the signals waiting", async () => {
    const m = seed({ extra: { tl_signals: signals } });
    m.rows("clients")[0].tl_spend_allowed = false;
    const { ask, calls } = fakeAsk();
    const o = await runTlPref(m.db, prefJob(), { now: () => NOW, ask });
    expect(o).toMatchObject({ status: "skipped", reason: "spend_off" });
    expect(calls).toHaveLength(0);
    expect(m.rows("tl_signals").filter((s) => !s.merged_at)).toHaveLength(3);
  });

  it("leaves the signals waiting when the reply cannot be read", async () => {
    const m = seed({ extra: { tl_signals: signals } });
    const { ask } = fakeAsk({ "tl.preferences": "sorry" });
    const o = await runTlPref(m.db, job({}, { id: "job-pref", kind: "tl_pref", attempts: 3, max_attempts: 3 }), { now: () => NOW, ask });
    expect(o.status).toBe("failed");
    expect(m.rows("tl_signals").filter((s) => !s.merged_at)).toHaveLength(3);
  });
});

// ── The preferences prompt frame ────────────────────────────────────────────

describe("prefPrompt and the shared merge prompt", () => {
  it("finds the shared prompt's decide paragraph, which the frame is cut at", () => {
    const parts = mergePrompt("Dana", [], { kind: "revise_note", note: "" }).split("\n\n");
    expect(parts.some((x) => x.startsWith(DECIDE))).toBe(true);
    expect(decideAt(parts)).toBeGreaterThan(1);
  });

  it("refuses to build the prompt when the marker is gone, with an error the job records, never a quietly broken prompt", () => {
    expect(() => decideAt(["Intro", "Rules", "What happened"])).toThrow(/merge prompt/);
  });
});

// ── Topics come from the person ─────────────────────────────────────────────

describe("topicsPrompt", () => {
  const base = {
    name: "Dana Levi", headline: "CISO at Acme", role: "CISO", expertise: "Incident response", about: "I rebuilt two incident desks.", company: "Acme",
    pillars: ["Acme managed services", "Acme product news"], performance: [], kept: [], dropped: [], field: [],
    angles: [{ angle: "Alert counts hide what matters", topic: "Incident metrics" }, { angle: "Hiring for calm beats hiring for speed", topic: "Security hiring" }],
  };

  it("grounds topics in what the person says, with the company's pillars as context only", () => {
    const p = topicsPrompt(base);
    expect(p.indexOf("Alert counts hide what matters")).toBeLessThan(p.indexOf("Acme managed services"));
    expect(p).not.toMatch(/fit their company's content/i);
    expect(p).toMatch(/pillars[^\n]*only where/i);
    expect(p).toMatch(/never a topic about the company's (services|pages|products)/i);
  });

  it("asks a person with few posts for topics from their headline, role, expertise and about", () => {
    const p = topicsPrompt({ ...base, angles: base.angles.slice(0, 1) });
    expect(p).toMatch(/only 1 post/i);
    expect(p).toMatch(/headline, role, expertise and about/i);
    expect(topicsPrompt({ ...base, angles: Array.from({ length: 6 }, (_, i) => ({ angle: `A${i}`, topic: null })) })).not.toMatch(/only 6 post/i);
  });
});

describe("changeSince", () => {
  const perf = (...texts: string[]) => ({ enough: true, statements: texts.map((text) => ({ text, posts: 6 })) });
  const AT = "2026-12-28T04:40:00.000Z";
  it("names what is new and what no longer holds, and takes a moved size for the same finding", () => {
    const before = perf("Carousels get about twice the usual engagement.", "Articles get about 80% less engagement than usual.");
    const after = perf("Carousels get about 60% more engagement than usual.", "Posts about Hiring get about 40% more engagement than usual.");
    expect(changeSince(before, after, AT)).toEqual({ at: AT, added: ["Posts about Hiring get about 40% more engagement than usual."], dropped: ["Articles get about 80% less engagement than usual."] });
  });
  it("keeps the last change when nothing moved, and says nothing for a first result", () => {
    const changed = { at: "2026-12-21T04:40:00.000Z", added: ["x"], dropped: [] };
    const same = perf("Carousels get about twice the usual engagement.");
    expect(changeSince({ ...same, changed }, same, AT)).toEqual(changed);
    expect(changeSince(same, same, AT)).toBeNull();
    expect(changeSince(null, same, AT)).toBeNull();
  });
});

// 23 Dec 2026: the learning after a weekly results read.
describe("runTlLearn: results only", () => {
  const kept = { status: "ready", voice: { built_at: "x", post_count: 9, platforms: {}, examples: {} }, topics: [{ name: "Zero trust", state: "learned" }], look: { version: LOOK_VERSION, synthesis: null, reference_paths: [] }, last_good_read_at: "2026-11-01T00:00:00.000Z" };
  const weekly = { requested_by: undefined, requested_by_staff: undefined, only: "results", scheduled: true };

  it("names the topics of new posts, stores what performs and touches nothing else", async () => {
    const m = seed({ person: { ...kept, performance: { enough: true, statements: [{ text: "Carousels get about twice the usual engagement.", posts: 6 }], posts: 20, built_at: "2026-11-01T00:00:00.000Z" } } });
    const { ask, calls } = fakeAsk();
    const out = await runAll(m.db, job(weekly), deps(ask, m.db.storage));
    expect([...new Set(calls.map((c) => c.feature))]).toEqual(["tl.angles"]);
    const p = m.rows("tl_people")[0];
    expect(p).toMatchObject(kept);
    expect(p.performance).toMatchObject({ enough: false, posts: 6, built_at: NOW.toISOString(), changed: { added: [], dropped: ["Carousels get about twice the usual engagement."] } });
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_plan")).toEqual([]);
    expect(out.at(-1)).toMatchObject({ status: "done", result: { results_only: true, posts: 6 } });
  });

  it("makes no call when every post has its topic", async () => {
    const m = seed({ person: kept, posts: posts(6).map((p) => ({ ...(p as object), angle: "a", topic: "Security" })) });
    const { ask, calls } = fakeAsk();
    await runAll(m.db, job(weekly), deps(ask, m.db.storage));
    expect(calls).toEqual([]);
    expect((m.rows("tl_people")[0].performance as { built_at: string }).built_at).toBe(NOW.toISOString());
  });

  it("still stores the results when the topics could not be named", async () => {
    const m = seed({ person: kept });
    const { ask } = fakeAsk({ "tl.angles": "not json" });
    const out = await runAll(m.db, job(weekly), deps(ask, m.db.storage));
    expect(out.at(-1)).toMatchObject({ status: "done", result: { results_only: true } });
    expect(m.rows("tl_people")[0].performance).toMatchObject({ posts: 6 });
  });

  it("goes on as the full learning when a manual read ended meanwhile", async () => {
    const m = seed({ person: { ...kept, status: "reading" } });
    const { ask, calls } = fakeAsk();
    const out = await runAll(m.db, job(weekly), deps(ask, m.db.storage));
    expect(calls.map((c) => c.feature)).toContain("tl.topics");
    expect(m.rows("tl_people")[0].status).toBe("ready");
    expect(out.at(-1)!.payload).not.toHaveProperty("only");
  });
});
