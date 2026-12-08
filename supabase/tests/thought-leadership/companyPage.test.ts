// @vitest-environment node
// A company page in thought leadership (spec: docs/superpowers/specs/2026-12-08-tl-company-pages-design.md):
// it learns, plans and drafts as the company ("we"), and a piece may feature one of the company's people by resting
// on their post, crediting them by name and role and quoting only their words. Frank, 2 Dec 2026: Wendover wants
// forward-thinking content on the company page and Jonathan featured as a thought leader on it.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import { topicsPrompt, voicePrompt } from "../../functions/thought-leadership-jobs/learn/prompts.ts";
import { parsePlan, planPrompt, proofChoices, proofCap } from "../../functions/thought-leadership-jobs/plan/prompt.ts";
import { runTlPlan } from "../../functions/thought-leadership-jobs/plan/planJob.ts";
import { checkPrompt, featureRule, postPrompt, type ProofSnapshot, type WriteInput } from "../../functions/thought-leadership-jobs/draft/prompt.ts";

const NOW = new Date("2026-11-30T09:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

describe("a company page learns as the company", () => {
  const sample = Array.from({ length: 6 }, (_, i) => ({ text: `We opened ${i + 2} buildings this year.`, date: "2026-10-01", format: "text" as const }));
  it("describes the page's voice as the company's, in the first person plural", () => {
    const p = voicePrompt("Acme Housing", sample, true)!;
    expect(p).toMatch(/Acme Housing's own company page posts/);
    expect(p).toMatch(/"we"/);
    expect(p).not.toMatch(/never a company voice/);
    expect(voicePrompt("Dana", sample)).toMatch(/never a company voice/);
  });

  it("suggests topics the company can lead on, never its services", () => {
    const base = { name: "Acme Housing", headline: null, role: null, expertise: null, about: null, company: "Acme Housing", pillars: [], angles: [], performance: [], kept: [], dropped: [], field: [], postCount: 10 };
    const p = topicsPrompt({ ...base, page: true });
    expect(p).toMatch(/Acme Housing's LinkedIn company page, as the company/);
    expect(p).toMatch(/never a topic about the company's own services/);
    expect(topicsPrompt(base)).toMatch(/as themselves/);
  });
});

describe("a company page plans as the company and features its people", () => {
  const slots = [{ kind: "post" as const, date: "2026-12-01" }, { kind: "post" as const, date: "2026-12-03" }, { kind: "post" as const, date: "2026-12-08" }];
  const colleague = (id: string, days: number) => ({ id, text: `Post ${id}: what twenty years in affordable housing taught me.`, angle: `Lesson ${id}`, url: `https://linkedin.test/${id}`, published_at: daysAgo(days), by: "Jonathan Wolf, President" });

  it("offers the company's people's posts as F refs, with who wrote them, after the page's own posts", () => {
    const { options, ids } = proofChoices([], [], [], NOW, [colleague("jw-1", 30), colleague("jw-2", 3)]);
    // A post from the last two weeks is too fresh to build on, as for the page's own posts.
    expect(options.map((o) => o.ref)).toEqual(["F1"]);
    expect(options[0]).toMatchObject({ kind: "own_post", by: "Jonathan Wolf, President" });
    expect(ids.get("F1")).toEqual({ kind: "own_post", id: "jw-1" });
  });

  it("plans as the company in the first person plural, and features a person's post in at most a third of the plan", () => {
    const { options } = proofChoices([], [], [], NOW, [colleague("jw-1", 30), colleague("jw-3", 40)]);
    const p = planPrompt({ name: "Acme Housing", headline: null, role: null, company: "Acme Housing", voice: null, performance: [], topics: [{ name: "Housing", state: "pinned" }], field: [], options, usedAngles: [], slots, page: true });
    expect(p).toMatch(/Acme Housing is a company page: it writes as the company, in the first person plural \("we"\)/);
    expect(p).toMatch(/\[F1\] Post by Jonathan Wolf, President/);
    expect(p).toMatch(/feature one of these posts in at most 1 piece/i);
    expect(p).not.toMatch(/writes as themselves/);
    const reply = JSON.stringify({ pieces: slots.map((s, i) => ({ kind: s.kind, date: s.date, topic: "Housing", angle: `A${i}`, proof: i === 0 ? "F1" : i === 1 ? "F2" : "opinion" })) });
    expect(proofCap(slots.length)).toBe(1);
    expect(parsePlan(reply, slots, options).map((x) => x.proof_ref)).toEqual(["F1", "opinion"]);
  });
});

describe("a company page drafts as the company, crediting a featured person", () => {
  const featured: ProofSnapshot = {
    kind: "own_post", id: "jw-1", title: "Lesson", url: "https://linkedin.test/jw-1", by: "Jonathan Wolf, President",
    facts: [{ claim: "Lesson", quote: "Twenty years in affordable housing taught me that residents need more than a roof." }],
  };
  const input = (over: Partial<WriteInput> = {}): WriteInput => ({
    name: "Acme Housing", headline: null, role: null, company: "Acme Housing", voiceBlock: "", kind: "post", topic: "Housing", angle: "Housing is more than a roof", whyNow: null, proof: null, page: true, ...over,
  });

  it("writes as the company, in the first person plural", () => {
    const p = postPrompt(input());
    expect(p).toMatch(/published by Acme Housing as the company, in the first person plural \("we"\)/);
    expect(p).not.toMatch(/as themselves, in the first person \("I"\)/);
  });

  it("gives the writer and the check the same rule for a featured person's post", () => {
    const rule = featureRule("Jonathan Wolf, President");
    expect(rule).toMatch(/credit them by name and role/);
    expect(postPrompt(input({ proof: featured }))).toContain(rule);
    const check = checkPrompt({ kind: "post", hook: "We believe", body: "...", hashtags: [] }, featured, [], [], [], [], { page: true });
    expect(check).toContain(rule);
    expect(check).toMatch(/drafted for a company page to publish as the company/);
    expect(check).toMatch(/Post by Jonathan Wolf, President/);
  });

  it("keeps the person's own wording for a person's piece", () => {
    const p = postPrompt(input({ page: false, name: "Dana" }));
    expect(p).toMatch(/as themselves, in the first person \("I"\)/);
    expect(checkPrompt({ kind: "post", hook: "I", body: "...", hashtags: [] }, null, [])).toMatch(/drafted for a person to publish as themselves/);
  });
});

describe("runTlPlan for a company page", () => {
  const pagePosts = Array.from({ length: 6 }, (_, i) => ({
    id: `pg-${i}`, person_id: "page", client_id: "c1", published_at: daysAgo(30 + i * 7), url: `https://linkedin.test/pg-${i}`, text: `We opened building ${i} for families in Orlando this season.`, angle: `Opening ${i}`, topic: "Housing",
  }));
  const seed = () => memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: "c1", name: "Acme Housing", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
    tl_people: [
      { id: "page", client_id: "c1", kind: "page", full_name: "Acme Housing", status: "ready", archived_at: null, auto_draft: false, cadence: null, topics: [{ name: "Housing", state: "pinned" }] },
      { id: "jw", client_id: "c1", kind: "person", full_name: "Jonathan Wolf", role: "President", status: "ready", archived_at: null, auto_draft: false },
      { id: "gone", client_id: "c1", kind: "person", full_name: "Old Hand", role: "VP", status: "ready", archived_at: "2026-11-01T00:00:00.000Z", auto_draft: false },
    ],
    tl_person_posts: [
      ...pagePosts,
      { id: "jw-1", person_id: "jw", client_id: "c1", published_at: daysAgo(40), url: "https://linkedin.test/jw-1", text: "Twenty years in affordable housing taught me that residents need more than a roof.", angle: "More than a roof", topic: "Housing" },
      { id: "old-1", person_id: "gone", client_id: "c1", published_at: daysAgo(40), url: "https://linkedin.test/old-1", text: "A post by someone who left the company long ago about housing.", angle: "Left", topic: "Housing" },
    ],
    tl_proof: [],
    tl_pieces: [],
    trend_posts: [],
  });
  const job: ScheduledJob = {
    id: "job-p", kind: "tl_plan", client_id: "c1", schedule_id: null, occurrence: null, priority: 40, stagger_seconds: 0, status: "running", phase: null,
    report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
    payload: { person_id: "page", requested_by: "u1", requested_by_staff: true }, created_at: NOW.toISOString(), started_at: null, finished_at: null,
  };

  it("offers the posts of the company's people still on the list, and rests a piece on one", async () => {
    const m = seed();
    const prompts: string[] = [];
    const ask = async (_cost: unknown, body: Record<string, unknown>) => {
      const p = String((body.messages as Array<{ content: unknown }>)[0].content);
      prompts.push(p);
      const slots = [...p.matchAll(/^- (post|article) on (\d{4}-\d{2}-\d{2})$/gm)].map((x) => ({ kind: x[1], date: x[2] }));
      return { text: JSON.stringify({ pieces: slots.map((s, i) => ({ kind: s.kind, date: s.date, topic: "Housing", angle: `Angle ${i}`, why_now: "", proof: i === 0 ? "F1" : "opinion" })) }), stopReason: "end_turn", raw: null };
    };
    const o = await runTlPlan(m.db, job, { now: () => NOW, ask });
    expect(o.status).toBe("done");
    const plan = prompts.find((p) => p.includes("open dates"))!;
    expect(plan).toMatch(/\[F1\] Post by Jonathan Wolf, President/);
    expect(plan).not.toMatch(/Old Hand/);
    const featured = m.rows("tl_pieces").filter((r) => r.own_post_id === "jw-1");
    expect(featured).toEqual([expect.objectContaining({ person_id: "page", proof_kind: "own_post" })]);
  });
});
