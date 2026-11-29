// supabase/functions/thought-leadership/plan/planJob.ts
//
// A person's rolling four-week plan, as one tl_plan job of the scheduled-jobs
// worker (spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md,
// section 8.5). One open job per person (the open-job index is on
// payload.person_id). Queued by the learning job for a person with no pieces,
// and later by the Plan button and the weekly enqueuer.
//
// One run, at most one model call (tl.plan, claude-opus-5-5 through the
// injected `ask`, which index.ts wires to anthropicMessages with the person's
// wait):
//
//   1. stillRunnable (spend, switch, archive, client); the door has swept
//      the client already.
//   2. Ideas and drafts more than STALE_DAYS past their date, never sent for
//      approval or approved, get date_passed = true: they stay in the table
//      and the screens show them under Drafts, out of the plan.
//   3. The open slots (prompt.ts openSlots). None: done, no call.
//   4. The call, with the voice, what performs, the topics (pinned first,
//      dropped ones never planned), what the field discusses (stored Trends
//      posts, no run), the proof options (reuse capped) and the used angles.
//   5. Each planned piece the reply gives for an open slot is written as an
//      idea with its proof_kind and proof_id or own_post_id; a piece citing
//      an unknown ref is dropped.
//
// A call that fails, or a reply with no usable piece, is tried again (queued,
// the attempt counted) while attempts remain, then the job fails with nothing
// written. Every payload keeps person_id and who asked. A database error is
// thrown, so the worker tries the job again.

import { costCtx } from "../../_shared/paid/index.ts";
import type { AnthropicResult } from "../../_shared/anthropic.ts";
import { answerText, replySample, roomFor } from "../../_shared/anthropicReply.ts";
import { COPY_MODEL } from "../../_shared/voice/load.ts";
import type { JobOutcome, ScheduledJob } from "../../_shared/scheduled-jobs/types.ts";
import { stillRunnable } from "../jobs.ts";
import type { Ask } from "../learn/learnJob.ts";
import {
  type AnglePiece, type OwnPostRow, parsePlan, type PlannedPiece, planPrompt, type PlanTopic, proofChoices, type ProofRow, type ProofUse, type SlotPiece, openSlots, STALE_DAYS,
  usedAngles,
} from "./prompt.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const PLAN_FEATURE = "tl.plan";
export const RETRY_MINUTES = 5;
/** Answer room per planned piece. */
const TOKENS_PER_PIECE = 250;
const FIELD_DAYS = 60;
const FIELD_POSTS = 12;
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled"] as const;
/** Statuses of a piece never sent for approval or approved: the ones that go stale. */
const STALE_STATUSES = ["idea", "draft"];
const DAY = 86_400_000;

export interface TlPlanDeps {
  now(): Date;
  /** One model call; index.ts sends it through anthropicMessages with waitMs PERSON_WAIT_MS. */
  ask: Ask;
}

interface PersonRow {
  id: string; client_id: string; full_name: string | null; headline: string | null; role: string | null; cadence: unknown;
  voice: { overall?: { summary?: string }; platforms?: Record<string, { summary?: string }> } | null;
  performance: { statements?: Array<{ text?: string; posts?: number }> } | null;
  topics: unknown;
}

interface PieceRow extends SlotPiece, AnglePiece {
  id: string; person_id: string; kind: string; status: string; planned_for: string | null; date_passed: boolean | null; created_at: string | null;
  angle: string | null; proof_id: string | null; own_post_id: string | null;
}

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
};

function carried(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of CARRIED) if (payload[k] !== undefined) out[k] = payload[k];
  return out;
}

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

/** A model call that gave no usable plan. */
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

function statements(p: PersonRow["performance"]): string[] {
  return (Array.isArray(p?.statements) ? p!.statements : []).flatMap((s) =>
    typeof s?.text === "string" && s.text.trim() ? [`${s.text.trim()}${typeof s.posts === "number" ? ` (${s.posts} posts)` : ""}`] : []
  );
}

export async function runTlPlan(db: Db, job: ScheduledJob, deps: TlPlanDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload);
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };

  const stop = await stillRunnable(db, job, {});
  if (stop) return { status: "skipped", reason: stop, payload: base };
  const person = must(await db.from("tl_people").select("id, client_id, full_name, headline, role, cadence, voice, performance, topics").eq("id", payload.person_id).maybeSingle(), "read the person") as
    PersonRow | null;
  if (!person) return { status: "skipped", reason: "archived", payload: base };

  const all = (must(await db.from("tl_pieces").select("id, person_id, kind, status, planned_for, date_passed, created_at, angle, proof_id, own_post_id").eq("client_id", job.client_id), "read the pieces") ??
    []) as PieceRow[];

  // Ideas and drafts left more than STALE_DAYS past their date move to Drafts, marked date passed.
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
  const slots = openSlots(person, mine, now);
  if (!slots.length) return { status: "done", reason: "No open dates in the next four weeks.", result: { slots: 0, written: 0, date_passed: passed }, payload: base };

  const ownPosts = (must(await db.from("tl_person_posts").select("id, text, angle, url, published_at").eq("person_id", person.id), "read the posts") ?? []) as OwnPostRow[];
  // The company's proof and the person's own sources; a colleague's own source is theirs.
  const proof = ((must(await db.from("tl_proof").select("id, person_id, title, url, status, removed_at, facts").eq("client_id", job.client_id).eq("status", "read").is("removed_at", null), "read the proof") ?? []) as
    Array<ProofRow & { person_id: string | null }>).filter((p) => p.person_id == null || p.person_id === person.id);
  const client = must(await db.from("clients").select("name").eq("id", job.client_id).maybeSingle(), "read the client") as { name: string | null } | null;
  const field = (must(await db.from("trend_posts").select("text, why, engagement, created_at").eq("client_id", job.client_id).eq("platform", "linkedin").eq("kept", true)
    .gt("created_at", new Date(now.getTime() - FIELD_DAYS * DAY).toISOString()).order("engagement", { ascending: false }).limit(FIELD_POSTS), "read the field's LinkedIn posts") ?? []) as
    Array<{ text: string | null; why: string | null }>;

  const live = all.filter((p) => p.status !== "discarded");
  const uses: ProofUse[] = live.filter((p) => p.proof_id || p.own_post_id)
    .map((p) => ({ proof_id: p.proof_id, own_post_id: p.own_post_id, planned_for: p.planned_for, created_at: p.created_at, mine: p.person_id === person.id }));
  const { options, ids } = proofChoices(proof, ownPosts, uses, now);
  const angles = usedAngles({
    ownPosts,
    pieces: mine.filter((p) => p.status !== "discarded"),
    colleaguePieces: live.filter((p) => p.person_id !== person.id),
    discarded: mine.filter((p) => p.status === "discarded"),
  });
  const topics = topicsOf(person.topics);
  const prompt = planPrompt({
    name: person.full_name, headline: person.headline, role: person.role, company: client?.name ?? null, voice: voiceLine(person.voice), performance: statements(person.performance),
    topics, field: field.filter((f) => (f.text ?? "").trim()).map((f) => ({ text: f.text!, why: f.why })), options, usedAngles: angles, slots,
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
    planned = parsePlan(text, slots, options, topics.filter((t) => t.state === "dropped").map((t) => t.name));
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
      topic: p.topic || null, angle: p.angle, why_now: p.why_now || null,
      proof_kind: hit ? hit.kind : "opinion", proof_id: hit?.kind === "proof" ? hit.id : null, own_post_id: hit?.kind === "own_post" ? hit.id : null,
      drafted_by: null, created_at: at, updated_at: at,
    };
  });
  must(await db.from("tl_pieces").insert(rows), "write the planned pieces");
  return {
    status: "done",
    reason: `Planned ${rows.length} of ${slots.length} open date(s).`,
    result: { slots: slots.length, written: rows.length, date_passed: passed, options: options.length, used_angles: angles.length },
    payload: base,
  };
}
