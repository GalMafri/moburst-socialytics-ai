// supabase/functions/video-worker/video/sandbox.ts
//
// Running a script in an Anthropic-hosted sandbox (Managed Agents), for the
// video join (compose.ts). The app's own key owns an environment with ffmpeg
// and a small agent whose only tool is bash; each join is one session that
// runs one script. Hosted, never on a laptop. Nothing waits here: a session
// is started, and later asked whether it has finished.
//
// The sandbox at its rate limit or briefly down (429, 5xx, 529 overloaded)
// is a wait of the job (ModelBusy, canva/stepError.ts), never a spent try
// (QA 22 Nov 2026, P54-02: three passes of outage after the clip was paid
// for ended the video).
import { anthropicFetch } from "../../_shared/anthropic.ts";
import type { CostContext } from "../../_shared/cost/context.ts";
import { ModelBusy } from "../../_shared/media/modelBusy.ts";
import { ProviderKeyMissing } from "../../_shared/paid/index.ts";

const BETA = "managed-agents-2026-04-01";
const ENVIRONMENT = "socialytics-video";
const AGENT = "Socialytics video assembly";
const MODEL = "claude-haiku-5-5";
const SUPABASE_HOST = new URL(Deno.env.get("SUPABASE_URL") ?? "https://rwouwxqggjjacbpbhqsn.supabase.co").host;
/** A join costs about a cent; the cap only stops a session that goes wrong. */
const SESSION_CAP_CENTS = "100";

const SYSTEM =
  "You assemble videos for a scheduled job. Every message holds one bash script: everything between the line <script> and the line </script>, without those two tag lines. " +
  "Write it to a file and run it once with bash, exactly as given, allowing up to 900 seconds. Do not edit it, split it or run anything else. " +
  "Then reply with only the last line it printed. If it fails, reply FAILED: followed by the last lines of its output.";

const HEADERS = { "Content-Type": "application/json", "anthropic-beta": BETA };

/** One call of the Managed Agents API, through the paying desk (which adds the key and records any usage it reports). */
async function call<T = any>(cost: CostContext, method: string, path: string, body?: unknown): Promise<T> {
  let resp: Response;
  try {
    resp = await anthropicFetch(cost, path, { method, headers: HEADERS, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    // No key is the plain error it always was: the job tries again.
    if (e instanceof ProviderKeyMissing) throw new Error("ANTHROPIC_API_KEY is not set.");
    throw e;
  }
  const text = await resp.text();
  if (!resp.ok) {
    const message = `Hosted sandbox ${method} ${path.split("?")[0]} ${resp.status}: ${text.slice(0, 300)}`;
    throw resp.status === 429 || resp.status >= 500 ? new ModelBusy(message) : new Error(message);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

async function findByName(cost: CostContext, path: string, name: string): Promise<any | null> {
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const res: any = await call(cost, "GET", `${path}?limit=100${after ? `&after_id=${after}` : ""}`);
    const hit = (res.data ?? []).find((x: any) => x.name === name && !x.archived_at);
    if (hit) return hit;
    if (!res.has_more || !res.last_id) return null;
    after = res.last_id;
  }
  return null;
}

let runtime: { environmentId: string; agentId: string } | null = null;

/** The environment and agent, created on first use under the app's own key. */
export async function ensureRuntime(cost: CostContext): Promise<{ environmentId: string; agentId: string }> {
  if (runtime) return runtime;
  let env = await findByName(cost, "/v1/environments", ENVIRONMENT);
  if (!env) {
    env = await call(cost, "POST", "/v1/environments", {
      name: ENVIRONMENT,
      description: "Socialytics video posts: joins cover, footage and end card with ffmpeg",
      config: {
        type: "cloud",
        // Inputs and the result only move between this sandbox and the app's storage.
        networking: { type: "limited", allow_package_managers: true, allowed_hosts: [SUPABASE_HOST] },
        packages: { type: "packages", apt: ["ffmpeg"] },
      },
    });
  }
  let agent = await findByName(cost, "/v1/agents", AGENT);
  if (!agent) {
    agent = await call(cost, "POST", "/v1/agents", {
      name: AGENT,
      model: MODEL,
      system: SYSTEM,
      tools: [{
        type: "agent_toolset_20260401",
        default_config: { enabled: false, permission_policy: { type: "always_allow" } },
        configs: [{ name: "bash", enabled: true }, { name: "write", enabled: true }],
      }],
      metadata: { app: "socialytics" },
    });
  }
  runtime = { environmentId: env.id, agentId: agent.id };
  return runtime;
}

/**
 * Start one session that runs the script. Returns the session id. `cost` is
 * who the session is for (the video job's client and step); the environment
 * and agent made on first use go under the same context and cost nothing.
 */
export async function startScript(cost: CostContext, script: string, title: string): Promise<string> {
  const { environmentId, agentId } = await ensureRuntime(cost);
  const session: any = await call(cost, "POST", "/v1/sessions", {
    agent: { type: "agent", id: agentId },
    environment_id: environmentId,
    title,
    budget: { type: "limit", max_list_cost: { amount: SESSION_CAP_CENTS, currency: "USD" } },
  });
  await call(cost, "POST", `/v1/sessions/${session.id}/events`, {
    events: [{ type: "user.message", content: [{ type: "text", text: `<script>\n${script}\n</script>` }] }],
  });
  return session.id;
}

export type ScriptState = { state: "running" } | { state: "finished"; reply: string } | { state: "failed"; reason: string };

/** The session's events, oldest first: every page, up to a bound a one-script session never comes near. */
async function readEvents(cost: CostContext, sessionId: string): Promise<any[]> {
  const out: any[] = [];
  let page: string | null = null;
  for (let i = 0; i < 10; i++) {
    const res: any = await call(cost, "GET", `/v1/sessions/${sessionId}/events?limit=200${page ? `&page=${encodeURIComponent(page)}` : ""}`);
    out.push(...(res.data ?? []));
    page = typeof res.next_page === "string" && res.next_page ? res.next_page : null;
    if (!page) break;
  }
  return out;
}

/** What a session.error event says, in a few words. */
function errorText(e: any): string {
  const err = e?.error && typeof e.error === "object" ? e.error : e;
  const text = [err?.message, err?.type, e?.message].find((x) => typeof x === "string" && x.trim());
  return typeof text === "string" ? text.trim().slice(0, 200) : "";
}

/**
 * Whether the session has finished, and what it replied.
 *
 * The session object has no stop reason: its `status` is only idle, running,
 * rescheduling or terminated. Why a session went idle is on its newest
 * `session.status_idle` event (`stop_reason.type`: end_turn, requires_action,
 * retries_exhausted or budget_reached). A session is idle before it picks up
 * the script too, so only events after the script count. QA 22 Nov 2026,
 * P53-04: a session that ended its turn without a word was read as running on
 * every check, and the join waited on it until the job's time limit.
 */
export async function checkScript(cost: CostContext, sessionId: string): Promise<ScriptState> {
  const session: any = await call(cost, "GET", `/v1/sessions/${sessionId}`);
  if (session.status === "running" || session.status === "rescheduling") return { state: "running" };
  const events = await readEvents(cost, sessionId);
  const sent = events.map((e: any) => e?.type).lastIndexOf("user.message");
  const turn = sent >= 0 ? events.slice(sent + 1) : events;
  const replies = turn.filter((e: any) => e?.type === "agent.message")
    .map((e: any) => (e.content ?? []).map((c: any) => c?.text ?? "").join(" ").trim()).filter(Boolean);
  const reply = replies[replies.length - 1] ?? "";
  const error = turn.filter((e: any) => e?.type === "session.error").map(errorText).filter(Boolean).pop();
  const because = error ? `: ${error}` : ".";

  if (session.status === "terminated" || turn.some((e: any) => e?.type === "session.status_terminated")) {
    return reply ? { state: "finished", reply } : { state: "failed", reason: `The sandbox ended without an answer${because}` };
  }
  const idle = turn.filter((e: any) => e?.type === "session.status_idle").pop();
  const stop = typeof idle?.stop_reason?.type === "string" ? idle.stop_reason.type : "";
  // Idle with no idle event since the script: it has not picked the script up yet (its container is starting).
  if (!stop) return { state: "running" };
  if (stop === "end_turn") {
    return reply ? { state: "finished", reply } : { state: "failed", reason: `The sandbox ended its turn without an answer${because}` };
  }
  if (stop === "retries_exhausted") return { state: "failed", reason: `The sandbox gave up after repeated errors${because}` };
  if (stop === "budget_reached") return { state: "failed", reason: `The sandbox reached its spending cap of $${Number(SESSION_CAP_CENTS) / 100} before it finished.` };
  // Every tool is always allowed, so nothing will ever answer what a session waiting on an action waits for.
  if (stop === "requires_action") return { state: "failed", reason: `The sandbox stopped to wait for an approval it should never need${because}` };
  return { state: "failed", reason: `The sandbox stopped (${stop})${because}` };
}

/** Sessions are not kept once read. */
export async function endScript(cost: CostContext, sessionId: string): Promise<void> {
  await call(cost, "DELETE", `/v1/sessions/${sessionId}`).catch(() => undefined);
}
