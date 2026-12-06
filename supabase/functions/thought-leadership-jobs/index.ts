// Thought leadership jobs: the scheduled-jobs worker hands each one here with the operational secret.

import { createClient } from "../_shared/supabase.ts";
import { secretEquals } from "../_shared/auth/secretEquals.ts";
import { apifyClient } from "../_shared/apify/client.ts";
import { costCtx, hasKey } from "../_shared/paid/index.ts";
import { scrapeMarkdown } from "../_shared/net/firecrawl.ts";
import { anthropicMessages } from "../_shared/anthropic.ts";
import { PERSON_WAIT_MS } from "../_shared/anthropicReply.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { sweepStuck, type TlJobKind } from "./jobs.ts";
import { fetchLinkedInImage, runTlRead, TL_READ_FEATURE } from "./readJob.ts";
import { type Ask, runTlLearn, runTlPref } from "./learn/learnJob.ts";
import { runTlProof } from "./proof/proofJob.ts";
import { runTlPlan } from "./plan/planJob.ts";
import { runTlDraft } from "./draft/draftJob.ts";
import { runTlImage } from "./imageJob.ts";
import { callEnvFromDeno, callFunction } from "../_shared/invoke.ts";
import { discoverPages } from "./proof/discover.ts";
import { corsHeaders, errorResponse, HttpError, json } from "./http.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type TlJobHandler = (db: Db, job: ScheduledJob, now: Date) => Promise<JobOutcome>;
export type TlJobTable = Partial<Record<TlJobKind, TlJobHandler>>;

const ask: Ask = (cost, body) => anthropicMessages({ cost, body, waitMs: PERSON_WAIT_MS });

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
  tl_image: (db, job, now) => runTlImage(db, job, { now: () => now, call: callFunction, env: callEnvFromDeno(), ask }),
  tl_proof: (db, job, now) => runTlProof(db, job, { now: () => now, ask, scrape: scrapeMarkdown, discover: discoverPages, hasKey: () => hasKey("firecrawl") }),
};

const JOB_KINDS: readonly TlJobKind[] = ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"];

export interface DoorDeps {
  db: () => Db;
  secret: string | undefined;
  now: () => Date;
  jobs: TlJobTable;
  sweep?: (db: Db, clientId: string, now: Date) => Promise<unknown>;
}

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

export async function handle(req: Request, deps: DoorDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Send a JSON object.");
    if (body.mode === "job") return await runJob(req, body, deps);
    throw new HttpError(400, "A thought leadership job is required.");
  } catch (e) {
    return errorResponse(e);
  }
}

Deno.serve((req) =>
  handle(req, {
    db: () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }),
    secret: Deno.env.get("SOCIALYTICS_N8N_SECRET"),
    now: () => new Date(),
    jobs: JOBS,
  })
);
