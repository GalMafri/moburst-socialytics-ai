// tl_draft: claim, write, rules, check, rewrite, save; one model call per run (spec 8.6).

import { costCtx } from "../../_shared/paid/index.ts";
import type { AnthropicResult } from "../../_shared/anthropic.ts";
import { answerText, replySample, roomFor } from "../../_shared/anthropicReply.ts";
import { COPY_MODEL, loadClientVoice } from "../../_shared/voice/load.ts";
import { type ClientVoice, type Preference, type SocialVoice, voicePromptBlock } from "../../_shared/voice/voice.ts";
import type { JobOutcome, ScheduledJob } from "../../_shared/scheduled-jobs/types.ts";
import { claim, queueJob, stillRunnable } from "../jobs.ts";
import { carried, must } from "../util.ts";
import type { Ask } from "../learn/learnJob.ts";
import { PLATFORM } from "../learn/prompts.ts";
import { type AnglePiece, usedAngles } from "../plan/prompt.ts";
import { articleMarkdown } from "../common.ts";
import { liftedRuns, maxOverlapOf, OVERLAP_LIMIT, strayPeriods, unbackedFigures } from "./checks.ts";
import { measureStyle, readStyle, type Style, styleBlock, styleProblems } from "./style.ts";
import {
  type ArticleOutline, type CheckVerdict, checkPassed, checkPrompt, type Draft, draftText, fit, lengthProblem, outlinePrompt, ownPostsBlock, parseArticle, parseCheck, parseOutline,
  otherClosings, otherOpenings, parsePost, parseSections, postPrompt, type ProofFact, type ProofSnapshot, rewritePrompt, SEO_DESCRIPTION_MAX, SEO_TITLE_MAX, sectionsPrompt, type WriteInput,
} from "./prompt.ts";
import { performanceStatements } from "../learn/performance.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const DRAFT_FEATURES = { post: "tl.draft", article: "tl.article", check: "tl.check" } as const;
export const RETRY_MINUTES = 5;
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled", "after"] as const;
const ANSWER = { post: 1500, outline: 1500, sections: 5000, articleRewrite: 6000, check: 800 } as const;
const RELEASE_ON = new Set(["spend_off", "switch_off", "auto_draft_off"]);
// 13 Dec 2026: one check rewrite left 7 of 18 failing drafts still failing when saved (copied proof lines, claims the proof does
// not back, banned contrasts). A draft that fails the check again gets a second rewrite against the new notes.
export const CHECK_REWRITES = 2;
const checkRewrites = (s: TlDraftState): number => s.check_rewrites ?? (s.check_rewritten ? 1 : 0);

type Stage = "claim" | "write" | "rules" | "rewrite" | "check" | "save";

export interface TlDraftState {
  stage: Stage;
  part?: "outline" | "sections";
  outline?: ArticleOutline;
  draft?: Draft;
  snapshot?: ProofSnapshot | null;
  rewrite?: { for: "rules" | "check"; problems: string[] };
  rules_rewritten?: boolean;
  check_rewritten?: boolean;
  /** How many check rewrites ran; a state saved before 13 Dec 2026 has only check_rewritten. */
  check_rewrites?: number;
  rewrite_unfinished?: { for: "rules" | "check"; reason: string };
  verdict?: CheckVerdict;
  /** What the first draft failed on, kept after the rewrites: the code rules' problems and the check's first verdict. */
  first?: { rules?: string[]; check?: CheckVerdict };
}

export interface TlDraftDeps {
  now(): Date;
  ask: Ask;
  loadVoice?: (db: Db, clientId: string, now: Date) => Promise<ClientVoice>;
}

interface PieceRow {
  id: string; person_id: string; client_id: string; kind: "post" | "article"; status: string; status_before_claim: string | null; planned_for: string | null; created_at: string | null;
  topic: string | null; angle: string | null; why_now: string | null; proof_kind: string | null; proof_id: string | null; own_post_id: string | null; proof_snapshot: ProofSnapshot | null;
  body: string | null; image_path: string | null; image_source: string | null; claim_job_id: string | null;
}

interface PersonRow {
  id: string; client_id: string; full_name: string | null; headline: string | null; role: string | null; expertise: string | null; about: string | null;
  voice: (Partial<SocialVoice> & { corrections?: unknown; provisional?: boolean }) | null; preferences: unknown; performance: unknown; kind?: string | null;
}

const PIECE_COLUMNS = "id, person_id, client_id, kind, status, status_before_claim, planned_for, created_at, topic, angle, why_now, proof_kind, proof_id, own_post_id, proof_snapshot, body, image_path, image_source, claim_job_id";
// A generated image is made from the piece's words, so every draft (New copy too) makes a new one to match them.
// Only a picture the person uploaded is kept as it is.
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

class NoAnswer extends Error {}

async function readPiece(db: Db, id: string): Promise<PieceRow | null> {
  return must(await db.from("tl_pieces").select(PIECE_COLUMNS).eq("id", id).maybeSingle(), "read the piece") as PieceRow | null;
}

async function release(db: Db, piece: PieceRow, jobId: string, now: Date): Promise<void> {
  const back = piece.status_before_claim && piece.status_before_claim !== "drafting" ? piece.status_before_claim : str(piece.body) ? "draft" : "idea";
  must(
    await db.from("tl_pieces").update({ status: back, status_before_claim: null, claim_job_id: null, claimed_at: null, updated_at: now.toISOString() })
      .eq("id", piece.id).eq("claim_job_id", jobId).eq("status", "drafting"),
    "give the piece back",
  );
}

/**
 * A plan's drafts run one after another (8 Dec 2026): run at once, no writer saw how its sibling drafts open, and the check,
 * run later, failed a draft for opening like a sibling saved in the meantime. A scheduled draft carries the plan's pieces
 * still to draft (`after`); when it ends, however it ends, it queues the next, unless drafting was switched off.
 */
export async function runTlDraft(db: Db, job: ScheduledJob, deps: TlDraftDeps): Promise<JobOutcome> {
  let out: JobOutcome;
  try {
    out = await runDraft(db, job, deps);
  } catch (e) {
    // A draft that throws on its last attempt is over: the rest of the plan's pieces are not lost with it.
    if (job.attempts >= job.max_attempts) await draftNext(db, job, { status: "failed" }, deps.now());
    throw e;
  }
  await draftNext(db, job, out, deps.now());
  return out;
}

async function draftNext(db: Db, job: ScheduledJob, out: JobOutcome, now: Date): Promise<void> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  if (out.status === "queued" || payload.scheduled !== true || RELEASE_ON.has(String(out.reason ?? ""))) return;
  const after = (Array.isArray(payload.after) ? payload.after : []).filter((x): x is string => typeof x === "string" && x !== "");
  if (!after.length) return;
  const by: Record<string, unknown> = {};
  for (const k of ["requested_by", "requested_by_staff"] as const) if (payload[k] !== undefined) by[k] = payload[k];
  const person = str(payload.person_id) ?? str((out.payload as Record<string, unknown> | undefined)?.person_id);
  // A piece that already has a draft job of its own (someone pressed Draft on it) is being drafted: the chain goes on
  // to the next piece after it, carrying what is left.
  for (let i = 0; i < after.length; i++) {
    const next = after[i];
    try {
      const queued = await queueJob(db, "tl_draft", job.client_id, { piece_id: next, ...(person ? { person_id: person } : {}), ...by, scheduled: true, after: after.slice(i + 1) }, now);
      if (queued.queued) return;
    } catch (e) {
      console.warn(`[thought-leadership] could not queue the next draft (${next}): ${(e as Error).message}`);
      return;
    }
  }
}

async function runDraft(db: Db, job: ScheduledJob, deps: TlDraftDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload, CARRIED);
  const now = deps.now();
  const pieceId = str(payload.piece_id);
  if (!pieceId) return { status: "failed", reason: "The job names no piece.", payload: base };
  const state: TlDraftState = (payload.state as TlDraftState | null) ?? { stage: "claim" };
  const scheduled = payload.scheduled === true;

  const stop = await stillRunnable(db, job, { autoDraft: scheduled });
  const piece = await readPiece(db, pieceId);
  const ids = { piece_id: pieceId, person_id: str(payload.person_id) ?? piece?.person_id ?? null };
  const end: End = (status, reason, extra = {}) => ({ status, reason, ...extra, payload: { ...base, ...ids, state: null } });
  if (stop) {
    if (piece && RELEASE_ON.has(stop)) await release(db, piece, job.id, now);
    return end("skipped", stop);
  }
  if (!piece) return end("skipped", "archived");
  const next = (s: TlDraftState): JobOutcome => ({ status: "queued", reason: `Drafting: ${s.stage}${s.part ? ` (${s.part})` : ""} next.`, available_at: now.toISOString(), resetAttempts: true, payload: { ...base, ...ids, state: s } });

  if (state.stage === "claim") {
    if (scheduled && piece.status !== "idea" && piece.claim_job_id !== job.id) return end("skipped", "not_an_idea");
    if (!(await claim(db, pieceId, job.id, now))) {
      const after = await readPiece(db, pieceId);
      return end("skipped", after?.claim_job_id && after.claim_job_id !== job.id ? "claimed" : "not_draftable");
    }
    return next(piece.kind === "article" ? { stage: "write", part: "outline" } : { stage: "write" });
  }
  if (piece.claim_job_id !== job.id) return end("skipped", "claimed");

  try {
    const ctx = new Context(db, deps, job, piece, now);
    switch (state.stage) {
      case "write": return next(await ctx.write(state));
      case "rules": return next(await ctx.rules(state));
      case "rewrite": return next(await ctx.rewrite(state));
      case "check": return next(await ctx.check(state));
      case "save": return await ctx.save(state, end);
      default: return end("failed", `Unknown drafting stage ${String(state.stage)}.`);
    }
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
    const reason = `The draft stopped at ${state.stage}: ${e.message}`;
    if (job.attempts < job.max_attempts) return { status: "queued", reason, available_at: later(now, RETRY_MINUTES), payload: { ...base, ...ids, state } };
    if (state.stage === "rewrite" && state.draft && state.rewrite) return next(rewriteGaveUp(state, reason));
    await release(db, piece, job.id, now);
    console.warn(`[thought-leadership] draft of ${pieceId} failed: ${reason}`);
    return end("failed", reason);
  }
}

function rewriteGaveUp(state: TlDraftState, reason: string): TlDraftState {
  const { rewrite, ...rest } = state;
  const unfinished = { for: rewrite!.for, reason: reason.slice(0, 300) };
  return rewrite!.for === "rules"
    ? { ...rest, stage: "rules", rules_rewritten: true, rewrite_unfinished: unfinished }
    : { ...rest, stage: "save", check_rewritten: true, check_rewrites: checkRewrites(state) + 1, rewrite_unfinished: unfinished };
}

type End = (status: "skipped" | "failed" | "done", reason: string, extra?: Partial<JobOutcome>) => JobOutcome;

interface Evaluation { problems: string[]; overlap: number; overlapWith: string | null; unbacked: string[] }

const isList = (v: unknown): v is unknown[] => Array.isArray(v);

function preferencesOf(v: unknown): Preference[] {
  const items = v && typeof v === "object" && !Array.isArray(v) ? (v as { items?: unknown }).items : null;
  return (isList(items) ? items : []).filter((p): p is Preference => !!p && typeof (p as Preference).pattern_description === "string" && !!(p as Preference).pattern_description.trim());
}

function correctionLines(v: unknown): string[] {
  const one = (x: unknown): string => {
    if (typeof x === "string") return x.trim();
    if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      for (const k of ["text", "note", "description", "correction", "after", "value"]) if (typeof o[k] === "string" && (o[k] as string).trim()) return (o[k] as string).trim();
    }
    return "";
  };
  if (isList(v)) return v.map(one).filter(Boolean).slice(0, 20);
  if (v && typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, x]) => (one(x) ? `${k}: ${one(x)}` : "")).filter(Boolean).slice(0, 20);
  return one(v) ? [one(v)] : [];
}

function ownVoice(v: PersonRow["voice"]): SocialVoice | null {
  if (!v || typeof v !== "object") return null;
  const platforms = v.platforms && typeof v.platforms === "object" ? v.platforms : {};
  if (!Object.keys(platforms).length && !v.overall) return null;
  return { built_at: String(v.built_at ?? ""), post_count: Number(v.post_count ?? 0), platforms, examples: v.examples ?? {}, ...(v.overall ? { overall: v.overall } : {}) };
}

const factsOf = (v: unknown): ProofFact[] =>
  (isList(v) ? v : []).flatMap((f) => {
    const claim = typeof (f as ProofFact | null)?.claim === "string" ? (f as ProofFact).claim.trim() : "";
    const quote = typeof (f as ProofFact | null)?.quote === "string" ? (f as ProofFact).quote.trim() : "";
    return quote ? [{ claim, quote }] : [];
  });

class Context {
  private person: PersonRow | null = null;
  constructor(private db: Db, private deps: TlDraftDeps, private job: ScheduledJob, private piece: PieceRow, private now: Date) {}

  private async loadPerson(): Promise<PersonRow> {
    if (this.person) return this.person;
    const p = must(await this.db.from("tl_people").select("id, client_id, kind, full_name, headline, role, expertise, about, voice, preferences, performance").eq("id", this.piece.person_id).maybeSingle(), "read the person") as PersonRow | null;
    if (!p) throw new Error("Could not read the person.");
    return (this.person = p);
  }

  private async call(feature: string, prompt: string, answer: number): Promise<string> {
    let reply: AnthropicResult;
    try {
      reply = await this.deps.ask(costCtx({ clientId: this.job.client_id, feature, actor: "schedule", executionId: this.job.id }), {
        model: COPY_MODEL, max_tokens: roomFor(answer), messages: [{ role: "user", content: prompt }],
      });
    } catch (e) {
      throw new NoAnswer(`the call failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    }
    const text = answerText(reply);
    if (!text.trim()) throw new NoAnswer(replySample(reply) || "the reply was empty");
    return text;
  }

  private feature(): string {
    return this.piece.kind === "article" ? DRAFT_FEATURES.article : DRAFT_FEATURES.post;
  }

  private performance(person: PersonRow): string[] {
    return performanceStatements(person.performance).map((s) => s.text);
  }

  private async ownPosts(person: PersonRow, name: string): Promise<string> {
    const posts = (must(await this.db.from("tl_person_posts").select("text, published_at").eq("person_id", person.id), "read the posts") ?? []) as
      Array<{ text: string | null; published_at: string | null }>;
    return ownPostsBlock(name, posts.filter((p) => p.text?.trim()).sort((a, b) => String(b.published_at ?? "").localeCompare(String(a.published_at ?? ""))).map((p) => p.text!));
  }

  private async voiceBlock(person: PersonRow): Promise<string> {
    // A company page writes as the company ("we"): its voice is the company's own, never something to keep apart from it.
    const page = person.kind === "page";
    const name = person.full_name?.trim() || (page ? "the company" : "the person");
    const preferences = preferencesOf(person.preferences);
    const corrections = correctionLines(person.voice?.corrections);
    const own = ownVoice(person.voice);
    let block: string;
    if (own && person.voice?.provisional === true) {
      // A thin history (learn's provisional voice): their own, lower-confidence voice and the posts it came from, never the company's.
      block = [
        page
          ? `${name}'s voice below is provisional: learned from only ${own.post_count} post${own.post_count === 1 ? "" : "s"} and its profile, so it is lower-confidence. Write as ${name}, the company, in the first person plural ("we"), from it and from its own posts. Where it says "not shown yet", write plainly, as a company would speak to peers; never invent anything about ${name}.`
          : `${name}'s voice below is provisional: learned from only ${own.post_count} post${own.post_count === 1 ? "" : "s"} and their profile, so it is lower-confidence. Write as ${name}, in the first person ("I"), from it and from their own posts. Where it says "not shown yet", write plainly, as ${name} would speak to peers; never borrow a company's voice and never invent anything about ${name}.`,
        await this.ownPosts(person, name),
        voicePromptBlock({ brand: name, preferences, social: own, briefTone: null }, { platforms: [PLATFORM] }),
      ].filter(Boolean).join("\n\n");
    } else if (own) {
      block = voicePromptBlock({ brand: name, preferences, social: own, briefTone: null }, { platforms: [PLATFORM] });
    } else {
      // No voice at all (nothing written to learn from, or not learned since provisional voices began): the posts they
      // have lead, the company's voice only fills in the tone.
      const company = await (this.deps.loadVoice ?? loadClientVoice)(this.db, this.job.client_id, this.now);
      const sample = await this.ownPosts(person, name);
      const brand = company.brand || "the company";
      block = [
        page
          ? sample
            ? `${name} has too few posts for a full voice profile. Write as ${name}, the company, in the first person plural ("we"), from how it writes in its own posts below. Borrow the company's tone below only for what its posts do not show.`
            : `${name} has no posts to learn a voice from. Write as ${name}, the company, in the first person plural ("we"), in the tone of the company's voice below.`
          : sample
            ? `${name} has too few posts for a full voice profile. Write as ${name}, in the first person ("I"), from how they write in their own posts below, never as ${brand}. Borrow the company's tone below only for what their posts do not show.`
            : `${name} has no posts to learn a voice from. Write as ${name}, in the first person ("I"), never as ${brand}; borrow the tone of the company's voice below.`,
        sample,
        voicePromptBlock({ ...company, preferences: [...preferences, ...company.preferences] }, { platforms: [PLATFORM] }),
      ].filter(Boolean).join("\n\n");
    }
    // Measured habits come after the profile, so numbers from their real posts settle what words like "typically" leave open.
    const measured = this.piece.kind === "post" ? styleBlock(name, await this.style(person)) : "";
    if (measured) block = `${block}\n\n${measured}`;
    return corrections.length ? `${block}\n\nCorrections people made to how ${name} writes (always follow these):\n${corrections.map((c) => `- ${c}`).join("\n")}` : block;
  }

  private styleMeasured?: Promise<Style | null>;

  /** How the person writes, measured from their own posts once per run. */
  private style(person: PersonRow): Promise<Style | null> {
    this.styleMeasured ??= (async () => {
      const posts = (must(await this.db.from("tl_person_posts").select("text").eq("person_id", person.id), "read the posts") ?? []) as Array<{ text: string | null }>;
      return measureStyle(posts.map((p) => p.text ?? ""));
    })();
    return this.styleMeasured;
  }

  private async input(snapshot: ProofSnapshot | null): Promise<WriteInput> {
    const person = await this.loadPerson();
    const client = must(await this.db.from("clients").select("name").eq("id", this.job.client_id).maybeSingle(), "read the client") as { name: string | null } | null;
    return {
      name: person.full_name, headline: person.headline, role: person.role, expertise: person.expertise, about: person.about, company: client?.name ?? null,
      voiceBlock: await this.voiceBlock(person),
      kind: this.piece.kind, topic: this.piece.topic, angle: this.piece.angle, whyNow: this.piece.why_now, proof: snapshot,
      performance: this.performance(person),
      openings: await this.openings(person.id),
      closings: await this.closings(person.id),
      page: person.kind === "page",
    };
  }

  private others?: Promise<Array<{ id: string; person_id: string; status: string; hook: string | null; body: string | null; created_at: string | null }>>;

  /** The person's other pieces, read once per run for their openings and closings. */
  private otherPieces(personId: string) {
    this.others ??= (async () => (must(await this.db.from("tl_pieces").select("id, person_id, status, hook, body, created_at").eq("person_id", personId), "read the person's pieces") ?? []) as
      Array<{ id: string; person_id: string; status: string; hook: string | null; body: string | null; created_at: string | null }>)();
    return this.others;
  }

  /** How the person's other pieces open (TL02, 8 Dec 2026), so this one opens differently. */
  private async openings(personId: string): Promise<string[]> {
    return otherOpenings(await this.otherPieces(personId), this.piece.id, personId);
  }

  /** How the person's other pieces close (13 Dec 2026), so this one closes differently. */
  private async closings(personId: string): Promise<string[]> {
    return otherClosings(await this.otherPieces(personId), this.piece.id, personId);
  }

  /** Who wrote a post a company page's piece features: "Name, Role". */
  private async author(personId: string): Promise<string | null> {
    const row = must(await this.db.from("tl_people").select("full_name, role").eq("id", personId).eq("client_id", this.piece.client_id).maybeSingle(), "read the post's author") as
      { full_name: string | null; role: string | null } | null;
    const name = row?.full_name?.trim();
    return name ? [name, row?.role?.trim()].filter(Boolean).join(", ") : null;
  }

  private async snapshot(): Promise<ProofSnapshot | null> {
    const p = this.piece;
    const at = this.now.toISOString();
    const kept = p.proof_snapshot && p.proof_snapshot.kind === (p.proof_kind === "own_post" ? "own_post" : "proof") ? p.proof_snapshot : null;
    if (p.proof_kind === "proof" && p.proof_id) {
      const row = must(await this.db.from("tl_proof").select("id, title, url, status, removed_at, facts, published_on").eq("id", p.proof_id).eq("client_id", p.client_id).maybeSingle(), "read the proof") as
        { id: string; title: string | null; url: string | null; status: string; removed_at: string | null; facts: unknown; published_on?: string | null } | null;
      const facts = factsOf(row?.facts);
      if (row && row.status === "read" && !row.removed_at && facts.length) return { kind: "proof", id: row.id, title: row.title?.trim() || row.url || "Untitled page", url: row.url, facts, taken_at: at, published: row.published_on ?? null };
      return kept;
    }
    if (p.proof_kind === "own_post" && p.own_post_id) {
      const row = must(await this.db.from("tl_person_posts").select("id, person_id, text, url, angle, published_at").eq("id", p.own_post_id).eq("client_id", p.client_id).maybeSingle(), "read the post") as
        { id: string; person_id?: string | null; text: string | null; url: string | null; angle: string | null; published_at?: string | null } | null;
      const text = row?.text?.trim() ?? "";
      if (row && text) {
        const title = row.angle?.trim() || text.replace(/\s+/g, " ").slice(0, 120);
        const by = row.person_id && row.person_id !== p.person_id ? await this.author(row.person_id) : null;
        return { kind: "own_post", id: row.id, title, url: row.url, facts: [{ claim: row.angle?.trim() ?? "", quote: text.slice(0, 3000) }], taken_at: at, published: row.published_at ?? null, ...(by ? { by } : {}) };
      }
      return kept;
    }
    return null;
  }

  async write(state: TlDraftState): Promise<TlDraftState> {
    const snapshot = state.part === "sections" ? state.snapshot ?? null : await this.snapshot();
    const input = await this.input(snapshot);
    if (this.piece.kind === "post") {
      const draft = parsePost(await this.call(DRAFT_FEATURES.post, postPrompt(input), ANSWER.post));
      if (!draft) throw new NoAnswer("the post could not be read");
      return { stage: "rules", draft, snapshot };
    }
    if (state.part !== "sections") {
      const outline = parseOutline(await this.call(DRAFT_FEATURES.article, outlinePrompt(input), ANSWER.outline));
      if (!outline) throw new NoAnswer("the outline could not be read");
      return { stage: "write", part: "sections", outline, snapshot };
    }
    if (!state.outline) throw new NoAnswer("the outline was lost");
    const draft = parseSections(await this.call(DRAFT_FEATURES.article, sectionsPrompt(input, state.outline), ANSWER.sections), state.outline);
    if (!draft) throw new NoAnswer("the sections could not be read");
    return { stage: "rules", draft, snapshot };
  }

  private async evaluate(draft: Draft, snapshot: ProofSnapshot | null): Promise<Evaluation> {
    const person = await this.loadPerson();
    const name = person.full_name?.trim() || "the person";
    const docs: Array<{ label: string; text: string }> = [];
    const posts = (must(await this.db.from("tl_person_posts").select("text").eq("person_id", person.id), "read the posts") ?? []) as Array<{ text: string | null }>;
    for (const p of posts) if (p.text?.trim()) docs.push({ label: `one of ${name}'s own posts`, text: p.text });
    const pieces = (must(await this.db.from("tl_pieces").select("id, status, title, hook, body, sections").eq("client_id", this.piece.client_id), "read the company's pieces") ?? []) as
      Array<{ id: string; status: string; title: string | null; hook: string | null; body: string | null; sections: unknown }>;
    for (const p of pieces) {
      if (p.id === this.piece.id || p.status === "discarded") continue;
      const secs = isList(p.sections) ? p.sections.map((s) => `${(s as { heading?: string })?.heading ?? ""}\n${(s as { body?: string })?.body ?? ""}`) : [];
      const text = [p.title, p.hook, p.body, ...secs].filter((x) => typeof x === "string" && x.trim()).join("\n");
      if (text.trim()) docs.push({ label: "an earlier piece at the company", text });
    }
    if (this.piece.proof_kind === "proof" && this.piece.proof_id) {
      const page = must(await this.db.from("tl_proof").select("page_text").eq("id", this.piece.proof_id).eq("client_id", this.piece.client_id).maybeSingle(), "read the proof page") as { page_text: string | null } | null;
      if (page?.page_text?.trim()) docs.push({ label: "the proof page", text: page.page_text });
    }
    const text = draftText(draft);
    const { score, index } = maxOverlapOf(text, docs.map((d) => d.text));
    const unbacked = unbackedFigures(text, (snapshot?.facts ?? []).map((f) => f.quote));
    const problems: string[] = [];
    if (score > OVERLAP_LIMIT) problems.push(`It repeats ${docs[index].label} too closely (${Math.round(score * 100)}% of its five-word runs). Say it in new words, keeping the view.`);
    // A lifted line from their posts or another piece, however short a part of the draft (the proof page may be quoted).
    const lifted = docs.filter((d) => d.label !== "the proof page").flatMap((d) => liftedRuns(text, d.text).map((run) => ({ run, label: d.label })));
    if (lifted.length) {
      const shown = lifted.slice(0, 3).map((l) => `"${l.run}" (from ${l.label})`).join("; ");
      problems.push(`It reuses wording word for word: ${shown}. Write those lines in new words; ${name}'s own posts show how they write, never lines to repeat.`);
    }
    if (unbacked.length) {
      problems.push(snapshot
        ? `These figures are not stated in the proof quotes: ${unbacked.join(", ")}. Remove them, or use only figures the quotes state.`
        : `This is an opinion piece: it may state no percentages, amounts or numbers of 10 or more (years and counts under 10 are fine). Remove: ${unbacked.join(", ")}.`);
    }
    // A small letter after a full stop is a slip, unless the person writes that way (two or more of their own posts do).
    const slips = strayPeriods(text);
    if (slips.length && posts.filter((p) => p.text && strayPeriods(p.text).length).length < 2) {
      problems.push(`A sentence starts with a small letter after a full stop: ${slips.slice(0, 3).map((s) => `"${s}"`).join("; ")}. Fix the punctuation so each sentence starts the way ${name} starts sentences.`);
    }
    const length = lengthProblem(name, draft, this.performance(person));
    if (length) problems.push(length);
    for (const p of styleProblems(name, draft, await this.style(person))) if (!(length && p.includes(" words this runs"))) problems.push(p);
    if (draft.kind === "article") {
      if (draft.seo_title.length > SEO_TITLE_MAX) problems.push(`The SEO title is ${draft.seo_title.length} characters; keep it to ${SEO_TITLE_MAX} or fewer.`);
      if (draft.seo_description.length > SEO_DESCRIPTION_MAX) problems.push(`The SEO description is ${draft.seo_description.length} characters; keep it to ${SEO_DESCRIPTION_MAX} or fewer.`);
      if (!draft.seo_description) problems.push(`The SEO description is missing; write one of at most ${SEO_DESCRIPTION_MAX} characters.`);
    }
    return { problems, overlap: score, overlapWith: index >= 0 && score > 0 ? docs[index].label : null, unbacked };
  }

  async rules(state: TlDraftState): Promise<TlDraftState> {
    if (!state.draft) throw new NoAnswer("the draft was lost");
    const ev = await this.evaluate(state.draft, state.snapshot ?? null);
    const { rewrite: _done, ...base } = state;
    const rest = base.first?.rules ? base : { ...base, first: { ...base.first, rules: ev.problems } };
    if (ev.problems.length && !state.rules_rewritten) return { ...rest, stage: "rewrite", rewrite: { for: "rules", problems: ev.problems } };
    return { ...rest, stage: "check" };
  }

  async rewrite(state: TlDraftState): Promise<TlDraftState> {
    if (!state.draft || !state.rewrite) throw new NoAnswer("the draft was lost");
    const input = await this.input(state.snapshot ?? null);
    const reply = await this.call(this.feature(), rewritePrompt(input, state.draft, state.rewrite.problems), state.draft.kind === "article" ? ANSWER.articleRewrite : ANSWER.post);
    const draft = state.draft.kind === "article" ? parseArticle(reply) : parsePost(reply);
    if (!draft) throw new NoAnswer("the rewrite could not be read");
    const { rewrite, verdict: _old, ...rest } = state;
    return rewrite.for === "rules" ? { ...rest, draft, stage: "rules", rules_rewritten: true } : { ...rest, draft, stage: "check", check_rewritten: true, check_rewrites: checkRewrites(state) + 1 };
  }

  async check(state: TlDraftState): Promise<TlDraftState> {
    if (!state.draft) throw new NoAnswer("the draft was lost");
    const person = await this.loadPerson();
    const all = (must(await this.db.from("tl_pieces").select("id, person_id, status, angle, planned_for, created_at").eq("client_id", this.piece.client_id), "read the pieces") ?? []) as
      Array<AnglePiece & { id: string; person_id: string }>;
    const others = all.filter((p) => p.id !== this.piece.id);
    const ownPosts = (must(await this.db.from("tl_person_posts").select("angle, text, published_at").eq("person_id", person.id), "read the posts") ?? []) as
      Array<{ angle: string | null; text: string | null; published_at: string | null }>;
    const postTexts = ownPosts.filter((p) => p.text?.trim()).sort((a, b) => String(b.published_at ?? "").localeCompare(String(a.published_at ?? ""))).map((p) => p.text!);
    const used = usedAngles({
      ownPosts,
      pieces: others.filter((p) => p.person_id === person.id && p.status !== "discarded"),
      colleaguePieces: others.filter((p) => p.person_id !== person.id),
      discarded: others.filter((p) => p.person_id === person.id && p.status === "discarded"),
    });
    const verdict = parseCheck(await this.call(DRAFT_FEATURES.check, checkPrompt(state.draft, state.snapshot ?? null, used, this.performance(person), postTexts, await this.openings(person.id), { page: person.kind === "page", closings: await this.closings(person.id) }), ANSWER.check));
    if (!verdict) throw new NoAnswer("the check could not be read");
    const first = state.first?.check ? state.first : { ...state.first, check: verdict };
    const passed = checkPassed(verdict);
    if (!passed && checkRewrites(state) < CHECK_REWRITES) {
      // 8 Dec 2026: the rewrite was given the check's notes only, so a word-for-word copy the code had found (and the rules
      // rewrite had not fixed) went back into the second draft. The rewrite now gets both.
      const found = (await this.evaluate(state.draft, state.snapshot ?? null)).problems;
      const notes = verdict.notes.length ? verdict.notes : [
        ...(verdict.new_view ? [] : ["It repeats a view already posted; argue something new on the topic."]),
        ...(verdict.sounds_like ? [] : ["It does not read like the person writing for themselves; make it plain, first person and specific to their experience."]),
        ...(verdict.fresh !== false ? [] : ["It retells a moment from the person's own posts, reworks one of their lines, or opens the way their other drafts open; make the point from a different moment, in new words, with a different opening."]),
      ];
      const problems = [...notes, ...found];
      return { ...state, first, stage: "rewrite", verdict, rewrite: { for: "check", problems } };
    }
    return { ...state, first, stage: "save", verdict };
  }

  async save(state: TlDraftState, end: End): Promise<JobOutcome> {
    if (!state.draft) throw new NoAnswer("the draft was lost");
    const snapshot = state.snapshot ?? null;
    const ev = await this.evaluate(state.draft, snapshot);
    const d = state.draft;
    const at = this.now.toISOString();
    const payload = (this.job.payload ?? {}) as Record<string, unknown>;
    const by = payload.scheduled === true ? null : str(payload.requested_by);
    const text = d.kind === "post"
      ? { title: null, seo_title: null, seo_description: null, hook: d.hook || null, body: d.body, sections: null, hashtags: d.hashtags }
      : {
        title: d.title, seo_title: fit(d.seo_title, SEO_TITLE_MAX), seo_description: fit(d.seo_description, SEO_DESCRIPTION_MAX) || null, hook: d.hook, body: articleMarkdown(d),
        sections: d.sections, hashtags: [] as string[],
      };
    const check = {
      new_view: state.verdict?.new_view ?? null, sounds_like: state.verdict?.sounds_like ?? null, fresh: state.verdict?.fresh ?? null, notes: state.verdict && !checkPassed(state.verdict) ? state.verdict.notes : [],
      unbacked_figures: ev.unbacked, overlap: Math.round(ev.overlap * 1000) / 1000, overlap_with: ev.overlap > OVERLAP_LIMIT ? ev.overlapWith : null,
      rewritten: { rules: !!state.rules_rewritten, check: !!state.check_rewritten }, check_rewrites: checkRewrites(state),
      first_pass: { rules: state.first?.rules ?? null, check: state.first?.check ?? null }, rewrite_unfinished: state.rewrite_unfinished?.for ?? null, checked_at: at,
      ...(d.kind === "post" ? { style: { draft: readStyle([d.hook, d.body].filter(Boolean).join("\n\n")), person: await this.style(await this.loadPerson()) } } : {}),
    };

    // A draft never makes a design: the design is made only when someone presses its button (owner, 3 Dec 2026: no image credits
    // without the click). The piece keeps the design it has, if any.
    const image = { queued: false };
    const version = must(await this.db.from("tl_piece_versions").insert({
      piece_id: this.piece.id, client_id: this.piece.client_id, title: text.title, hook: text.hook, body: text.body, sections: text.sections, hashtags: text.hashtags,
      image_path: this.piece.image_path, by, at, reason: "draft",
    }).select("id").single(), "save the version") as { id: string };
    // R25 (spec 9): a redraft of an approved or waiting piece waits again; the linked person's own approves the new version.
    let approval: Record<string, unknown> = { status: "draft" };
    if (this.piece.status_before_claim === "approved" || this.piece.status_before_claim === "waiting_approval") {
      const owner = (must(await this.db.from("tl_people").select("user_id").eq("id", this.piece.person_id).maybeSingle(), "read the person") as { user_id: string | null } | null)?.user_id;
      approval = by && by === owner ? { status: "approved", approved_version_id: version.id, approved_by: by, approved_at: at } : { status: "waiting_approval" };
    }
    const rows = must(await this.db.from("tl_pieces").update({
      ...text, proof_snapshot: snapshot, check, current_version_id: version.id, ...approval, drafted_by: by,
      status_before_claim: null, claim_job_id: null, claimed_at: null, updated_at: at,
    }).eq("id", this.piece.id).eq("claim_job_id", this.job.id).select("id"), "save the draft") as unknown[] | null;
    if (!(rows ?? []).length) return end("skipped", "claimed");
    return end("done", `Drafted the ${this.piece.kind}.`, {
      result: { version_id: version.id, image_queued: image.queued, unbacked_figures: ev.unbacked.length, overlap: check.overlap, check_passed: checkPassed(state.verdict) },
    });
  }
}
