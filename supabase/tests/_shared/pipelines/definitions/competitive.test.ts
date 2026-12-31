// @vitest-environment node
// The in-app competitive pipeline end to end, live (not a replay), through the
// real step runner and stores, from Socialytics' own profile reads (every set
// since 1 Dec 2026, when RivalIQ was taken out). The database holds the
// client's and its competitor's read profiles, posts and counts; Claude is a
// stand-in that answers with a stored analysis. Every write must land where
// its mode allows, and nothing but Claude is asked.
import { describe, expect, it } from "vitest";
import { buildCompetitivePayload } from "../../../../functions/_shared/reports/payloads";
import { makeRegistry } from "../../../../functions/_shared/pipelines/registry";
import { startPipelineRun } from "../../../../functions/_shared/pipelines/store";
import { drivePipeline, pipelineDb, testClock } from "../../../support/pipelineTestDriver";
import { competitivePipeline } from "../../../../functions/_shared/pipelines/definitions/competitive";
import { FX } from "../../../../fixtures/pipelines/moburst";
import { viaTestMeter } from "../../../paid/testMeter";

// deno-lint-ignore no-explicit-any
type Any = any;

const CLIENT = { id: "c1", name: "Olo", website_url: "https://olo.com", timezone: "America/New_York" };
const SET = { id: "s1", client_id: "c1", status: "analyzing", rivaliq_landscape_id: "612909", confirmed_at: "2026-09-01T00:00:00Z" };
const post = (id: string, profile: string, at: string) => ({ id, profile_id: profile, platform: "instagram", post_key: id, published_at: at, url: `https://www.instagram.com/p/${id}/`, text: `post ${id}`, format: "image", paid: null, media_url: null });
const metric = (post_id: string, read_id: string, likes: number) => ({ post_id, read_id, read_at: "2026-10-06T08:00:00Z", likes, comments: 2, shares: 0, views: null, engagement: likes + 2 });

function claude(answer: string, requests: Any[]) {
  return async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { requests.push(JSON.parse(String(init.body)).requests[0]); return new Response(JSON.stringify({ id: "batch-1" })); }
    if (url.endsWith("/results")) return new Response(JSON.stringify({ custom_id: requests[0].custom_id, result: { type: "succeeded", message: { content: [{ type: "text", text: answer }], stop_reason: "end_turn" } } }) + "\n");
    return new Response(JSON.stringify({ processing_status: "ended", results_url: `${url}/results` }));
  };
}

async function run(o: { mode: "shadow" | "app"; reportStatus?: string; preview?: (body: Any) => Promise<Any> }) {
  const clock = testClock("2026-10-07T07:15:04.906Z");
  const reportId = "report-live-1";
  const createdAt = clock.now().toISOString();
  const db = pipelineDb({
    competitive_reports: [{ id: reportId, client_id: "c1", set_id: "s1", status: o.reportStatus ?? "running", created_at: createdAt, date_range_start: "2026-09-01", date_range_end: "2026-09-30", report_data: {} }],
    rivaliq_snapshots: [],
    clients: [CLIENT],
    competitor_sets: [{ ...SET }],
    competitors: [{ id: "k1", set_id: "s1", client_id: "c1", name: "Toast", website_url: "https://toasttab.com", is_selected: true, selected_rank: 1 }],
    sprout_profiles: [],
    social_profiles: [
      { id: "pc", client_id: "c1", competitor_id: null, platform: "instagram", handle: "olo", url: "https://www.instagram.com/olo/", followers: 1000, active: true, confirmed: true },
      { id: "pk", client_id: "c1", competitor_id: "k1", platform: "instagram", handle: "toast", url: "https://www.instagram.com/toast/", followers: 5000, active: true, confirmed: true },
    ],
    social_reads: ["pc", "pk"].map((p) => ({ id: `r-${p}`, profile_id: p, status: "done", window_start: "2026-07-08", window_end: "2026-10-06", posts: 3, reason: null })),
    social_posts: [
      post("a1", "pc", "2026-09-03T15:00:00Z"), post("a2", "pc", "2026-09-17T15:00:00Z"), post("a0", "pc", "2026-08-20T15:00:00Z"),
      post("b1", "pk", "2026-09-05T15:00:00Z"), post("b2", "pk", "2026-09-25T15:00:00Z"), post("b0", "pk", "2026-08-22T15:00:00Z"),
    ],
    social_post_metrics: [metric("a1", "r-pc", 30), metric("a2", "r-pc", 50), metric("a0", "r-pc", 20), metric("b1", "r-pk", 300), metric("b2", "r-pk", 120), metric("b0", "r-pk", 90)],
    social_profile_snapshots: [{ profile_id: "pc", day: "2026-10-06", followers: 1000 }, { profile_id: "pk", day: "2026-10-06", followers: 5000 }],
    competitive_insight_feedback: [],
    competitive_learnings: [{ client_id: "c1", kind: "prefer", text: "Lead with LinkedIn ideas.", created_at: "2026-10-01T00:00:00Z" }],
  }, clock.now);
  const request = await buildCompetitivePayload({ supabase: db, client: CLIENT, reportId, attemptStartedAt: createdAt, set: SET, range: { start: "2026-09-01", end: "2026-09-30" } } as never);
  const requests: Any[] = [];
  const pipeline = competitivePipeline({ ...viaTestMeter(claude(JSON.stringify(FX.real_analysis), requests)), preview: o.preview ?? (async () => ({ ok: true, status: 200, data: {}, text: "" })) });
  const { run_id } = await startPipelineRun(db, { mode: o.mode, pipeline, clientId: "c1", realTable: "competitive_reports", realId: reportId, input: { range: { start: "2026-09-01", end: "2026-09-30" }, set_id: "s1", request }, dedupe: `${o.mode}:competitive:${reportId}` });
  const result = await drivePipeline(db, makeRegistry([pipeline]), run_id, { clock, env: (n: string) => (n === "ANTHROPIC_API_KEY" ? "ak" : undefined) });
  return { db, result, requests, request, reportId, createdAt };
}

const steps = (r: Awaited<ReturnType<typeof run>>) => r.result.calls.map((c) => c.step);

describe("the in-app competitive pipeline, live, from the profile reads", () => {
  it("goes from start to the public reads, a set once linked to RivalIQ too, and asks nothing but Claude", async () => {
    const r = await run({ mode: "shadow" });
    expect(r.request.source).toBe("public");
    expect(steps(r).slice(0, 3)).toEqual(["start", "public_sources", "aggregate"]);
    expect(steps(r)).not.toContain("landscape");
    expect(r.requests).toHaveLength(1);
  });

  it("sends the team's learned preferences with the analysis", async () => {
    const r = await run({ mode: "shadow" });
    const text = r.requests[0].params.messages[0].content as string;
    expect(text).toContain("Follow every one when you write gaps_for_client:\n- Prefer: Lead with LinkedIn ideas.");
    expect(r.request.team_preferences).toEqual(["Prefer: Lead with LinkedIn ideas."]);
  });

  it("shadow: writes only shadow storage", async () => {
    const r = await run({ mode: "shadow" });
    expect(r.result.outcome.status).toBe("done");
    expect(r.db.tables.competitive_reports[0]).toMatchObject({ status: "running", report_data: {} });
    expect(r.db.tables.rivaliq_snapshots).toEqual([]);
  });

  it("app: writes the real report and its snapshots, fenced to the attempt, on the followers basis", async () => {
    const r = await run({ mode: "app" });
    expect(r.result.outcome.status).toBe("done");
    const report = r.db.tables.competitive_reports[0];
    expect(report.status).not.toBe("running");
    expect(report.report_data).toMatchObject({ source: "public", aggregates: { metric_basis: "followers", source: "public" } });
    expect(r.db.tables.rivaliq_snapshots.map((s: Any) => s.endpoint).sort()).toEqual(["companies", "metrics", "socialposts", "status"]);
    for (const s of r.db.tables.rivaliq_snapshots) expect(s).toMatchObject({ report_id: r.reportId, attempt_started_at: r.createdAt, landscape_id: "public", client_id: "c1" });
  });

  it("app: copies every shown post's picture as soon as the report is written, and is done even when that is refused", async () => {
    const asked: Any[] = [];
    const r = await run({ mode: "app", preview: async (body) => { asked.push(...body.posts); return { ok: false, status: 500, data: null, text: "no" }; } });
    expect(r.result.outcome.status).toBe("done");
    expect(r.db.tables.competitive_reports[0].status).not.toBe("running");
    const urls = asked.map((p) => p.url);
    expect(urls.length).toBeGreaterThan(0);
    expect(new Set(urls).size).toBe(urls.length);
    const shadow: Any[] = [];
    await run({ mode: "shadow", preview: async (body) => { shadow.push(body); return { ok: true, status: 200, data: {}, text: "" }; } });
    expect(shadow).toEqual([]);
  });

  it("app: writes nothing once the dispatch has taken the report away", async () => {
    const r = await run({ mode: "app", reportStatus: "failed" });
    expect(r.result.outcome.status).toBe("done");
    expect(r.db.tables.competitive_reports[0]).toMatchObject({ status: "failed", report_data: {} });
    expect(r.db.tables.rivaliq_snapshots).toEqual([]);
  });
});

describe("competitivePipeline: the horizon of a wait", () => {
  it("is the run's own hours from its start, so a wait never holds the run longer than the run may last", () => {
    const run = { started_at: "2026-11-12T08:00:00.000Z", input: {} } as never;
    expect(competitivePipeline().waitHorizon!(run)!.toISOString()).toBe("2026-11-12T20:00:00.000Z");
  });
});
