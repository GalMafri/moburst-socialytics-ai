// tl_plan: a person's rolling four-week plan in one model call (spec 8.5).

import { costCtx } from "../../_shared/paid/index.ts";
import type { AnthropicResult } from "../../_shared/anthropic.ts";
import { answerText, replySample, roomFor } from "../../_shared/anthropicReply.ts";
import { COPY_MODEL } from "../../_shared/voice/load.ts";
import type { JobOutcome, ScheduledJob } from "../../_shared/scheduled-jobs/types.ts";
import { queueJob, stillRunnable } from "../jobs.ts";
import { carried, must } from "../util.ts";
import type { Ask } from "../learn/learnJob.ts";
import { performanceStatements } from "../learn/performance.ts";
import {
  ANGLE_AS_HEADING_MAX, type AnglePiece, type ColleaguePostRow, type HeadingIdea, headingPrompt, type OwnPostRow, parseHeadings, parsePlan, piecesInWindow, type PlannedPiece, planPrompt, type PlanTopic, proofCap, proofChoices, type ProofRow, type ProofUse,
  type SlotPiece, openSlots, spreadSlots, STALE_DAYS, THIN_PIECES, THIN_POSTS, usedAngles,
} from "./prompt.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const PLAN_FEATURE = "tl.plan";
/** Headings for ideas planned before the plan wrote one: a small call of its own. */
export const HEADING_FEATURE = "tl.plan.heading";
export const RETRY_MINUTES = 5;
const TOKENS_PER_PIECE = 250;
const FIELD_DAYS = 60;
const FIELD_POSTS = 12;
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled"] as const;
const STALE_STATUSES = ["idea", "draft"];
const DAY = 86_400_000;

export interface TlPlanDeps {
  now(): Date;
  ask: Ask;
}

interface PersonRow {
  id: string; client_id: string; full_name: string | null; headline: string | null; role: string | null; expertise: string | null; about: string | null; cadence: unknown; auto_draft?: boolean | null;
  voice: { overall?: { summary?: string }; platforms?: Record<string, { summary?: string }> } | null;
  performance: { enough?: boolean; statements?: Array<{ text?: string; posts?: number }> } | null;
  preferences: unknown;
  topics: unknown;
  kind?: string | null;
}

interface PieceRow extends SlotPiece, AnglePiece {
  id: string; person_id: string; kind: string; status: string; planned_for: string | null; date_passed: boolean | null; created_at: string | null;
  angle: string | null; proof_id: string | null; own_post_id: string | null; topic: string | null; title: string | null; hook: string | null;
}

/** For a company page: the posts of the company's people still on the list, each with their name and role. */
async function peoplesPosts(db: Db, clientId: string, pageId: string): Promise<ColleaguePostRow[]> {
  const people = ((must(await db.from("tl_people").select("id, kind, full_name, role, archived_at").eq("client_id", clientId), "read the company's people") ?? []) as
    Array<{ id: string; kind: string | null; full_name: string | null; role: string | null; archived_at: string | null }>)
    .filter((p) => p.id !== pageId && p.kind !== "page" && !p.archived_at && p.full_name?.trim());
  if (!people.length) return [];
  const by = new Map(people.map((p) => [p.id, [p.full_name!.trim(), p.role?.trim()].filter(Boolean).join(", ")]));
  const posts = (must(await db.from("tl_person_posts").select("id, person_id, text, angle, url, published_at").in("person_id", [...by.keys()]), "read the people's posts") ?? []) as
    Array<OwnPostRow & { person_id: string }>;
  return posts.map((p) => ({ id: p.id, text: p.text, angle: p.angle, url: p.url, published_at: p.published_at, by: by.get(p.person_id)! }));
}

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

class NoAnswer extends Error {}

const topicsOf = (v: unknown): PlanTopic[] =>
  (Array.isArray(v) ? v : []).flatMap((t) => {
    const name = typeof (t as PlanTopic | null)?.name === "string" ? (t as PlanTopic).name.trim() : "";
    const state = String((t as PlanTopic | null)?.state ?? "learned");
    return name ? [{ name, state, ...((t as PlanTopic).why ? { why: String((t as PlanTopic).why) } : {}) }] : [];
  });

function voiceLine(v: PersonRow["voice"]): string | null {
  const s = v?.overall?.summary ?? v?.platforms?.LinkedIn?.summary;
  return typeof s === "string" && s.trim() ? s.trim() : null;
}

// Only a performance that was enough to tell (learn/performance.ts): with too few posts the plan hears nothing about it.
function statements(p: PersonRow["performance"]): string[] {
  return performanceStatements(p).map((s) => `${s.text}${typeof s.posts === "number" ? ` (${s.posts} posts)` : ""}`);
}

/** The person's learned likes and dislikes (tl_pref, from edits, notes, pins and drops). */
function preferenceLines(v: unknown): string[] {
  const items = v && typeof v === "object" && !Array.isArray(v) ? (v as { items?: unknown }).items : null;
  return (Array.isArray(items) ? items : []).flatMap((p) => {
    const text = typeof (p as { pattern_description?: unknown })?.pattern_description === "string" ? (p as { pattern_description: string }).pattern_description.trim() : "";
    return text ? [text] : [];
  });
}

/**
 * Ideas the board still heads by their topic (planned before the plan wrote a heading) get one of their own, in one small
 * call. 3 Dec 2026, owner: two ideas on one topic looked the same on the board. A failed call leaves them as they were and
 * never stops the plan. Returns how many were headed.
 */
async function headIdeas(db: Db, job: ScheduledJob, person: PersonRow, mine: PieceRow[], deps: TlPlanDeps, now: Date): Promise<number> {
  const bare = mine.filter((p) => p.status === "idea" && !p.date_passed && !p.title?.trim() && !p.hook?.trim() && (p.angle ?? "").trim().length > ANGLE_AS_HEADING_MAX)
    .sort((a, b) => String(a.planned_for ?? "").localeCompare(String(b.planned_for ?? "")));
  if (!bare.length) return 0;
  const ideas: HeadingIdea[] = bare.map((p, i) => ({ ref: `I${i + 1}`, topic: p.topic ?? "", angle: p.angle ?? "" }));
  let headings: Map<string, string>;
  try {
    const reply = await deps.ask(costCtx({ clientId: job.client_id, feature: HEADING_FEATURE, actor: "schedule", executionId: job.id }), {
      model: COPY_MODEL, max_tokens: roomFor(bare.length * 40 + 100), messages: [{ role: "user", content: headingPrompt(person.full_name, ideas) }],
    });
    headings = parseHeadings(answerText(reply), ideas);
  } catch (e) {
    console.warn(`[thought-leadership] headings for ${person.id} failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    return 0;
  }
  let n = 0;
  for (const [i, p] of bare.entries()) {
    const h = headings.get(ideas[i].ref);
    if (!h) continue;
    const rows = must(await db.from("tl_pieces").update({ title: h, updated_at: now.toISOString() }).eq("id", p.id).eq("status", "idea").is("title", null).select("id"), "write a heading") as unknown[] | null;
    if ((rows ?? []).length) {
      p.title = h;
      n++;
    }
  }
  return n;
}

export async function runTlPlan(db: Db, job: ScheduledJob, deps: TlPlanDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload, CARRIED);
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };

  const stop = await stillRunnable(db, job, {});
  if (stop) return { status: "skipped", reason: stop, payload: base };
  const person = must(await db.from("tl_people").select("id, client_id, kind, full_name, headline, role, expertise, about, cadence, voice, performance, preferences, topics, auto_draft").eq("id", payload.person_id).maybeSingle(), "read the person") as
    PersonRow | null;
  if (!person) return { status: "skipped", reason: "archived", payload: base };

  const all = (must(await db.from("tl_pieces").select("id, person_id, kind, status, planned_for, date_passed, created_at, angle, proof_id, own_post_id, topic, title, hook").eq("client_id", job.client_id), "read the pieces") ??
    []) as PieceRow[];

  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - STALE_DAYS * DAY).toISOString().slice(0, 10);
  let passed = 0;
  for (const p of all) {
    if (p.person_id !== person.id || p.date_passed || !STALE_STATUSES.includes(p.status) || !p.planned_for || String(p.planned_for).slice(0, 10) >= cutoff) continue;
    const rows = must(await db.from("tl_pieces").update({ date_passed: true, updated_at: now.toISOString() }).eq("id", p.id).eq("date_passed", false).in("status", STALE_STATUSES).select("id"), "move a stale piece") as
      unknown[] | null;
    if ((rows ?? []).length) {
      p.date_passed = true;
      passed++;
    }
  }

  const mine = all.filter((p) => p.person_id === person.id);
  const headed = await headIdeas(db, job, person, mine, deps, now);
  if (payload.headings_only === true) return { status: "done", reason: `Gave ${headed} idea(s) a heading.`, result: { headed, date_passed: passed }, payload: base };
  const ownPosts = (must(await db.from("tl_person_posts").select("id, text, angle, url, published_at").eq("person_id", person.id), "read the posts") ?? []) as OwnPostRow[];
  const postCount = ownPosts.filter((p) => (p.text ?? "").trim()).length;
  // A thin history gets fewer pieces (THIN_PIECES in the window, spread out), never dates filled with company pages.
  const thin = postCount < THIN_POSTS;
  const open = openSlots(person, mine, now);
  const slots = thin ? spreadSlots(open, THIN_PIECES - piecesInWindow(mine, now), mine.filter((p) => p.status !== "discarded" && !p.date_passed && p.planned_for).map((p) => String(p.planned_for))) : open;
  if (!slots.length) {
    const reason = thin && open.length ? `A short history: the next four weeks already hold ${THIN_PIECES} pieces.` : "No open dates in the next four weeks.";
    return { status: "done", reason, result: { slots: 0, written: 0, date_passed: passed, thin, headed }, payload: base };
  }

  const proof = ((must(await db.from("tl_proof").select("id, person_id, title, url, status, removed_at, facts").eq("client_id", job.client_id).eq("status", "read").is("removed_at", null), "read the proof") ?? []) as
    Array<ProofRow & { person_id: string | null }>).filter((p) => p.person_id == null || p.person_id === person.id);
  const client = must(await db.from("clients").select("name").eq("id", job.client_id).maybeSingle(), "read the client") as { name: string | null } | null;
  const field = (must(await db.from("trend_posts").select("text, why, engagement, created_at").eq("client_id", job.client_id).eq("platform", "linkedin").eq("kept", true)
    .gt("created_at", new Date(now.getTime() - FIELD_DAYS * DAY).toISOString()).order("engagement", { ascending: false }).limit(FIELD_POSTS), "read the field's LinkedIn posts") ?? []) as
    Array<{ text: string | null; why: string | null }>;

  const live = all.filter((p) => p.status !== "discarded");
  const uses: ProofUse[] = live.filter((p) => p.proof_id || p.own_post_id)
    .map((p) => ({ proof_id: p.proof_id, own_post_id: p.own_post_id, planned_for: p.planned_for, created_at: p.created_at, mine: p.person_id === person.id }));
  const page = person.kind === "page";
  const { options, ids } = proofChoices(proof, ownPosts, uses, now, page ? await peoplesPosts(db, job.client_id, person.id) : []);
  const angles = usedAngles({
    ownPosts,
    pieces: mine.filter((p) => p.status !== "discarded"),
    colleaguePieces: live.filter((p) => p.person_id !== person.id),
    discarded: mine.filter((p) => p.status === "discarded"),
  });
  const topics = topicsOf(person.topics);
  const prompt = planPrompt({
    name: person.full_name, headline: person.headline, role: person.role, expertise: person.expertise, about: person.about, company: client?.name ?? null,
    voice: voiceLine(person.voice), performance: statements(person.performance), preferences: preferenceLines(person.preferences), postCount,
    topics, field: field.filter((f) => (f.text ?? "").trim()).map((f) => ({ text: f.text!, why: f.why })), options, usedAngles: angles, slots, page,
  });

  let planned: PlannedPiece[];
  try {
    let reply: AnthropicResult;
    try {
      reply = await deps.ask(costCtx({ clientId: job.client_id, feature: PLAN_FEATURE, actor: "schedule", executionId: job.id }), {
        model: COPY_MODEL, max_tokens: roomFor(slots.length * TOKENS_PER_PIECE + 300), messages: [{ role: "user", content: prompt }],
      });
    } catch (e) {
      throw new NoAnswer(`the call failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    }
    const text = answerText(reply);
    if (!text.trim()) throw new NoAnswer(replySample(reply) || "the reply was empty");
    planned = parsePlan(text, slots, options, topics.filter((t) => t.state === "dropped").map((t) => t.name), proofCap(slots.length));
    if (!planned.length) throw new NoAnswer("no planned piece could be read");
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
    const reason = `The plan was not made: ${e.message}`;
    if (job.attempts < job.max_attempts) return { status: "queued", reason, available_at: later(now, RETRY_MINUTES), payload: base };
    console.warn(`[thought-leadership] plan for ${person.id} failed: ${reason}`);
    return { status: "failed", reason, payload: base };
  }

  const at = now.toISOString();
  const rows = planned.map((p) => {
    const hit = p.proof_ref === "opinion" ? null : ids.get(p.proof_ref) ?? null;
    return {
      person_id: person.id, client_id: job.client_id, kind: p.kind, status: "idea", planned_for: p.planned_for, date_passed: false,
      topic: p.topic || null, angle: p.angle, title: p.heading ?? null, why_now: p.why_now || null,
      proof_kind: hit ? hit.kind : "opinion", proof_id: hit?.kind === "proof" ? hit.id : null, own_post_id: hit?.kind === "own_post" ? hit.id : null,
      drafted_by: null, created_at: at, updated_at: at,
    };
  });
  const inserted = (must(await db.from("tl_pieces").insert(rows).select("id, kind, planned_for"), "write the planned pieces") ?? []) as
    Array<{ id: string; kind: string; planned_for: string | null }>;
  // Owner, 3 Dec 2026: a plan is drafted, not left as ideas; the draft job checks spend and Auto-draft again and makes no
  // design (the design is made by its button). 8 Dec 2026: the drafts run one after another in date order, so each writer
  // sees how the drafts before it open: the first is queued here, and each queues the next (`after`) when it ends.
  let draftsQueued = 0;
  if (person.auto_draft !== false && inserted.length) {
    const by: Record<string, unknown> = {};
    for (const k of ["requested_by", "requested_by_staff"] as const) if (payload[k] !== undefined) by[k] = payload[k];
    const order = [...inserted].sort((a, b) => String(a.planned_for ?? "").localeCompare(String(b.planned_for ?? "")) || (a.kind === b.kind ? 0 : a.kind === "article" ? -1 : 1));
    const [first, ...rest] = order.map((r) => r.id);
    if ((await queueJob(db, "tl_draft", job.client_id, { piece_id: first, person_id: person.id, scheduled: true, ...by, after: rest }, now)).queued) draftsQueued = order.length;
  }
  return {
    status: "done",
    reason: `Planned ${rows.length} of ${slots.length} open date(s).`,
    result: {
      slots: slots.length, written: rows.length, drafts_queued: draftsQueued, date_passed: passed, options: options.length, used_angles: angles.length, thin, headed,
      own_post: rows.filter((r) => r.proof_kind === "own_post").length, proof: rows.filter((r) => r.proof_kind === "proof").length,
    },
    payload: base,
  };
}
