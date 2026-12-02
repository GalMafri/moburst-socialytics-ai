// The user actions (a signed-in person only). The jobs run in thought-leadership-jobs.

import { createClient } from "../_shared/supabase.ts";
import { sweepStuck } from "./jobs.ts";
import { allowed, callerFor, isTlAction, sessionToken, sessionUser, standing, type TlActionTable, targetOf } from "./access.ts";
import { corsHeaders, errorResponse, HttpError, json, Reply } from "./http.ts";
import { tlActions } from "./actions/table.ts";
import { callbackUrl, linkedinConfig } from "../_shared/linkedin/oauth.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const ACTIONS: TlActionTable = tlActions({
  now: () => new Date(),
  // The LinkedAI app, read when an action runs: nothing LinkedIn shows until both secrets are set.
  linkedin: {
    config: () => linkedinConfig((k) => Deno.env.get(k)),
    redirectUri: () => callbackUrl(Deno.env.get("SUPABASE_URL") ?? ""),
    fetch: (url, init) => fetch(url, init),
  },
});

export interface DoorDeps {
  db: () => Db;
  now: () => Date;
  actions: TlActionTable;
  sweep?: (db: Db, clientId: string, now: Date) => Promise<unknown>;
}

async function sweepFirst(deps: DoorDeps, db: Db, clientId: string, now: Date): Promise<void> {
  try {
    await (deps.sweep ?? sweepStuck)(db, clientId, now);
  } catch (e) {
    console.error(`[thought-leadership] sweep of ${clientId} failed:`, e instanceof Error ? e.message : String(e));
  }
}

async function runAction(req: Request, body: Record<string, unknown>, deps: DoorDeps): Promise<Response> {
  const action = body.action;
  if (!isTlAction(action)) throw new HttpError(400, "That action is not known.");
  // The session is verified before any row is read; the operational secret is refused.
  const userId = await sessionUser(sessionToken(req));
  const db = deps.db();
  const target = await targetOf(db, action, body);
  const caller = await callerFor(req, target.clientId, db, userId);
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
    if (body.action !== undefined) return await runAction(req, body, deps);
    throw new HttpError(400, "Say which action to run.");
  } catch (e) {
    return errorResponse(e);
  }
}

Deno.serve((req) =>
  handle(req, {
    db: () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }),
    now: () => new Date(),
    actions: ACTIONS,
  })
);
