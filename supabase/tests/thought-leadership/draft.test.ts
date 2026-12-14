// @vitest-environment node
// Drafting (thought-leadership/draft): the overlap and figure checks in code,
// the isolated check's prompt and how its verdict is read, and the tl_draft
// job (claim, write, rules, at most one rewrite, check, at most two rewrites
// each checked again, save), one model call per run at most.
// Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.6.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import type { ClientVoice } from "../../functions/_shared/voice/voice.ts";
import { figuresOf, LIFT_WORDS, liftedRuns, maxOverlap, overlap, OVERLAP_LIMIT, strayPeriods, unbackedFigures } from "../../functions/thought-leadership-jobs/draft/checks.ts";
import { checkPrompt, CLOSE_RULE, CLOSINGS_RULE, COMPANY_FACT_RULE, DATED_RULE, featureRule, FORMULA_RULE, NO_DASH_RULE, ownPostRule, otherClosings, otherOpenings, parseArticle, parseCheck, parseOutline, parsePost, postPrompt, supportRule } from "../../functions/thought-leadership-jobs/draft/prompt.ts";
import { DRAFT_FEATURES, runTlDraft } from "../../functions/thought-leadership-jobs/draft/draftJob.ts";

const NOW = new Date("2026-11-30T09:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

// ── Overlap ─────────────────────────────────────────────────────────────────

// 3 Dec 2026: every Jonathan Wolf draft closed on his own line ("housing is about more than buildings, it's about people")
// and opened a paragraph with his "those outcomes absolutely matter. But I believe": under 20% of each draft, so the
// overlap check passed them. A run of six words or more taken from his posts or another piece is a lifted line.
describe("liftedRuns", () => {
  const his = "These are the moments that remind us that housing is about more than buildings — it's about people, connection, and community. #HousingMatters #WendoverWay";
  it("finds each run of six or more words the draft shares, longest run once, ignoring case, punctuation and hashtags", () => {
    expect(LIFT_WORDS).toBe(6);
    const draft = "We opened a new community in Orlando this fall. Housing is about more than buildings. It's about people. #HousingMatters #WendoverWay";
    expect(liftedRuns(draft, his)).toEqual(["housing is about more than buildings it s about people"]);
    expect(liftedRuns("Housing is about more than rent; neighbors make it home. #HousingMatters #WendoverWay #Community", his)).toEqual([]);
  });
  it("finds nothing in an unrelated draft or a short one", () => {
    expect(liftedRuns("A smoothie workshop at Haley Park", his)).toEqual([]);
    expect(liftedRuns("", his)).toEqual([]);
  });
});

describe("overlap", () => {
  const a = "Security teams that measure response time learn faster than teams that only count alerts every single week";
  it("is 1 for identical text and 0 for unrelated text", () => {
    expect(OVERLAP_LIMIT).toBe(0.2);
    expect(overlap(a, a)).toBe(1);
    expect(overlap(a, "My garden grew tomatoes and basil this summer while the dog slept in the shade all day")).toBe(0);
  });

  it("ignores case, punctuation and markdown, and is 0 for text shorter than five words", () => {
    expect(overlap(a, `**${a.toUpperCase()}!**`)).toBe(1);
    expect(overlap("too short here", "too short here")).toBe(0);
  });

  it("maxOverlap is the highest over the documents", () => {
    const half = a.split(" ").slice(0, 9).join(" ");
    expect(maxOverlap(a, ["nothing alike at all in these words", half])).toBeGreaterThan(0.2);
    expect(maxOverlap(a, [half, a])).toBe(1);
    expect(maxOverlap(a, [])).toBe(0);
  });
});

// ── Figures ─────────────────────────────────────────────────────────────────

describe("figuresOf", () => {
  it("leaves out years and small counts", () => {
    expect(figuresOf("In 2026 I learned 3 lessons from 7 hires.")).toEqual([]);
    expect(figuresOf("Back in 1999 and again in 2100.")).toEqual([]);
  });

  it("finds percentages, amounts, multiples and numbers of 10 or more, normalised", () => {
    expect(figuresOf("Response time fell 40% and then 40 percent again.")).toEqual(["40%"]);
    expect(figuresOf("We saved $1.2M, then $1.2 million, then USD 500 and €3,000.")).toEqual(["$1.2m", "$500", "€3000"]);
    expect(figuresOf("A team of 1,200 people, 12 offices, 3x faster, 5% churn.")).toEqual(["1200", "12", "3x", "5%"]);
  });

  // QA 2 Dec 2026, T2-03: the number in a standard's or product's name is part of the name, not a figure.
  it("skips numbers that are part of a name: ISO 27001, NIST 800-53, COVID-19", () => {
    expect(figuresOf("We passed our ISO 27001 audit in the spring. NIST 800-53 gave us the map, and COVID-19 taught us to plan for remote work.")).toEqual([]);
    expect(figuresOf("ISO/IEC 27001 and Covid-19 aside, we closed 40 deals and grew 30%.")).toEqual(["40", "30%"]);
    expect(unbackedFigures("NIST 800-53 and ISO 27001 helped us hire 12 engineers.", [])).toEqual(["12"]);
  });

  it("skips ordinals, links and hashtags", () => {
    expect(figuresOf("The 10th time, see [the case](https://acme.test/case-2024/123) #AI2026")).toEqual([]);
  });
});

describe("unbackedFigures", () => {
  it("lists the draft's figures that no quote states", () => {
    expect(unbackedFigures("We cut response time by 40% and won 12 deals.", ["cut response time by 40 percent"])).toEqual(["12"]);
    expect(unbackedFigures("We cut response time by 73%.", ["cut response time by 40 percent"])).toEqual(["73%"]);
    expect(unbackedFigures("In 2026 I learned 3 lessons.", [])).toEqual([]);
    expect(unbackedFigures("Churn fell 40%.", [])).toEqual(["40%"]);
  });
});

// ── The check ───────────────────────────────────────────────────────────────

describe("checkPrompt and parseCheck", () => {
  const draft = { kind: "post" as const, hook: "Response time is the only metric I trust.", body: "We cut response time by 40 percent.", hashtags: ["#security"] };
  const proof = { kind: "proof" as const, id: "pr-1", title: "Acme case", url: "https://acme.test/case", facts: [{ claim: "Response time fell 40%", quote: "cut response time by 40 percent" }] };

  it("holds the draft, the proof and the used angles inside source blocks", () => {
    const p = checkPrompt(draft, proof, ["Hiring changes the job"]);
    for (const s of ["Response time is the only metric I trust.", "cut response time by 40 percent", "Hiring changes the job"]) {
      const at = p.indexOf(s);
      expect(at).toBeGreaterThan(p.indexOf("<source_material"));
      expect(at).toBeLessThan(p.lastIndexOf("</source_material>"));
    }
    expect(p).toMatch(/new_view/);
    expect(p).toMatch(/sounds_like/);
  });

  // 3 Dec 2026: Jonathan Wolf's new draft reopened on the maintenance-team meeting from his own 9 Oct 2025 post and
  // reworded its line ("the small needs and quiet struggles"). The check now sees the person's posts and asks.
  it("shows the person's own posts and asks whether the draft retells or rewords them", () => {
    const p = checkPrompt(draft, proof, [], [], ["Yesterday I was reminded that our maintenance teams see the small needs, the quiet struggles."]);
    const at = p.indexOf("the small needs, the quiet struggles");
    expect(at).toBeGreaterThan(p.indexOf("<source_material"));
    expect(at).toBeLessThan(p.lastIndexOf("</source_material>"));
    expect(p).toMatch(/fresh/);
    expect(p).toMatch(/retell/);
    expect(parseCheck('{"new_view": true, "sounds_like": true, "fresh": false, "notes": ["Retells the maintenance meeting"]}')).toEqual({ new_view: true, sounds_like: true, fresh: false, notes: ["Retells the maintenance meeting"] });
  });

  // TL02, 8 Dec 2026: 3 of Neria Baruch's 5 drafts opened "<emoji> Hot take:", a formula none of her posts uses.
  it("shows how the person's other drafts open and asks whether this one opens differently", () => {
    const p = checkPrompt(draft, proof, [], [], [], ["👊 Hot take: you can tell who's a great boss without ever reporting to them."]);
    const at = p.indexOf("Hot take: you can tell who's a great boss");
    expect(at).toBeGreaterThan(p.indexOf("<source_material"));
    expect(at).toBeLessThan(p.lastIndexOf("</source_material>"));
    expect(p).toMatch(/fresh/);
    expect(p).toMatch(/opens? differently/);
  });

  it("finds the openings of the person's other open and published pieces, newest first, never this piece's own", () => {
    const pieces = [
      { id: "self", person_id: "p1", status: "draft", hook: "Mine", created_at: "2026-12-05T00:00:00Z", planned_for: "2026-12-10" },
      { id: "a", person_id: "p1", status: "draft", hook: "👊 Hot take: bosses.\nMore lines.", created_at: "2026-12-01T00:00:00Z", planned_for: "2026-12-09" },
      { id: "b", person_id: "p1", status: "approved", hook: "👀 Hot take: algorithms.", created_at: "2026-12-02T00:00:00Z", planned_for: "2026-12-12" },
      { id: "c", person_id: "p1", status: "discarded", hook: "Discarded opening", created_at: "2026-12-03T00:00:00Z", planned_for: null },
      { id: "d", person_id: "p1", status: "idea", hook: null, created_at: "2026-12-03T00:00:00Z", planned_for: null },
      { id: "e", person_id: "p2", status: "draft", hook: "A colleague's opening", created_at: "2026-12-03T00:00:00Z", planned_for: null },
    ];
    expect(otherOpenings(pieces, "self", "p1")).toEqual(["👀 Hot take: algorithms.", "👊 Hot take: bosses."]);
  });

  it("finds the closing lines of the person's other open and published pieces, newest first, skipping headings and repeats", () => {
    const pieces = [
      { id: "self", person_id: "p1", status: "draft", body: "Mine.\n\nBecause mine.", created_at: "2026-12-05T00:00:00Z" },
      { id: "a", person_id: "p1", status: "draft", body: "One.\n\nBecause closing the gap means moving forward.", created_at: "2026-12-01T00:00:00Z" },
      { id: "b", person_id: "p1", status: "approved", body: "## Why?\n\nTwo.\n\nBecause a home is only affordable when every bill is.\n\n## Next", created_at: "2026-12-02T00:00:00Z" },
      { id: "c", person_id: "p1", status: "discarded", body: "Gone.\n\nDiscarded close.", created_at: "2026-12-03T00:00:00Z" },
      { id: "d", person_id: "p1", status: "waiting_approval", body: "Three.\n\nBecause closing the gap means moving forward.", created_at: "2026-11-30T00:00:00Z" },
      { id: "e", person_id: "p2", status: "draft", body: "A colleague's close.", created_at: "2026-12-03T00:00:00Z" },
    ];
    expect(otherClosings(pieces, "self", "p1")).toEqual(["Because a home is only affordable when every bill is.", "Because closing the gap means moving forward."]);
  });

  it("asks the check how the piece ends, and shows it the other drafts' closing lines as material", () => {
    const p = checkPrompt(draft, proof, [], [], [], [], { closings: ["Because closing the gap means moving forward without falling back."] });
    expect(p).toContain(CLOSE_RULE);
    expect(p).toContain(CLOSINGS_RULE);
    const at = p.indexOf("Because closing the gap");
    expect(at).toBeGreaterThan(p.indexOf("<source_material"));
    expect(at).toBeLessThan(p.lastIndexOf("</source_material>"));
    expect(p).toMatch(/fresh/);
  });

  it("reads a verdict, and nothing from an unreadable reply", () => {
    expect(parseCheck('Here: {"new_view": true, "sounds_like": false, "notes": ["Reads like a brochure"]}')).toEqual({ new_view: true, sounds_like: false, notes: ["Reads like a brochure"] });
    expect(parseCheck("no json")).toBeNull();
  });
});

// ── The job ─────────────────────────────────────────────────────────────────

type Call = { feature: string; clientId: string | null; executionId: string | null | undefined; model: unknown; max_tokens: unknown; prompt: string };
type Reply = string | Error;

const promptOf = (body: Record<string, unknown>) => String((body.messages as Array<{ content: unknown }>)[0].content);

/** Answers each call with the next scripted reply; past the script, the last one again. */
function fakeAsk(script: Reply[]) {
  const calls: Call[] = [];
  const ask = async (cost: { feature: string; clientId: string | null; executionId?: string | null }, body: Record<string, unknown>) => {
    const reply = script[Math.min(calls.length, script.length - 1)];
    calls.push({ feature: cost.feature, clientId: cost.clientId, executionId: cost.executionId, model: body.model, max_tokens: body.max_tokens, prompt: promptOf(body) });
    if (reply instanceof Error) throw reply;
    return { text: reply, stopReason: "end_turn", raw: null };
  };
  return { ask, calls };
}

const PAGE = "Acme rebuilt its incident desk around one number. The team stopped counting alerts and started timing every response from the first page to the fix. Within two quarters the desk cut response time by 40 percent and the night shift finally slept through most weeks without a single call.";
const QUOTE = "cut response time by 40 percent";
const POST_TEXT = "What I learned when our team grew from 5 to 50 people in a year: the job changes every time the headcount doubles.";

const post = (hook: string, body: string, hashtags: string[] = ["#security"]) => JSON.stringify({ hook, body, hashtags });
const GOOD_POST = post("I stopped trusting alert counts.", "Timing each response told me more than any dashboard. When we did it, we cut response time by 40 percent.");
const PASS = JSON.stringify({ new_view: true, sounds_like: true, notes: [] });
const fail = (note: string) => JSON.stringify({ new_view: false, sounds_like: true, notes: [note] });

const LONG_SEO = "How a security team learned to trust one number over every dashboard it had built";
const outline = (o: Record<string, unknown> = {}) => JSON.stringify({
  title: "Why response time beats alert counts", seo_title: "Why response time beats alert counts", seo_description: "A CISO on the one number that changed how the incident desk works.",
  claim: "Alert counts hide what matters. Response time shows it.", headings: ["Why do alert counts mislead?", "What changes when you time responses?"], ...o,
});
const sections = (o: Record<string, unknown> = {}) => JSON.stringify({
  intro: "Alert counts hide what matters. Response time shows it. I learned that the slow way.",
  sections: [
    { heading: "Why do alert counts mislead?", body: "A busy desk looks productive. Counting alerts rewards noise." },
    { heading: "What changes when you time responses?", body: "When we timed every response, [we cut response time by 40 percent](https://acme.test/case)." },
  ],
  closing: "Pick the number that shows the work, and trust it.", ...o,
});
const article = (o: Record<string, unknown> = {}) => JSON.stringify({ ...JSON.parse(outline()), ...JSON.parse(sections()), ...o });

const VOICE = {
  built_at: daysAgo(10), post_count: 20,
  platforms: { LinkedIn: { summary: "Plain and direct, first person, short sentences.", opening: "A blunt claim", length: "Short", structure: "", emoji: "None", hashtags: "One or two", cta: "", person: "First person", formality: "Plain", phrases: [] } },
  examples: { LinkedIn: [{ text: "Most security dashboards measure the wrong thing.", date: "2026-10-01", link: null, format: "text" }] },
  corrections: ["Never say 'thrilled'"],
};

function seed(o: { posts?: Record<string, unknown>[]; piece?: Record<string, unknown>; person?: Record<string, unknown>; pieces?: Record<string, unknown>[]; jobs?: Record<string, unknown>[]; proof?: Record<string, unknown>[]; versions?: Record<string, unknown>[] } = {}) {
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
    tl_people: [
      {
        id: "p1", client_id: "c1", full_name: "Dana Levi", headline: "CISO at Acme", role: "CISO", expertise: "Incident response", about: null, status: "ready", archived_at: null, auto_draft: true,
        voice: VOICE, preferences: { items: [{ id: "pref-1", pattern_type: "tone", pattern_description: "No exclamation marks", times_confirmed: 2, source: "tl_signal", last_confirmed_at: daysAgo(3) }] },
        topics: [{ name: "Incident response", state: "pinned" }],
        ...(o.person ?? {}),
      },
      { id: "p2", client_id: "c1", full_name: "Sam Cohen", status: "ready", archived_at: null, auto_draft: true },
    ],
    tl_person_posts: o.posts ?? [{ id: "post-1", person_id: "p1", client_id: "c1", published_at: daysAgo(20), url: "https://linkedin.test/1", text: POST_TEXT, angle: "Growing a team changes the job", topic: "Hiring" }],
    tl_proof: o.proof ?? [{ id: "pr-1", client_id: "c1", person_id: null, title: "Acme cuts response time", url: "https://acme.test/case", status: "read", removed_at: null, facts: [{ claim: "Response time fell 40%", quote: QUOTE }], page_text: PAGE }],
    tl_pieces: [
      {
        id: "piece-1", person_id: "p1", client_id: "c1", kind: "post", status: "idea", status_before_claim: null, planned_for: "2026-12-08", date_passed: false, topic: "Incident response",
        angle: "Response time tells you more than alert counts", why_now: "PLAN_REASONING_SECRET because budgets reset", proof_kind: "proof", proof_id: "pr-1", own_post_id: null, proof_snapshot: null,
        title: null, seo_title: null, seo_description: null, hook: null, body: null, sections: null, hashtags: [], image_path: null, image_source: null,
        current_version_id: null, approved_version_id: null, claim_job_id: null, claimed_at: null, check: null, drafted_by: null, created_at: daysAgo(5),
        ...(o.piece ?? {}),
      },
      ...(o.pieces ?? []),
    ],
    tl_piece_versions: o.versions ?? [],
    scheduled_jobs: [{ id: "job-1", kind: "tl_draft", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "p1" } }, ...(o.jobs ?? [])],
  });
}

function job(payload: Record<string, unknown> = {}, extra: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: "job-1", kind: "tl_draft", client_id: "c1", schedule_id: null, occurrence: null, priority: 45, stagger_seconds: 0, status: "running", phase: null,
    report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
    payload: { piece_id: "piece-1", person_id: "p1", requested_by: "u1", requested_by_staff: true, ...payload }, created_at: NOW.toISOString(), started_at: null, finished_at: null,
    ...extra,
  };
}

const CLIENT_VOICE: ClientVoice = { brand: "Acme", preferences: [], social: null, briefTone: "Confident and calm", notes: undefined };
const deps = (ask: ReturnType<typeof fakeAsk>["ask"]) => ({ now: () => NOW, ask, loadVoice: async () => CLIENT_VOICE });

/** Runs the job as the worker would, replacing the payload with each outcome's, until it ends. At most one call per run. */
async function drive(m: ReturnType<typeof seed>, j: ScheduledJob, d: ReturnType<typeof deps>, calls: Call[]): Promise<JobOutcome[]> {
  const out: JobOutcome[] = [];
  for (let i = 0; i < 30; i++) {
    const before = calls.length;
    const o = await runTlDraft(m.db, j, d);
    expect(calls.length - before, `run ${i} (${JSON.stringify(j.payload?.state ?? null).slice(0, 80)})`).toBeLessThanOrEqual(1);
    out.push(o);
    if (o.payload !== undefined) j.payload = o.payload ?? {};
    if (o.status !== "queued") return out;
    j.attempts = o.resetAttempts ? 1 : j.attempts + 1;
  }
  throw new Error("the job never ended");
}

const piece = (m: ReturnType<typeof seed>, id = "piece-1") => m.rows("tl_pieces").find((r) => r.id === id)!;

describe("runTlDraft", () => {
  it("claims, writes, checks and saves a post: a new version, a draft and the claim released, with no design made", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs.at(-1)).toMatchObject({ status: "done" });
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(DRAFT_FEATURES).toEqual({ post: "tl.draft", article: "tl.article", check: "tl.check" });
    for (const c of calls) expect(c).toMatchObject({ clientId: "c1", executionId: "job-1", model: "claude-opus-5-5" });
    for (const c of calls) expect(Number(c.max_tokens)).toBeLessThanOrEqual(30_000);
    // Every payload keeps the ids.
    for (const o of outs) expect(o.payload).toMatchObject({ piece_id: "piece-1", person_id: "p1", requested_by: "u1" });
    for (const o of outs.slice(0, -1)) expect(o).toMatchObject({ status: "queued", resetAttempts: true });

    const p = piece(m);
    expect(p).toMatchObject({
      status: "draft", hook: "I stopped trusting alert counts.", hashtags: ["#security"], image_source: null,
      claim_job_id: null, claimed_at: null, status_before_claim: null, drafted_by: "u1",
    });
    expect(String(p.body)).toContain("40 percent");
    expect(p.proof_snapshot).toMatchObject({ kind: "proof", id: "pr-1", url: "https://acme.test/case", facts: [{ claim: "Response time fell 40%", quote: QUOTE }] });
    const versions = m.rows("tl_piece_versions");
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ piece_id: "piece-1", client_id: "c1", reason: "draft", by: "u1", hook: "I stopped trusting alert counts." });
    expect(p.current_version_id).toBe(versions[0].id);
    expect(p.check).toMatchObject({ new_view: true, sounds_like: true, notes: [], unbacked_figures: [] });

    expect(m.rows("scheduled_jobs").filter((r) => r.kind === "tl_image")).toHaveLength(0);
    expect(outs.at(-1)).toMatchObject({ result: { image_queued: false } });
  });

  it("writes from the person's voice, corrections and preferences, the angle and the proof inside a source block", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    const p = calls[0].prompt;
    for (const s of ["Plain and direct, first person", "Never say 'thrilled'", "No exclamation marks", "Most security dashboards measure the wrong thing", "Response time tells you more than alert counts"]) expect(p).toContain(s);
    expect(p.indexOf(QUOTE)).toBeGreaterThan(p.indexOf("<source_material"));
  });

  it("falls back to the company's voice in the first person when the person has none", async () => {
    const m = seed({ person: { voice: null } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain("Confident and calm");
    expect(calls[0].prompt).toMatch(/first person/i);
    expect(calls[0].prompt).toContain("No exclamation marks");
  });

  it("writes a person with too few posts for a voice from their own posts, inside a source block, before the company's tone", async () => {
    const m = seed({ person: { voice: null } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    const p = calls[0].prompt;
    expect(p).toContain(POST_TEXT);
    expect(p.indexOf(POST_TEXT)).toBeGreaterThan(p.indexOf("<source_material"));
    expect(p.indexOf(POST_TEXT)).toBeLessThan(p.indexOf("Confident and calm"));
    expect(p).toMatch(/their own posts/i);
  });

  it("treats a company page as supporting evidence for the person's view, never the subject", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toMatch(/supporting evidence/i);
    expect(calls[0].prompt).toMatch(/never [^\n]*about the page/i);
  });

  it("gives the writer the person's typed about and expertise even when they have a voice", async () => {
    const m = seed({ person: { about: "I rebuilt two incident desks and write about what broke.", expertise: "Incident response at scale" } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain("I rebuilt two incident desks and write about what broke.");
    expect(calls[0].prompt).toContain("Incident response at scale");
  });

  // Owner, 2 Dec 2026: drafts also learn from what the person's own posts show performs.
  describe("what performs in the person's posts", () => {
    const PERFORMANCE = {
      enough: true, posts: 60,
      statements: [
        { text: "Short posts (under 300 characters) get about 80% less engagement than usual.", posts: 9 },
        { text: "Carousels get about twice the usual engagement.", posts: 6 },
        { text: "Articles get about 87% less engagement than usual.", posts: 5 },
        { text: "Posts about Hiring get about 60% less engagement than usual.", posts: 7 },
      ],
    };
    const LONG_POST = post(
      "I stopped trusting alert counts.",
      [
        "For two years our incident desk reported how many alerts it closed each week, and every report looked like progress.",
        "Then a quiet Tuesday outage taught me that the busiest weeks were often the worst ones, because nobody could tell a real fire from noise.",
        "So we started timing every response from the first page to the fix, and we put that single number at the top of the weekly review.",
        "When we did it, we cut response time by 40 percent, and the arguments about which alerts mattered mostly stopped on their own.",
      ].join("\n\n"),
    );

    it("gives the writer and the check the format and length statements, with a rule never to state their figures, and no topic statement", async () => {
      const m = seed({ person: { performance: PERFORMANCE } });
      const { ask, calls } = fakeAsk([LONG_POST, PASS]);
      await drive(m, job(), deps(ask), calls);
      const write = calls[0].prompt;
      expect(write).toContain("Short posts (under 300 characters) get about 80% less engagement than usual.");
      expect(write).toContain("Carousels get about twice the usual engagement.");
      expect(write).not.toContain("Posts about Hiring");
      expect(write).toMatch(/never state[^\n]*figures?/i);
      expect(write).toMatch(/more than 300 characters/i);
      const check = calls.find((c) => c.feature === DRAFT_FEATURES.check)!.prompt;
      expect(check).toContain("Short posts (under 300 characters) get about 80% less engagement than usual.");
    });

    it("says nothing about performance when the person's posts are not enough to tell", async () => {
      const m = seed({ person: { performance: { ...PERFORMANCE, enough: false } } });
      const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
      await drive(m, job(), deps(ask), calls);
      for (const c of calls) expect(c.prompt).not.toMatch(/engagement than usual|performs/i);
    });

    it("rewrites once a post whose length the person's posts show does worse, without a model call to find it", async () => {
      const m = seed({ person: { performance: PERFORMANCE } });
      const { ask, calls } = fakeAsk([GOOD_POST, LONG_POST, PASS]);
      const outs = await drive(m, job(), deps(ask), calls);
      expect(outs.at(-1)).toMatchObject({ status: "done" });
      expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
      expect(calls[1].prompt).toMatch(/short post[^\n]*do(es)? worse/i);
      expect(calls[1].prompt).toMatch(/300 to 1,200 characters/);
      expect(String(piece(m).body)).toContain("quiet Tuesday outage");
    });

    it("leaves a post's length alone when no length statement says it does worse", async () => {
      const m = seed({ person: { performance: { ...PERFORMANCE, statements: PERFORMANCE.statements.slice(1) } } });
      const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
      await drive(m, job(), deps(ask), calls);
      expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    });

    it("tells an article's outline that the person's articles do worse than their posts", async () => {
      const m = seed({ person: { performance: PERFORMANCE }, piece: { kind: "article" } });
      const { ask, calls } = fakeAsk([outline(), sections(), PASS]);
      await drive(m, job(), deps(ask), calls);
      expect(calls[0].prompt).toContain("Articles get about 87% less engagement than usual.");
      expect(calls[0].prompt).toMatch(/title and (the )?opening claim/i);
    });
  });

  // Owner, 2 Dec 2026: a thin-history person (Neria, 4 posts) is written from their own provisional voice, never the company's.
  it("writes a person with a provisional voice from it and their own posts, never the company's voice", async () => {
    const provisional = {
      built_at: daysAgo(1), post_count: 3, provisional: true,
      platforms: { LinkedIn: { summary: "Provisional, from 3 posts and their profile: Short, plain, first person, ends with a question.", opening: "A plain claim", length: "Short", structure: "", emoji: "not shown yet", hashtags: "not shown yet", cta: "Asks a question", person: "I", formality: "Plain", phrases: [] } },
      examples: { LinkedIn: [{ text: POST_TEXT, date: "2026-11-10", link: null, format: "text" }] },
    };
    const m = seed({ person: { voice: provisional } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    const p = calls[0].prompt;
    expect(p).toContain("Short, plain, first person, ends with a question.");
    expect(p).toMatch(/provisional/i);
    expect(p).toMatch(/lower-confidence/i);
    expect(p).toContain(POST_TEXT);
    expect(p).toContain("No exclamation marks");
    expect(p).not.toContain("Confident and calm");
    expect(p).toMatch(/never [^\n]*invent/i);
  });

  it("gives the check only the draft, the proof and the used angles: never the plan's reasoning or this piece's own angle", async () => {
    const m = seed({ pieces: [{ id: "piece-2", person_id: "p2", client_id: "c1", kind: "post", status: "published", angle: "Sam's colleague angle", planned_for: "2026-11-20", created_at: daysAgo(20), hook: "x", body: "Something else entirely about hiring.", hashtags: [] }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    const check = calls.find((c) => c.feature === DRAFT_FEATURES.check)!.prompt;
    expect(check).not.toContain("PLAN_REASONING_SECRET");
    expect(check).not.toContain("Response time tells you more than alert counts");
    for (const s of ["I stopped trusting alert counts.", QUOTE, "Growing a team changes the job", "Sam's colleague angle"]) expect(check).toContain(s);
    // The write may know why now; the check never does.
    expect(calls[0].prompt).toContain("PLAN_REASONING_SECRET");
  });

  it("gives the writer and the check how the person's other drafts open, so the openings vary", async () => {
    const sibling = { id: "piece-2", person_id: "p1", client_id: "c1", kind: "post", status: "draft", angle: "Great leadership shows outside the org chart", planned_for: "2026-12-10", created_at: daysAgo(3), hook: "👊 Hot take: you can tell who's a great boss without ever reporting to them.", body: "Body.", hashtags: [] };
    const m = seed({ pieces: [sibling] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    const write = calls.find((c) => c.feature === DRAFT_FEATURES.post)!.prompt;
    const check = calls.find((c) => c.feature === DRAFT_FEATURES.check)!.prompt;
    for (const p of [write, check]) expect(p).toContain("Hot take: you can tell who's a great boss");
    expect(write).toMatch(/[Oo]pen this one differently/);
  });

  it("rewrites once a draft that copies the proof page, and saves the rewrite", async () => {
    const m = seed();
    const copied = post("I stopped trusting alert counts.", PAGE);
    const { ask, calls } = fakeAsk([copied, GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toMatch(/proof page/i);
    expect(piece(m).body).toBe(JSON.parse(GOOD_POST).body);
    expect((piece(m).check as Record<string, number>).overlap).toBeLessThanOrEqual(OVERLAP_LIMIT);
  });

  it("rewrites once a draft that repeats one of the person's posts or a colleague's piece, and never twice", async () => {
    const colleague = "Our hiring plan failed because we hired for the job we had instead of the job the team would need in a year from now.";
    const m = seed({ pieces: [{ id: "piece-2", person_id: "p2", client_id: "c1", kind: "post", status: "draft", angle: "x", body: colleague, hook: "", hashtags: [], created_at: daysAgo(3) }] });
    const { ask, calls } = fakeAsk([post("Hook", colleague), post("Hook", colleague), PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect((piece(m).check as Record<string, number>).overlap).toBeGreaterThan(OVERLAP_LIMIT);
    expect(piece(m).status).toBe("draft");
  });

  it("rewrites once a draft that lifts a line from the person's own posts, naming the line", async () => {
    const signature = "Housing is about more than buildings. It is about people, connection and community.";
    const m = seed({ posts: [{ id: "post-1", person_id: "p1", client_id: "c1", published_at: daysAgo(20), url: "https://linkedin.test/1", text: `A good week at Haley Park. ${signature}`, angle: "a", topic: "t" }] });
    const lifted = post("I stopped trusting alert counts.", `Timing each response told me more than any dashboard. When we did it, we cut response time by 40 percent. ${signature}`);
    const { ask, calls } = fakeAsk([lifted, GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toContain("housing is about more than buildings it is about people connection and community");
    expect(calls[1].prompt).toMatch(/one of Dana Levi's own posts/);
    expect(piece(m).body).toBe(JSON.parse(GOOD_POST).body);
  });

  it("tells the writer not to open on the time of year when nothing makes the piece timely", async () => {
    const m = seed({ piece: { why_now: null } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toMatch(/nothing makes this piece timely: never open on or mention the time of year, a holiday or the season/i);
    expect(calls[0].prompt).not.toContain("Why now:");
  });

  it("tells the writer never to retell the person's stories or reuse their lines unless the piece is built on that post", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toMatch(/never retell a story, event or example from these posts/i);
    expect(calls[0].prompt).toMatch(/never reuse their sentences, sign-offs or closing lines/i);
  });

  it("rewrites once a draft with a percentage no quote states, then saves it with the figure marked", async () => {
    const m = seed();
    const bad = post("I stopped trusting alert counts.", "Timing each response cut our response time by 73% in a quarter.");
    const { ask, calls } = fakeAsk([bad, bad, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toContain("73%");
    expect(piece(m).check).toMatchObject({ unbacked_figures: ["73%"] });
    expect(piece(m).status).toBe("draft");
  });

  it("fails the figure rule for an opinion piece with a percentage; years and small counts pass", async () => {
    const m = seed({ piece: { proof_kind: "opinion", proof_id: null } });
    const bad = post("Three lessons from 2026.", "Most teams waste 30% of their week on alerts. Here are 3 lessons from 2026.");
    const clean = post("Three lessons from 2026.", "Most teams waste their week on alerts. Here are 3 lessons from 2026.");
    const { ask, calls } = fakeAsk([bad, clean, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toMatch(/opinion/i);
    expect(piece(m)).toMatchObject({ proof_snapshot: null, check: { unbacked_figures: [] } });
  });

  it("backs figures with the person's own post when the piece rests on it", async () => {
    const m = seed({ piece: { proof_kind: "own_post", proof_id: null, own_post_id: "post-1" } });
    const { ask, calls } = fakeAsk([post("From 5 to 50.", "When we grew to 50 people, my job changed."), PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(piece(m).proof_snapshot).toMatchObject({ kind: "own_post", id: "post-1", url: "https://linkedin.test/1", facts: [{ quote: POST_TEXT }] });
  });

  it("sends the check the person's own posts, and rewrites a draft that retells one of them", async () => {
    const m = seed();
    const retells = JSON.stringify({ new_view: true, sounds_like: true, fresh: false, notes: ["Retells the moment from their own post"] });
    const { ask, calls } = fakeAsk([GOOD_POST, retells, GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.check, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toContain(POST_TEXT);
    expect(calls[2].prompt).toContain("Retells the moment from their own post");
    expect(piece(m)).toMatchObject({ status: "draft", check: { notes: [], rewritten: { check: true } } });
  });

  // 13 Dec 2026: since 1 Dec, 7 of the 18 drafts that failed the first check were saved still failing after their one rewrite
  // (a sentence copied from the proof, a claim the proof does not back, a banned contrast), and nobody sees those notes.
  // A draft that fails the second check now gets a second rewrite against those notes.
  it("rewrites twice a draft the check keeps failing, and saves it with the last notes when it still fails", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, fail("Repeats the team-growth post"), GOOD_POST, fail("Still repeats it"), GOOD_POST, fail("Repeats it a third time")]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([
      DRAFT_FEATURES.post, DRAFT_FEATURES.check, DRAFT_FEATURES.post, DRAFT_FEATURES.check, DRAFT_FEATURES.post, DRAFT_FEATURES.check,
    ]);
    expect(calls[2].prompt).toContain("Repeats the team-growth post");
    expect(calls[4].prompt).toContain("Still repeats it");
    expect(piece(m).check).toMatchObject({ new_view: false, notes: ["Repeats it a third time"], rewritten: { check: true }, check_rewrites: 2 });
    expect(piece(m).status).toBe("draft");
  });

  it("saves the second rewrite clean when it passes the third check", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, fail("Repeats the team-growth post"), GOOD_POST, fail("Still repeats it"), GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls).toHaveLength(6);
    expect(piece(m).check).toMatchObject({ new_view: true, sounds_like: true, notes: [], check_rewrites: 2 });
  });

  it("rewrites once a draft that passes the second check", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, fail("Repeats the team-growth post"), GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls).toHaveLength(4);
    expect(piece(m).check).toMatchObject({ notes: [], check_rewrites: 1 });
  });

  it("writes an article in two runs (outline, then sections) with SEO fields and inline proof links", async () => {
    const m = seed({ piece: { kind: "article" } });
    const { ask, calls } = fakeAsk([outline(), sections(), PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.article, DRAFT_FEATURES.article, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toContain("What changes when you time responses?");
    expect(calls[0].prompt).toMatch(/60/);
    expect(calls[0].prompt).toMatch(/160/);
    for (const o of outs) expect(o.payload).toMatchObject({ piece_id: "piece-1", person_id: "p1" });
    const p = piece(m);
    expect(p).toMatchObject({ status: "draft", title: "Why response time beats alert counts", seo_title: "Why response time beats alert counts" });
    expect(String(p.seo_description).length).toBeLessThanOrEqual(160);
    const secs = p.sections as Array<{ heading: string; body: string }>;
    expect(secs.map((s) => s.heading)).toEqual(["Why do alert counts mislead?", "What changes when you time responses?"]);
    expect(secs[1].body).toContain("](https://acme.test/case)");
    expect(secs[1].body).toContain("Pick the number that shows the work");
    expect(String(p.hook)).toMatch(/^Alert counts hide what matters\. Response time shows it\./);
    expect(m.rows("tl_piece_versions")[0]).toMatchObject({ title: "Why response time beats alert counts", sections: secs });
  });

  it("rewrites an article whose SEO title is over 60 characters", async () => {
    expect(LONG_SEO.length).toBeGreaterThan(60);
    const m = seed({ piece: { kind: "article" } });
    const { ask, calls } = fakeAsk([outline({ seo_title: LONG_SEO }), sections(), article({ seo_title: "One number over every dashboard" }), PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.article, DRAFT_FEATURES.article, DRAFT_FEATURES.article, DRAFT_FEATURES.check]);
    expect(calls[2].prompt).toMatch(/SEO title/);
    expect(piece(m).seo_title).toBe("One number over every dashboard");
  });

  it("never saves an SEO title over 60 or a description over 160, even when the rewrite misses", async () => {
    const m = seed({ piece: { kind: "article" } });
    const longDesc = "word ".repeat(50).trim();
    const { ask, calls } = fakeAsk([outline({ seo_title: LONG_SEO, seo_description: longDesc }), sections(), article({ seo_title: LONG_SEO, seo_description: longDesc }), PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(String(piece(m).seo_title).length).toBeLessThanOrEqual(60);
    expect(String(piece(m).seo_description).length).toBeLessThanOrEqual(160);
  });

  it("does not take a claim held by an open job", async () => {
    const m = seed({ piece: { status: "drafting", status_before_claim: "draft", claim_job_id: "job-other", claimed_at: daysAgo(0.01) }, jobs: [{ id: "job-other", kind: "tl_draft", client_id: "c1", status: "queued", payload: { piece_id: "piece-1" } }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs).toHaveLength(1);
    expect(outs[0]).toMatchObject({ status: "skipped", reason: "claimed", payload: { piece_id: "piece-1", person_id: "p1" } });
    expect(calls).toHaveLength(0);
    expect(piece(m)).toMatchObject({ claim_job_id: "job-other", status: "drafting" });
  });

  it("takes over a claim held by a failed job", async () => {
    const m = seed({ piece: { status: "drafting", status_before_claim: "idea", claim_job_id: "job-dead", claimed_at: daysAgo(1) }, jobs: [{ id: "job-dead", kind: "tl_draft", client_id: "c1", status: "failed", payload: { piece_id: "piece-1" } }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs.at(-1)).toMatchObject({ status: "done" });
    expect(piece(m)).toMatchObject({ status: "draft", claim_job_id: null });
  });

  it("New copy by staff on an approved piece saves a new version that waits for approval, the approved version kept (R25)", async () => {
    const m = seed({
      piece: { status: "approved", body: "Old body", hook: "Old hook", current_version_id: "v-old", approved_version_id: "v-old" },
      versions: [{ id: "v-old", piece_id: "piece-1", client_id: "c1", hook: "Old hook", body: "Old body", reason: "draft" }],
    });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs[0]).toMatchObject({ status: "queued" });
    const p = piece(m);
    expect(p).toMatchObject({ status: "waiting_approval", approved_version_id: "v-old", claim_job_id: null, status_before_claim: null });
    expect(p.current_version_id).not.toBe("v-old");
    expect(m.rows("tl_piece_versions").find((v) => v.id === p.current_version_id)).toMatchObject({ reason: "draft", hook: "I stopped trusting alert counts." });
  });

  it("New copy on a waiting piece waits again", async () => {
    const m = seed({ piece: { status: "waiting_approval", body: "Old body", current_version_id: "v-old" }, versions: [{ id: "v-old", piece_id: "piece-1", client_id: "c1" }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(piece(m)).toMatchObject({ status: "waiting_approval", approved_version_id: null });
  });

  it("New copy asked for by the linked person approves the new version at once", async () => {
    const m = seed({
      person: { user_id: "u-dana" },
      piece: { status: "approved", body: "Old body", current_version_id: "v-old", approved_version_id: "v-old" },
      versions: [{ id: "v-old", piece_id: "piece-1", client_id: "c1" }],
    });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job({ requested_by: "u-dana", requested_by_staff: false }), deps(ask), calls);
    const p = piece(m);
    expect(p).toMatchObject({ status: "approved", approved_by: "u-dana", approved_at: NOW.toISOString() });
    expect(p.approved_version_id).toBe(p.current_version_id);
    expect(p.current_version_id).not.toBe("v-old");
  });

  it("a link change during a redraft leaves the new version a draft", async () => {
    const m = seed({
      person: { user_id: "u-dana" },
      piece: { status: "approved", body: "Old body", current_version_id: "v-old", approved_version_id: "v-old" },
      versions: [{ id: "v-old", piece_id: "piece-1", client_id: "c1" }],
    });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const j = job({ requested_by: "u-dana", requested_by_staff: false });
    const first = await runTlDraft(m.db, j, deps(ask));
    expect(piece(m)).toMatchObject({ status: "drafting", status_before_claim: "approved" });
    // What person.link does to a piece being redrafted from approved.
    Object.assign(piece(m), { status_before_claim: "draft", approved_version_id: null, approved_by: null, approved_at: null });
    m.rows("tl_people")[0].user_id = "u-new";
    j.payload = first.payload ?? {};
    await drive(m, j, deps(ask), calls);
    expect(piece(m)).toMatchObject({ status: "draft", approved_version_id: null });
  });

  it("drafts on the schedule only with Auto-draft on; a button-started draft does not need it", async () => {
    const off = seed({ person: { auto_draft: false } });
    const a = fakeAsk([GOOD_POST, PASS]);
    const scheduled = job({ scheduled: true, requested_by: undefined, requested_by_staff: undefined });
    const outs = await drive(off, scheduled, deps(a.ask), a.calls);
    expect(outs).toEqual([expect.objectContaining({ status: "skipped", reason: "auto_draft_off" })]);
    expect(piece(off).status).toBe("idea");

    const button = seed({ person: { auto_draft: false } });
    const b = fakeAsk([GOOD_POST, PASS]);
    const done = await drive(button, job(), deps(b.ask), b.calls);
    expect(done.at(-1)).toMatchObject({ status: "done" });
  });

  it("drafts on the schedule only an idea, never a piece someone already drafted", async () => {
    const m = seed({ piece: { status: "draft", body: "A draft someone wrote", hook: "Hook" } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job({ scheduled: true, requested_by: undefined }), deps(ask), calls);
    expect(outs).toEqual([expect.objectContaining({ status: "skipped" })]);
    expect(calls).toHaveLength(0);
    expect(piece(m)).toMatchObject({ status: "draft", body: "A draft someone wrote", claim_job_id: null });
  });

  it("drafted_by is null for scheduled work", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job({ scheduled: true, requested_by: undefined, requested_by_staff: undefined }), deps(ask), calls);
    expect(piece(m)).toMatchObject({ status: "draft", drafted_by: null });
    expect(m.rows("tl_piece_versions")[0]).toMatchObject({ by: null });
  });

  it("finds the person from the piece when the payload names none, and keeps both ids", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const j = job();
    delete (j.payload as Record<string, unknown>).person_id;
    const outs = await drive(m, j, deps(ask), calls);
    for (const o of outs) expect(o.payload).toMatchObject({ piece_id: "piece-1", person_id: "p1" });
  });

  it("tries a failed call again while attempts remain, then fails and puts the piece back", async () => {
    const m = seed({ piece: { status: "approved", body: "Old body", current_version_id: "v-old", approved_version_id: "v-old" }, versions: [{ id: "v-old", piece_id: "piece-1", client_id: "c1" }] });
    const { ask, calls } = fakeAsk([new Error("overloaded")]);
    const j = job();
    const claimed = await runTlDraft(m.db, j, deps(ask));
    expect(claimed).toMatchObject({ status: "queued", resetAttempts: true });
    j.payload = claimed.payload!;
    const retry = await runTlDraft(m.db, j, deps(ask));
    expect(retry).toMatchObject({ status: "queued", payload: { piece_id: "piece-1", person_id: "p1", state: { stage: "write" } } });
    expect(retry.resetAttempts).toBeFalsy();
    expect(Date.parse(String(retry.available_at))).toBeGreaterThan(NOW.getTime());
    j.payload = retry.payload!;
    j.attempts = 3;
    const last = await runTlDraft(m.db, j, deps(ask));
    expect(last).toMatchObject({ status: "failed", payload: { piece_id: "piece-1", person_id: "p1" } });
    expect(calls).toHaveLength(2);
    expect(piece(m)).toMatchObject({ status: "approved", claim_job_id: null, status_before_claim: null, body: "Old body", current_version_id: "v-old" });
  });

  it("keeps the draft when a rules rewrite never finishes, and saves it with the figure and the unfinished rewrite marked", async () => {
    const m = seed();
    const bad = post("I stopped trusting alert counts.", "Timing each response cut our response time by 73% in a quarter.");
    const boom = new Error("overloaded");
    const { ask, calls } = fakeAsk([bad, boom, boom, boom, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs.at(-1)).toMatchObject({ status: "done" });
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(piece(m)).toMatchObject({ status: "draft", body: JSON.parse(bad).body, claim_job_id: null, check: { unbacked_figures: ["73%"], rewrite_unfinished: "rules" } });
    expect(m.rows("tl_piece_versions")).toHaveLength(1);
  });

  it("keeps the draft when a check rewrite never finishes, and saves it with the check's notes without checking it again", async () => {
    const m = seed();
    const boom = new Error("overloaded");
    const { ask, calls } = fakeAsk([GOOD_POST, fail("Repeats the team-growth post"), boom, boom, boom, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs.at(-1)).toMatchObject({ status: "done" });
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.check, DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.post]);
    expect(piece(m)).toMatchObject({ status: "draft", body: JSON.parse(GOOD_POST).body, check: { new_view: false, notes: ["Repeats the team-growth post"], rewrite_unfinished: "check" } });
  });

  it("New copy on a piece with an uploaded image keeps the image and queues no image job", async () => {
    const m = seed({ piece: { status: "draft", body: "Old body", hook: "Old hook", image_path: "c1/tl/piece-1-1.png", image_source: "uploaded" } });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs.at(-1)).toMatchObject({ status: "done", result: { image_queued: false } });
    expect(m.rows("scheduled_jobs").filter((r) => r.kind === "tl_image")).toHaveLength(0);
    expect(piece(m)).toMatchObject({ status: "draft", image_source: "uploaded", image_path: "c1/tl/piece-1-1.png" });
    expect(m.rows("tl_piece_versions")[0]).toMatchObject({ image_path: "c1/tl/piece-1-1.png", reason: "draft" });
  });

  it("never makes a design: a piece with none keeps none, and New copy keeps a generated design (owner, 3 Dec 2026: designs only by their button)", async () => {
    const none = seed({ piece: { image_source: "none" } });
    const a = fakeAsk([GOOD_POST, PASS]);
    await drive(none, job(), deps(a.ask), a.calls);
    expect(none.rows("scheduled_jobs").filter((r) => r.kind === "tl_image")).toHaveLength(0);
    expect(piece(none).image_source).toBe("none");

    const generated = seed({ piece: { status: "approved", image_path: "c1/tl/piece-1-2.png", image_source: "generated" } });
    const b = fakeAsk([GOOD_POST, PASS]);
    await drive(generated, job(), deps(b.ask), b.calls);
    expect(generated.rows("scheduled_jobs").filter((r) => r.kind === "tl_image")).toHaveLength(0);
    expect(piece(generated)).toMatchObject({ status: "waiting_approval", image_source: "generated", image_path: "c1/tl/piece-1-2.png" });
  });

  it("skips with the spend off and leaves the piece as it was", async () => {
    const m = seed();
    m.rows("app_settings")[0].value = "false";
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job(), deps(ask), calls);
    expect(outs).toEqual([expect.objectContaining({ status: "skipped", reason: "spend_off", payload: expect.objectContaining({ piece_id: "piece-1", person_id: "p1" }) })]);
    expect(piece(m)).toMatchObject({ status: "idea", claim_job_id: null });
  });

  it("stops when another job took the piece over between runs", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const j = job();
    const claimed = await runTlDraft(m.db, j, deps(ask));
    j.payload = claimed.payload!;
    Object.assign(piece(m), { claim_job_id: "job-new" });
    const next = await runTlDraft(m.db, j, deps(ask));
    expect(next).toMatchObject({ status: "skipped", reason: "claimed", payload: { piece_id: "piece-1", person_id: "p1" } });
    expect(calls).toHaveLength(0);
  });
});

// ── The writer and the check judge by one wording (8 Dec 2026, root cause) ──
// 15 of Jonathan Wolf's last 22 own-post drafts failed the first check and needed a paid rewrite; the 17 and 24 Dec drafts
// failed it twice. The writer and the check were given different rules: the writer might retell the post a piece rests on,
// the check said no; the writer was told only not to open with another draft's formula, the check flagged it anywhere;
// the writer had "never claim anything the material does not support", the check judged claims about the company strictly.
// And the check's rewrite was never told the word-for-word copy the code had already found.

describe("the writer and the check share one wording", () => {
  it("gives both the same rule for what may be stated as fact", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain(supportRule("Dana Levi"));
    expect(calls[1].prompt).toContain(supportRule("the person"));
    expect(calls[0].prompt).toContain(COMPANY_FACT_RULE);
    expect(calls[1].prompt).toContain(COMPANY_FACT_RULE);
  });

  it("tells the writer of a piece resting on the person's post to build on its point, never retell it or reuse its lines", async () => {
    const m = seed({ piece: { proof_kind: "own_post", proof_id: null, own_post_id: "post-1" } });
    const { ask, calls } = fakeAsk([post("From 5 to 50.", "When we grew to 50 people, my job changed."), PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain(ownPostRule("Dana Levi"));
    expect(calls[0].prompt).not.toMatch(/unless the piece rests on that post/);
    expect(calls[1].prompt).toContain(ownPostRule("the person"));
  });

  it("tells both never to reuse another draft's formula anywhere in the piece", async () => {
    const m = seed({ pieces: [{ id: "piece-3", person_id: "p1", client_id: "c1", kind: "post", status: "draft", angle: "y", hook: "A rendering can't tell you what a resident needs.", body: "x", hashtags: [], created_at: daysAgo(2) }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    for (const c of calls) expect(c.prompt).toContain(FORMULA_RULE);
  });

  it("tells both how to end, and never to close the way the person's other drafts close (13 Dec 2026)", async () => {
    const m = seed({ pieces: [{ id: "piece-3", person_id: "p1", client_id: "c1", kind: "post", status: "draft", angle: "y", hook: "Homes first.", body: "A view.\n\nBecause closing the gap means moving forward without falling back.", hashtags: [], created_at: daysAgo(2) }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    for (const c of calls) {
      expect(c.prompt).toContain(CLOSE_RULE);
      expect(c.prompt).toContain(CLOSINGS_RULE);
      expect(c.prompt).toContain("Because closing the gap means moving forward without falling back.");
    }
  });

  it("hands the check's rewrite the word-for-word copy the code found, with the check's notes", async () => {
    const signature = "the interns who come to Wendover and ask how they can contribute often grow into our best people";
    const m = seed({ posts: [{ id: "post-1", person_id: "p1", client_id: "c1", published_at: daysAgo(20), url: "https://linkedin.test/1", text: `Great talk. ${signature}.`, angle: "a", topic: "t" }] });
    const lifted = post("Start with residents.", `Time on site teaches what a pro forma cannot. ${signature}.`);
    const { ask, calls } = fakeAsk([lifted, lifted, fail("Copies their post"), GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[3].prompt).toContain("Copies their post");
    const asked = calls[3].prompt.slice(calls[3].prompt.indexOf("Rewrite it to fix these problems"));
    expect(asked).toMatch(/reuses wording word for word: "[^"]*often grow into our best people/);
    expect(piece(m).body).toBe(JSON.parse(GOOD_POST).body);
  });
});

// ── Measured style: the draft against the person's own posts (owner, 2 Dec 2026) ──

const PLAIN = (n: number) => Array.from({ length: 12 }, (_, i) => `Short line ${i} about response work ${n}.`).join("\n\n") + "\n\nWhat does your team time first?";
const plainPosts = Array.from({ length: 10 }, (_, n) => ({ id: `post-${n}`, person_id: "p1", client_id: "c1", published_at: daysAgo(20 + n), url: `https://linkedin.test/${n}`, text: PLAIN(n), angle: "a", topic: "t" }));

describe("the draft is measured against the person's own posts", () => {
  it("tells the writer the person's measured length, hedging and endings", async () => {
    const m = seed({ posts: plainPosts });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain("Measured from 10 of Dana Levi's own posts");
    expect(calls[0].prompt).toMatch(/states views plainly/);
  });

  it("sends a hedging draft back for a plain rewrite and saves the measurement", async () => {
    const m = seed({ posts: plainPosts });
    const hedging = post("Alert counts may not be the problem.", "It might be timing. It could be triage. Response time may tell you more, perhaps. When we timed it, we cut response time by 40 percent.");
    const { ask, calls } = fakeAsk([hedging, GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls.map((c) => c.feature)).toEqual([DRAFT_FEATURES.post, DRAFT_FEATURES.post, DRAFT_FEATURES.check]);
    expect(calls[1].prompt).toMatch(/It hedges 5 times/);
    expect(piece(m).check).toMatchObject({ rewritten: { rules: true }, style: { draft: { hedges: 0 }, person: { posts: 10 } } });
  });

  it("leaves a person with few posts to the profile alone", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).not.toContain("Measured from");
  });
});


// 8 Dec 2026: two of Jonathan Wolf's drafts carried an em dash; every other writer in the app forbids them.
describe("a draft never carries an em or en dash", () => {
  const D = "\u2014", N = "\u2013";
  it("the writer is told so", () => {
    const p = postPrompt({ name: "Jo", headline: null, role: null, company: null, voiceBlock: "", kind: "post", topic: "t", angle: "a", whyNow: null, proof: null });
    expect(p).toContain(NO_DASH_RULE);
  });
  it("a post comes back without them, its line breaks kept", () => {
    const d = parsePost(JSON.stringify({ hook: `Renters ${D} and that tells us where to build.`, body: `Line one ${D} and more.\n\nRents rose 3${N}5 percent.\n${D} Jo`, hashtags: [] }))!;
    expect(d.hook).toBe("Renters, and that tells us where to build.");
    expect(d.body).toBe("Line one, and more.\n\nRents rose 3 to 5 percent.\nJo");
  });
  it("an article and its plan come back without them", () => {
    const a = parseArticle(JSON.stringify({ title: `Time ${D} the real rent`, intro: `We measure rent ${D} wrongly.`, sections: [{ heading: `Why ${N} now?`, body: `Because ${D} time.` }] }))!;
    expect(JSON.stringify(a)).not.toMatch(/[\u2013\u2014]/);
    const o = parseOutline(JSON.stringify({ title: `A ${D} b`, claim: `C ${D} d.`, headings: [`E ${D} f?`] }))!;
    expect(JSON.stringify(o)).not.toMatch(/[\u2013\u2014]/);
  });
});

// 8 Dec 2026: Wendover drafts stated a May 2022 report and a Feb 2025 post as today's figures: the writer never saw a source's date.
describe("a source's figures carry its year when it is old", () => {
  const PROOF = [{ id: "pr-1", client_id: "c1", person_id: null, title: "Acme cuts response time", url: "https://acme.test/case", status: "read", removed_at: null, published_on: "2022-05-04", facts: [{ claim: "Response time fell 40%", quote: QUOTE }], page_text: PAGE }];
  it("tells the writer and the check when an old proof page was published, and to date its figures", async () => {
    const m = seed({ proof: PROOF });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    for (const c of calls.slice(0, 2)) {
      expect(c.prompt).toContain("Published May 2022");
      expect(c.prompt).toContain(DATED_RULE);
    }
    expect((piece(m).proof_snapshot as { published?: string }).published).toBe("2022-05-04");
  });
  it("dates an old post the piece rests on", async () => {
    const m = seed({ piece: { proof_kind: "own_post", proof_id: null, own_post_id: "post-1" }, posts: [{ id: "post-1", person_id: "p1", client_id: "c1", published_at: "2025-02-03T16:46:20.407Z", url: "https://linkedin.test/1", text: POST_TEXT, angle: "Growing a team changes the job", topic: "Hiring" }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain("Published February 2025");
    expect(calls[0].prompt).toContain(DATED_RULE);
  });
  it("leaves a recent source undated-by-rule", async () => {
    const m = seed({ proof: [{ ...PROOF[0], published_on: "2026-10-01" }] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[0].prompt).toContain("Published October 2026");
    expect(calls[0].prompt).not.toContain(DATED_RULE);
  });
});

// Frank, 2 Dec 2026: Wendover's company page features Jonathan. A page's piece resting on his post credits him by name and role.
describe("a company page's piece featuring one of its people", () => {
  it("writes and checks as the company, crediting the person whose post it rests on", async () => {
    const m = seed({
      person: { kind: "page", full_name: "Acme", headline: null, role: null },
      piece: { proof_kind: "own_post", proof_id: null, own_post_id: "sam-1" },
      posts: [{ id: "sam-1", person_id: "p2", client_id: "c1", published_at: daysAgo(40), url: "https://linkedin.test/sam-1", text: POST_TEXT, angle: "Growing a team changes the job", topic: "Hiring" }],
    });
    m.rows("tl_people").find((p) => p.id === "p2")!.role = "Head of Security";
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(piece(m).proof_snapshot).toMatchObject({ kind: "own_post", id: "sam-1", by: "Sam Cohen, Head of Security" });
    expect(calls[0].prompt).toMatch(/first person plural \("we"\)/);
    expect(calls[0].prompt).toContain(featureRule("Sam Cohen, Head of Security"));
    expect(calls.at(-1)!.prompt).toContain(featureRule("Sam Cohen, Head of Security"));
    expect(calls.at(-1)!.prompt).toMatch(/drafted for a company page/);
  });
});

// 8 Dec 2026: 36 of 44 posts failed the check on the first draft and 18 failed the code rules, but a piece kept only the
// final verdict, so no one could see why first drafts fail. A piece now keeps what its first draft failed on.
describe("a piece keeps what its first draft failed on", () => {
  it("keeps the rules problems and the check's notes after the rewrites fixed them", async () => {
    const m = seed({ piece: { proof_kind: "opinion", proof_id: null } });
    const bad = post("Three lessons from 2026.", "Most teams waste 30% of their week on alerts. Here are 3 lessons from 2026.");
    const clean = post("Three lessons from 2026.", "Most teams waste their week on alerts. Here are 3 lessons from 2026.");
    const retells = JSON.stringify({ new_view: true, sounds_like: true, fresh: false, notes: ["Retells the moment from their own post"] });
    const { ask, calls } = fakeAsk([bad, clean, retells, clean, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(piece(m).check).toMatchObject({
      notes: [],
      first_pass: { rules: [expect.stringMatching(/opinion piece/)], check: { new_view: true, sounds_like: true, fresh: false, notes: ["Retells the moment from their own post"] } },
    });
  });

  it("records a first draft that met the rules and passed the check", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(piece(m).check).toMatchObject({ first_pass: { rules: [], check: { new_view: true, sounds_like: true, notes: [] } } });
  });
});

// 8 Dec 2026: a plan's drafts all ran at once, so no writer saw how its sibling drafts open, and the check, run later,
// failed a draft for opening like a sibling saved in the meantime. A plan's pieces are now drafted one after another.
describe("a plan's drafts run one after another", () => {
  const sibling = (id: string, planned_for: string) => ({ ...piece(seed(), "piece-1"), id, planned_for, status: "idea" });

  it("queues the next piece when a scheduled draft finishes, carrying the rest", async () => {
    const m = seed({ pieces: [sibling("piece-2", "2026-12-10"), sibling("piece-3", "2026-12-15")] });
    const { ask, calls } = fakeAsk([GOOD_POST, PASS]);
    const outs = await drive(m, job({ scheduled: true, after: ["piece-2", "piece-3"] }), deps(ask), calls);
    expect(outs.at(-1)).toMatchObject({ status: "done" });
    const queued = m.rows("scheduled_jobs").filter((j) => j.kind === "tl_draft" && j.id !== "job-1");
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ client_id: "c1", available_at: NOW.toISOString() });
    expect(queued[0].payload).toEqual({ piece_id: "piece-2", person_id: "p1", requested_by: "u1", requested_by_staff: true, scheduled: true, after: ["piece-3"] });
  });

  it("keeps the chain going when a scheduled draft is skipped", async () => {
    const m = seed({ piece: { status: "draft", body: "A draft someone wrote", hook: "Hook" }, pieces: [sibling("piece-2", "2026-12-10")] });
    const { ask, calls } = fakeAsk([]);
    await drive(m, job({ scheduled: true, after: ["piece-2"] }), deps(ask), calls);
    const queued = m.rows("scheduled_jobs").filter((j) => j.kind === "tl_draft" && j.id !== "job-1");
    expect(queued.map((j) => (j.payload as Record<string, unknown>).piece_id)).toEqual(["piece-2"]);
  });

  it("queues nothing more when the spend or Auto-draft is off", async () => {
    const m = seed({ person: { auto_draft: false }, pieces: [sibling("piece-2", "2026-12-10")] });
    const { ask, calls } = fakeAsk([]);
    await drive(m, job({ scheduled: true, after: ["piece-2"] }), deps(ask), calls);
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_draft" && j.id !== "job-1")).toHaveLength(0);
  });
});

// 14 Dec 2026: a Moburst draft passed every check with "which is. kind of the whole point??". A small letter after a full
// stop is now a rules problem, unless the person writes that way.
describe("strayPeriods", () => {
  it("finds a small letter after a full stop", () => {
    expect(strayPeriods("Ship it, which is. kind of the whole point??")).toEqual(["is. kind"]);
    expect(strayPeriods("We moved fast. then we stopped.\nAnd later. we waited.")).toEqual(["fast. then", "later. we"]);
  });

  it("leaves short forms, ellipses, names, numbers and new sentences alone", () => {
    expect(strayPeriods("Teams, e.g. ours, and i.e. yours. Homes in the U.S. matter. Apple vs. others.")).toEqual([]);
    expect(strayPeriods("Wait... then it hit me. And iPhone users noticed. The price was $5.5 million. Done.")).toEqual([]);
    expect(strayPeriods("See https://example.com/a.b for more. It works.")).toEqual([]);
    expect(strayPeriods("Dr. smith and St. john, at 9 a.m. sharp.")).toEqual([]);
  });
});

describe("a stray full stop in a draft", () => {
  const slip = post("Small teams win.", "We cut the meeting, which is. kind of the whole point. Here is what changed.");
  const fixed = post("Small teams win.", "We cut the meeting, which is kind of the whole point. Here is what changed.");

  it("goes back for a rules rewrite naming the slip", async () => {
    const m = seed();
    const { ask, calls } = fakeAsk([slip, fixed, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls[1].prompt).toContain('"is. kind"');
    expect(piece(m).body).toContain("which is kind of");
    expect(piece(m).check).toMatchObject({ first_pass: { rules: [expect.stringMatching(/small letter after a full stop/)] } });
  });

  it("is left alone when the person writes that way in two or more posts", async () => {
    const own = (id: string, text: string) => ({ id, person_id: "p1", client_id: "c1", published_at: daysAgo(20), url: `https://linkedin.test/${id}`, text, angle: "a", topic: "t" });
    const m = seed({ posts: [own("o1", "honestly. no one reads the deck"), own("o2", "it shipped. finally. we celebrated")] });
    const { ask, calls } = fakeAsk([slip, PASS]);
    await drive(m, job(), deps(ask), calls);
    expect(calls).toHaveLength(2);
    expect(piece(m).check).toMatchObject({ first_pass: { rules: [] } });
  });
});
