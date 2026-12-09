// supabase/functions/satellite/index.ts
//
// The Satellite publisher's jobs and the admin spend card (spec: docs/superpowers/specs/2026-12-09-satellite-publisher-design.md).
//   {mode: "job", job}                 the scheduled-jobs worker hands a satellite_setup or satellite_pack job here with the
//                                      operational secret (run-scheduled-jobs/index.ts runElsewhere) and gets its outcome back.
//                                      {action: "run_job", job} is the same call.
//   {action: "spend.get"}              admin: the spend switch, the caps and how many sites are linked.
//   {action: "spend.set", on?, caps?}  admin: turns spending on or off and changes caps, then answers as spend.get.
// The Satellites tool itself uses the public API (/v1/satellite/*), never this function.

import { createClient } from "../_shared/supabase.ts";
import { secretEquals } from "../_shared/auth/secretEquals.ts";
import { AuthzError, requireStaff } from "../_shared/auth/requireStaff.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { capsInput, setSpend, spendState } from "./spend.ts";
import { runSatelliteSetup } from "./setup.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

type SatelliteJobKind = "satellite_setup" | "satellite_pack";
export type JobHandler = (db: Db, job: ScheduledJob) => Promise<JobOutcome>;

/** A pack job before the designs are built (Task 8 replaces this with satellite/pack.ts). */
export const PACK_NOT_BUILT = "Designs are not built yet.";

export const JOBS: Record<SatelliteJobKind, JobHandler> = {
  satellite_setup: (db, job) => runSatelliteSetup(db, job),
  satellite_pack: () => Promise.resolve({ status: "skipped", reason: PACK_NOT_BUILT }),
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface DoorDeps {
  db: () => Db;
  secret: string | undefined;
  now: () => Date;
  jobs: Record<SatelliteJobKind, JobHandler>;
  /** Throws an AuthzError unless the caller is an admin. */
  requireAdmin: (req: Request) => Promise<void>;
}

async function runJob(req: Request, body: Record<string, unknown>, deps: DoorDeps): Promise<Response> {
  if (!deps.secret) throw new HttpError(500, "Not configured.");
  const presented = req.headers.get("x-socialytics-secret") ?? req.headers.get("x-cron-secret");
  if (!(await secretEquals(presented, deps.secret))) throw new HttpError(401, "Unauthorized.");
  const job = body.job as ScheduledJob | undefined;
  if (!job || typeof job.id !== "string" || !job.id || typeof job.client_id !== "string" || !job.client_id || !Object.prototype.hasOwnProperty.call(deps.jobs, job.kind)) {
    throw new HttpError(400, "A Satellite job is required.");
  }
  return json(await deps.jobs[job.kind as SatelliteJobKind](deps.db(), job));
}

async function spend(req: Request, body: Record<string, unknown>, deps: DoorDeps): Promise<Response> {
  await deps.requireAdmin(req);
  const db = deps.db();
  if (body.action === "spend.set") {
    if (body.on !== undefined && typeof body.on !== "boolean") throw new HttpError(400, "Say whether to turn it on or off.");
    let caps;
    try {
      caps = capsInput(body.caps);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : String(e));
    }
    await setSpend(db, { on: body.on as boolean | undefined, caps }, deps.now());
  }
  return json(await spendState(db));
}

export async function handle(req: Request, deps: DoorDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Send a JSON object.");
    if (body.mode === "job" || body.action === "run_job") return await runJob(req, body, deps);
    if (body.action === "spend.get" || body.action === "spend.set") return await spend(req, body, deps);
    throw new HttpError(400, "Unknown action.");
  } catch (e) {
    if (e instanceof HttpError || e instanceof AuthzError) {
      if (e.status >= 500) console.error("[satellite]", e.message);
      return json({ error: e.message }, e.status);
    }
    console.error("[satellite]", e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

/** A staff member with the admin role. A server call counts only when the person it acts for is an admin. */
async function requireAdmin(req: Request): Promise<void> {
  const caller = await requireStaff(req);
  const { data, error } = caller.viaSecret
    ? await caller.asCaller.from("user_roles").select("role").eq("user_id", caller.userId).eq("role", "admin").maybeSingle()
    : await caller.asCaller.rpc("is_admin");
  if (error) throw new AuthzError(500, `Role check failed: ${error.message}`);
  if (!data) throw new AuthzError(403, "Satellite spend is an admin setting.");
}

Deno.serve((req) =>
  handle(req, {
    db: () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }),
    secret: Deno.env.get("SOCIALYTICS_N8N_SECRET"),
    now: () => new Date(),
    jobs: JOBS,
    requireAdmin,
  })
);
