/**
 * api: Socialytics' public, key-authenticated API. One versioned router
 * (/functions/v1/api/v1/...) over the shared core in _shared/api, with the
 * Socialytics resources, the ad-hoc demo job, key management, a person's own
 * keys and the worker route the api-demo-worker cron calls every minute.
 *
 * verify_jwt is off (machine callers hold API keys, not user sessions);
 * the core checks keys, scopes and rate limits itself, and the personal key
 * routes check the person's session (routes-me.ts). The project's own
 * functions are driven through the operational secret, acting for the user
 * the demo resolved (see _shared/invoke.ts and requireStaff).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "../_shared/supabase.ts";
import type { CoreDeps } from "../_shared/api/core.ts";
import type { KeyRow } from "../_shared/api/keys.ts";
import { callEnvFromDeno, callFunction } from "../_shared/invoke.ts";
import { API_VERSION, TOOL, socialyticsHandler, type AllDeps } from "./openapi.ts";
import { makeJobStore } from "./jobs-store.ts";
import { makeKeyStore } from "./keys-store.ts";
import { makeSessionChecks } from "./sessions.ts";
import { makeStore } from "../_shared/socialytics-api/store.ts";
import { clientsForScope, satelliteReachOver } from "../_shared/satellite/scope.ts";
import { schemaCheck, TABLE_COLUMNS } from "./schema-check.ts";
import { buildFindings, loadHealthRows } from "./health.ts";
import { DEMO_STEPS, makeDemoCtx, refreshOutputs } from "./demo/steps.ts";
import { discardJob, workerRoute } from "./worker.ts";
import { costStore } from "../_shared/cost/store.ts";
import { runChecks } from "../_shared/cost/audit.ts";
import { socialyticsCheckDeps } from "../_shared/paid/checks.ts";
import { makeActionRunStore } from "../_shared/socialytics-api/action-runs-store.ts";
import { makeActionDeps } from "../_shared/socialytics-api/action-deps.ts";
import { makeSatelliteStore } from "../_shared/socialytics-api/satellite-store.ts";
import { getSite } from "../_shared/satellite/satellitesApi.ts";
import { capsOf, spendOn } from "../_shared/satellite/spend.ts";
import { queueSatellitePack } from "../_shared/satellite/packJob.ts";
import { makeCards } from "../_shared/satellite/cards/make.ts";
import type { SatelliteRouteDeps } from "./routes-satellite.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const store = makeStore(db);
const jobs = makeJobStore(db);
const keys = makeKeyStore(db);
const serverUrl = `${SUPABASE_URL}/functions/v1/api`;
const env = callEnvFromDeno();

async function health(): Promise<unknown> {
  const now = new Date();
  const [rows, demo, drift] = await Promise.all([loadHealthRows(db, now), jobs.demoStats(), schemaCheck(db)]);
  return { tool: TOOL, time: now.toISOString(), findings: [...buildFindings(rows, now), ...drift], demo_jobs: demo, counts: { stuck_reports: rows.reports.length + rows.competitive.length, failed_media_24h: rows.mediaJobs.length, schema_tables_checked: TABLE_COLUMNS.length } };
}

// The one place a session token is looked up. Both checks (admin for /v1/admin/*, staff for /v1/me/*) refuse the
// connector's OAuth tokens and API keys before these lookups run (sessions.ts).
const sessions = makeSessionChecks({
  userOf: async (token) => {
    const { data, error } = await db.auth.getUser(token);
    return error || !data?.user ? null : data.user.id;
  },
  rolesOf: async (userId) => {
    const { data, error } = await db.from("user_roles").select("role").eq("user_id", userId);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<{ role: string }>).map((r) => r.role);
  },
});

const ctx = makeDemoCtx(db, env);
const actions = makeActionDeps(db, env);

// The Satellite routes (routes-satellite.ts). A job kind with one open job per client (scheduled_jobs_one_open_satellite_setup)
// refuses a second with a unique violation: that one is already queued. dedupe_key is unique over every row, so each job has its own.
const satellite: SatelliteRouteDeps = {
  store: makeSatelliteStore(db),
  satellites: { getSite: (siteId) => getSite(siteId) },
  spendOn: () => spendOn(db),
  caps: () => capsOf(db),
  queueJob: async (kind, clientId, payload) => {
    const { error } = await db.from("scheduled_jobs").insert({ kind, client_id: clientId, dedupe_key: `${kind}:${clientId}:${crypto.randomUUID()}`, available_at: new Date().toISOString(), payload });
    if (!error) return true;
    if (error.code === "23505") return false;
    throw new Error(`Could not queue the ${kind} job: ${error.message}`);
  },
  call: actions.call,
  actingUser: actions.actingUser,
  calendarPost: actions.calendarPost,
  requeuePack: (clientId, planId) => queueSatellitePack(db, clientId, planId, new Date()),
  makeCards: (post, opts) => makeCards(db, post, opts),
};
const routeDeps: Omit<AllDeps, "sessionToken"> = {
  store, health,
  analytics: async (clientId, start, end) => {
    const r = await callFunction("sprout-analytics", { client_id: clientId, start, end }, env);
    return { ok: r.ok, status: r.status, data: r.data };
  },
  jobs, kickWorker: async () => { await callFunction("api/internal/worker", { kick: true }, env); }, discard: (job) => discardJob(job, { db, call: (name, body, actAs) => callFunction(name, body, { ...env, actAs }) }),
  capacity: 3, stepNames: DEMO_STEPS.map((s) => s.name), keys, serverUrl, costs: costStore(db), costCheck: { run: (opts) => runChecks(opts, socialyticsCheckDeps(db)) }, refresh: (job) => refreshOutputs(job, ctx),
  satelliteReach: satelliteReachOver(db),
  actions,
  actionRuns: makeActionRunStore(db),
  satellite,
  extraRoutes: [workerRoute({ jobs, ctx, steps: DEMO_STEPS })],
  verifyStaffSession: sessions.staff,
  companySlugs: async () => {
    const { data, error } = await db.from("clients").select("company_slug").not("company_slug", "is", null);
    if (error) throw new Error(error.message);
    return [...new Set(((data ?? []) as Array<{ company_slug: string }>).map((r) => r.company_slug))];
  },
  now: () => new Date(),
};

const deps: Omit<CoreDeps, "routes"> = {
  tool: TOOL, version: API_VERSION,
  touchKey: async (hash) => {
    const { data, error } = await db.rpc("api_key_touch", { p_key_hash: hash });
    if (error) throw new Error(error.message);
    const rowsIn = (data ?? []) as KeyRow[];
    return rowsIn[0] ?? null;
  },
  // A Satellite client counts as a client of the company "satellites" (_shared/satellite/scope.ts).
  clientsForScope: () => clientsForScope(db),
  verifyAdminJwt: sessions.admin,
  cronSecret: Deno.env.get("SOCIALYTICS_N8N_SECRET") ?? null,
  serviceKey: SERVICE_KEY,
  audit: async (row) => {
    const { error } = await db.from("api_requests").insert(row);
    if (error) console.error("audit insert failed:", error.message);
  },
  waitUntil: (p) => { if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(p); },
};

// The route table is built per request so the personal key routes see that request's own session (openapi.ts).
serve(socialyticsHandler(deps, routeDeps));
