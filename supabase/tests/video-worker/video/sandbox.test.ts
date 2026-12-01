// @vitest-environment node
// What a hosted sandbox session's state reads as (sandbox.ts, checkScript),
// over a fake Managed Agents API.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ModelBusy } from "../../../functions/_shared/media/modelBusy";

let sandbox: typeof import("../../../functions/video-worker/video/sandbox");
beforeAll(async () => {
  (globalThis as unknown as { Deno: unknown }).Deno = { env: { get: (k: string) => (k === "ANTHROPIC_API_KEY" ? "test-key" : undefined) } };
  sandbox = await import("../../../functions/video-worker/video/sandbox");
});
afterEach(() => vi.unstubAllGlobals());

/**
 * A fake Managed Agents API in the shapes the real one answers: the session
 * object (`status` only: idle, running, rescheduling, terminated; it has no
 * stop reason) and its event list, where `session.status_idle` carries the
 * `stop_reason`. `pages` splits the events over pages linked by `next_page`.
 */
const live = { session: {} as Record<string, unknown>, events: [] as unknown[], pages: 1, urls: [] as string[] };
function api(session: Record<string, unknown>, events: unknown[], pages = 1) {
  Object.assign(live, { session, events, pages, urls: [] });
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(String(url));
    live.urls.push(u.pathname + u.search);
    if (!u.pathname.endsWith("/events")) return new Response(JSON.stringify({ type: "session", id: "sesn_1", ...live.session }), { status: 200 });
    const size = Math.ceil(live.events.length / live.pages) || 1;
    const at = Number(u.searchParams.get("page")?.replace("page_", "") ?? 0);
    const data = live.events.slice(at * size, (at + 1) * size);
    const next = (at + 1) * size < live.events.length ? `page_${at + 1}` : null;
    return new Response(JSON.stringify({ data, next_page: next }), { status: 200 });
  });
}
const COST = { tool: "socialytics" as const, clientId: "c1", feature: "video.assemble", actor: "schedule" as const, executionId: "job-1" };
let n = 0;
const ev = (type: string, more: Record<string, unknown> = {}) => ({ id: `sevt_${++n}`, type, processed_at: "2026-12-01T10:00:00.000Z", ...more });
const asked = () => ev("user.message", { content: [{ type: "text", text: "<script>\n...\n</script>" }] });
const said = (text: string) => ev("agent.message", { content: [{ type: "text", text }] });
const running = () => ev("session.status_running");
const idle = (type: string) => ev("session.status_idle", { stop_reason: { type } });
const bash = () => [ev("span.model_request_start"), ev("agent.tool_use", { name: "bash", input: { command: "bash /tmp/job.sh" }, evaluated_permission: "allow" }), ev("agent.tool_result", { content: [{ type: "text", text: "COMPOSED 500000 8.0 1" }] }), ev("span.model_request_end", { is_error: false })];

describe("checkScript", () => {
  it("reads a session still at work as running", async () => {
    api({ status: "running" }, [asked(), running()]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
  });

  it("reads a rescheduling session as running", async () => {
    api({ status: "rescheduling" }, [asked(), running(), ev("session.status_rescheduled")]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
  });

  it("reads an idle session that has not picked up the script yet as running (its container is starting)", async () => {
    api({ status: "idle" }, [asked()]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
  });

  it("running, then ended with an answer: finished with the last answer", async () => {
    const events = [asked(), running(), ...bash()];
    api({ status: "running" }, events);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
    events.push(said("working"), said("COMPOSED 500000 8.0 1"), idle("end_turn"));
    live.session = { status: "idle" };
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "finished", reply: "COMPOSED 500000 8.0 1" });
  });

  it("running, then ended without an answer: failed at once, never running", async () => {
    // QA 22 Nov 2026 (P53-04): it was read as running on every check, so the join waited on it until the job's limit.
    // The session object carries no stop_reason, so the old check never saw the end.
    const events = [asked(), running(), ...bash()];
    api({ status: "running" }, events);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
    events.push(idle("end_turn"));
    live.session = { status: "idle" };
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "failed", reason: "The sandbox ended its turn without an answer." });
  });

  it("reads a session object's own stop_reason as nothing: only the idle event decides", async () => {
    api({ status: "idle", stop_reason: { type: "end_turn" } }, [asked()]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
  });

  it("a failure: retries exhausted after an error is failed, with the error's words", async () => {
    const events = [asked(), running()];
    api({ status: "running" }, events);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "running" });
    events.push(said("working"), ev("session.error", { error: { type: "model_overloaded_error", message: "The model is overloaded" } }), idle("retries_exhausted"));
    live.session = { status: "idle" };
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "failed", reason: "The sandbox gave up after repeated errors: The model is overloaded" });
  });

  it("a session that terminated without an answer is failed", async () => {
    api({ status: "terminated" }, [asked(), running(), ev("session.error", { error: { type: "unknown_error", message: "Container failed to start" } }), ev("session.status_terminated")]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "failed", reason: "The sandbox ended without an answer: Container failed to start" });
  });

  it("a session that terminated after its answer is finished", async () => {
    api({ status: "terminated" }, [asked(), running(), ...bash(), said("COMPOSED 500000 8.0 1"), idle("end_turn"), ev("session.status_terminated")]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "finished", reply: "COMPOSED 500000 8.0 1" });
  });

  it("a session paused at its spending cap is failed, not left running", async () => {
    api({ status: "idle" }, [asked(), running(), ...bash(), ev("session.usage", { list_cost: { amount: "100", currency: "USD" } }), idle("budget_reached")]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "failed", reason: "The sandbox reached its spending cap of $1 before it finished." });
  });

  it("a session waiting on an action nobody will answer is failed", async () => {
    api({ status: "idle" }, [asked(), running(), idle("requires_action")]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toMatchObject({ state: "failed" });
  });

  it("a stop for a reason it does not know is failed with that reason", async () => {
    api({ status: "idle" }, [asked(), running(), idle("something_new")]);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "failed", reason: "The sandbox stopped (something_new)." });
  });

  it("reads every page of events, so a late end is not missed", async () => {
    api({ status: "idle" }, [asked(), running(), ...bash(), said("COMPOSED 500000 8.0 1"), idle("end_turn")], 3);
    expect(await sandbox.checkScript(COST, "sesn_1")).toEqual({ state: "finished", reply: "COMPOSED 500000 8.0 1" });
    expect(live.urls.filter((u) => u.includes("/events"))).toEqual([
      "/v1/sessions/sesn_1/events?limit=200",
      "/v1/sessions/sesn_1/events?limit=200&page=page_1",
      "/v1/sessions/sesn_1/events?limit=200&page=page_2",
    ]);
  });
});

describe("the sandbox busy or briefly down", () => {
  for (const status of [429, 500, 503, 529]) {
    it(`is a wait (ModelBusy) when it answers ${status}`, async () => {
      // QA 22 Nov 2026 (P54-02): an outage of a few passes after the clip was paid for spent the job's tries and ended the video.
      vi.stubGlobal("fetch", async () => new Response("overloaded", { status }));
      const e = await sandbox.checkScript(COST, "s1").catch((x) => x);
      expect(e).toBeInstanceOf(ModelBusy);
      expect(e.message).toContain(String(status));
    });
  }

  it("is a plain error for a refusal (404)", async () => {
    vi.stubGlobal("fetch", async () => new Response("not found", { status: 404 }));
    const e = await sandbox.checkScript(COST, "s1").catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(ModelBusy);
  });
});
