// supabase/functions/thought-leadership/index.ts
//
// The thought leadership function (spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md). Two doors:
//
// POST {"mode":"job","job":{...}}
//     run-scheduled-jobs hands every tl_* job here with the operational
//     secret (as social-read). The job's client is swept first, then the
//     kind's handler runs and its outcome is the answer; a kind with no
//     handler answers a failed outcome, which the worker records.
// POST {"action":"<TlAction>", ...}
//     the screens, as a signed-in person (never the secret). The client comes
//     from the row acted on (access.ts targetOf), the caller is checked
//     against the rule table (allowed), the client is swept, then the
//     action's handler runs.
//
// Later tasks add handlers to ACTIONS and JOBS below; the routing does not
// change. Refusals are plain words; a stack never leaves the server.

import { createClient } from "../_shared/supabase.ts";
import { secretEquals } from "../_shared/auth/secretEquals.ts";
import { apifyClient } from "../_shared/apify/client.ts";
import { costCtx, hasKey } from "../_shared/paid/index.ts";
import { scrapeMarkdown } from "../_shared/net/firecrawl.ts";
import { anthropicMessages } from "../_shared/anthropic.ts";
import { PERSON_WAIT_MS } from "../_shared/anthropicReply.ts";
import type { ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { sweepStuck, type TlJobKind } from "./jobs.ts";
import { fetchLinkedInImage, runTlRead, TL_READ_FEATURE } from "./readJob.ts";
import { type Ask, runTlLearn, runTlPref } from "./learn/learnJob.ts";
import { runTlProof } from "./proof/proofJob.ts";
import { runTlPlan } from "./plan/planJob.ts";
import { runTlDraft } from "./draft/draftJob.ts";
import { runTlImage } from "./imageJob.ts";
import { callEnvFromDeno, callFunction } from "../_shared/invoke.ts";
import { discoverPages } from "./proof/discover.ts";
import { allowed, callerFor, isTlAction, sessionToken, standing, type TlActionTable, type TlJobTable, targetOf } from "./access.ts";
import { corsHeaders, errorResponse, HttpError, json, Reply } from "./http.ts";
import { tlActions } from "./actions/table.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** The handler of each action (actions/table.ts). An action with none answers 400 to the caller (501 in the log). */
export const ACTIONS: TlActionTable = tlActions({ now: () => new Date() });

/** One model call of a job, bounded by the person's wait (a leased job is waiting on it). */
const ask: Ask = (cost, body) => anthropicMessages({ cost, body, waitMs: PERSON_WAIT_MS });

/** The handler of each job kind. A kind with none ends as failed. */
export const JOBS: TlJobTable = {
  tl_read: (db, job, now) =>
    runTlRead(db, job, {
      now: () => now,
      apify: (j) => apifyClient({ cost: costCtx({ clientId: j.client_id, feature: TL_READ_FEATURE, actor: "schedule", executionId: j.id }) }),
      fetchImage: fetchLinkedInImage,
      storage: db.storage,
    }),
  tl_learn: (db, job, now) => runTlLearn(db, job, { now: () => now, ask, storage: db.storage }),
  tl_pref: (db, job, now) => runTlPref(db, job, { now: () => now, ask }),
  tl_plan: (db, job, now) => runTlPlan(db, job, { now: () => now, ask }),
  tl_draft: (db, job, now) => runTlDraft(db, job, { now: () => now, ask }),
  tl_image: (db, job, now) => runTlImage(db, job, { now: () => now, call: callFunction, env: callEnvFromDeno() }),
  tl_proof: (db, job, now) => runTlProof(db, job, { now: () => now, ask, scrape: scrapeMarkdown, discover: discoverPages, hasKey: () => hasKey("firecrawl") }),
};

const JOB_KINDS: readonly TlJobKind[] = ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"];

export interface DoorDeps {
  /** The service-role client, made only when a request needs it. */
  db: () => Db;
  /** The operational secret (SOCIALYTICS_N8N_SECRET). */
  secret: string | undefined;
  now: () => Date;
  actions: TlActionTable;
  jobs: TlJobTable;
  sweep?: (db: Db, clientId: string, now: Date) => Promise<unknown>;
}

/** Puts right what a dead job left for the client. A failure is logged and never blocks the work after it. */
async function sweepFirst(deps: DoorDeps, db: Db, clientId: string, now: Date): Promise<void> {
  try {
    await (deps.sweep ?? sweepStuck)(db, clientId, now);
  } catch (e) {
    console.error(`[thought-leadership] sweep of ${clientId} failed:`, e instanceof Error ? e.message : String(e));
  }
}

async function runJob(req: Request, body: Record<string, unknown>, deps: DoorDeps): Promise<Response> {
  if (!deps.secret) throw new HttpError(500, "Not configured.");
  const presented = req.headers.get("x-socialytics-secret") ?? req.headers.get("x-cron-secret");
  if (!(await secretEquals(presented, deps.secret))) throw new HttpError(401, "Unauthorized.");
  const job = body.job as ScheduledJob | undefined;
  if (!job || typeof job.id !== "string" || !job.id || typeof job.client_id !== "string" || !job.client_id || !JOB_KINDS.includes(job.kind as TlJobKind)) {
    throw new HttpError(400, "A thought leadership job is required.");
  }
  const kind = job.kind as TlJobKind;
  const handler = deps.jobs[kind];
  if (!handler) {
    console.error(`[thought-leadership] no handler for ${kind} (job ${job.id})`);
    return json({ status: "failed", reason: `no handler for ${kind}` });
  }
  const db = deps.db();
  const now = deps.now();
  await sweepFirst(deps, db, job.client_id, now);
  return json(await handler(db, job, now));
}

async function runAction(req: Request, body: Record<string, unknown>, deps: DoorDeps): Promise<Response> {
  const action = body.action;
  if (!isTlAction(action)) throw new HttpError(400, "That action is not known.");
  // A person's session before any row is read; the secret is refused.
  sessionToken(req);
  const db = deps.db();
  const target = await targetOf(db, action, body);
  const caller = await callerFor(req, target.clientId, db);
  if (!allowed(action, caller, { ...target, ...standing(caller) })) throw new HttpError(403, "You cannot do this here.");
  if (target.clientId) await sweepFirst(deps, db, target.clientId, deps.now());
  const handler = deps.actions[action];
  if (!handler) {
    console.error(`[thought-leadership] 501 not built yet: ${action}`);
    throw new HttpError(400, "This is not available yet.");
  }
  const out = await handler(db, caller, target, body);
  return out instanceof Reply ? json(out.body, out.status) : json(out ?? { ok: true });
}

export async function handle(req: Request, deps: DoorDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Send a JSON object.");
    if (body.mode === "job") return await runJob(req, body, deps);
    if (body.action !== undefined) return await runAction(req, body, deps);
    throw new HttpError(400, "Say which action to run.");
  } catch (e) {
    return errorResponse(e);
  }
}

Deno.serve((req) =>
  handle(req, {
    db: () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }),
    secret: Deno.env.get("SOCIALYTICS_N8N_SECRET"),
    now: () => new Date(),
    actions: ACTIONS,
    jobs: JOBS,
  })
);
