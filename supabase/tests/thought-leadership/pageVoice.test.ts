// @vitest-environment node
// A company page writes as the company, in the first person plural ("we"): every voice path of the draft prompt (no
// voice, too few posts, a provisional voice) and the provisional voice prompt of learning say "we", never "I", and
// never tell the page to avoid the company's own voice.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import { runTlDraft } from "../../functions/thought-leadership-jobs/draft/draftJob.ts";
import { checkPrompt } from "../../functions/thought-leadership-jobs/draft/prompt.ts";
import { provisionalVoicePrompt } from "../../functions/thought-leadership-jobs/learn/prompts.ts";

const NOW = new Date("2026-12-08T09:00:00.000Z");
const job = () => ({
  id: "job-1", kind: "tl_draft", client_id: "c1", schedule_id: null, occurrence: null, priority: 45, stagger_seconds: 0, status: "running", phase: null, report_id: null,
  attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null, created_at: NOW.toISOString(), started_at: null, finished_at: null,
  payload: { piece_id: "piece-1", person_id: "pg", requested_by: "u1", requested_by_staff: true, state: { stage: "write" } },
}) as never;

const PROVISIONAL = {
  built_at: "2026-12-01T00:00:00.000Z", post_count: 2, provisional: true,
  platforms: { LinkedIn: { summary: "Provisional, from 2 posts and their profile: plain and direct." } }, examples: { LinkedIn: [] },
};

async function writerPrompt(kind: "page" | "person", voice: unknown, posts: string[] = []): Promise<string> {
  const m = memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
    tl_people: [{ id: "pg", client_id: "c1", kind, full_name: kind === "page" ? "Acme" : "Dana Levi", status: "ready", archived_at: null, auto_draft: true, voice, preferences: {}, topics: [] }],
    tl_person_posts: posts.map((text, i) => ({ id: `post-${i}`, person_id: "pg", client_id: "c1", text, published_at: `2026-11-0${i + 1}T10:00:00Z` })),
    tl_proof: [], tl_piece_versions: [],
    tl_pieces: [{
      id: "piece-1", person_id: "pg", client_id: "c1", kind: "post", status: "drafting", status_before_claim: "idea", planned_for: "2026-12-09", date_passed: false, topic: "Security",
      angle: "Response time beats alert counts", why_now: null, proof_kind: "opinion", proof_id: null, own_post_id: null, proof_snapshot: null, body: null, image_path: null,
      image_source: null, claim_job_id: "job-1", created_at: "2026-12-01T00:00:00Z",
    }],
    scheduled_jobs: [{ id: "job-1", kind: "tl_draft", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "pg" } }],
  });
  const prompts: string[] = [];
  const ask = async (_c: unknown, body: Record<string, unknown>) => {
    prompts.push(String((body.messages as Array<{ content: unknown }>)[0].content));
    return { text: JSON.stringify({ hook: "We time every response.", body: "It tells us more than any dashboard.", hashtags: [] }), stopReason: "end_turn", raw: null };
  };
  const company = { brand: "Acme", preferences: [], social: null, briefTone: "Calm", notes: undefined };
  await runTlDraft(m.db, job(), { now: () => NOW, ask: ask as never, loadVoice: async () => company as never });
  expect(prompts).toHaveLength(1);
  return prompts[0];
}

describe("company page draft prompt", () => {
  it.each([
    ["no voice and no posts", null, []],
    ["no voice and a few posts", null, ["We shipped the new console this week and it is faster.", "Our team reads every alert."]],
    ["a provisional voice", PROVISIONAL, ["We shipped the new console this week and it is faster."]],
  ] as const)("says 'we' and never 'I' for a page with %s", async (_name, voice, posts) => {
    const prompt = await writerPrompt("page", voice, [...posts]);
    expect(prompt).toContain('plural ("we")');
    expect(prompt).not.toContain('first person ("I")');
    // the page IS the company: it is never told to write as someone other than the company
    expect(prompt).not.toMatch(/never as Acme/i);
    expect(prompt).not.toMatch(/never borrow a company/i);
  });

  it("still tells a person to write as themselves in the first person", async () => {
    const prompt = await writerPrompt("person", null, ["I stopped trusting alert counts."]);
    expect(prompt).toContain('in the first person ("I")');
  });
});

describe("provisional voice prompt", () => {
  const input = { name: "Acme", headline: "Security", role: null, expertise: null, about: "We build security tooling for growing teams, from alert triage to response.", topics: ["Zero trust"], posts: [] };

  it("asks for how a company page writes as 'we'", () => {
    const prompt = provisionalVoicePrompt(input, true)!;
    expect(prompt).toContain('first person plural ("we")');
  });

  it("is unchanged for a person", () => {
    expect(provisionalVoicePrompt(input)).not.toContain('("we")');
  });
});

describe("company page check prompt", () => {
  const draft = { kind: "post", hook: "We time every response.", body: "It tells us more than any dashboard.", hashtags: [] } as never;
  const proof = { kind: "own_post", id: "x", title: "Our post", url: null, facts: [], taken_at: "2026-12-01", published: null } as never;

  it("speaks of the company's posts, never the person's", () => {
    const prompt = checkPrompt(draft, proof, [], [], ["We shipped the console."], [], { page: true });
    expect(prompt).toContain("rests on one of the company's posts");
    expect(prompt).not.toContain("the person");
  });
});
