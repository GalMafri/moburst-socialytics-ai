// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
// The competitive pipeline's public_sources step (29 Nov 2026): a request for a
// set with no RivalIQ landscape (source "public") goes from start to
// public_sources, which puts every input the RivalIQ steps put and writes the
// same snapshots, then hands over to the real aggregate step. No RivalIQ read.
import { describe, expect, it } from "vitest";
import { competitivePipeline } from "../../../../functions/_shared/pipelines/definitions/competitive";
import { fakeDb } from "../../../support/lifecycleFakeDb";

const request = { report_id: "r1", client_id: "c1", client_name: "Olo", set_id: "s1", date_range_start: "2026-10-01", date_range_end: "2026-10-31", source: "public" };

function ctx(db: any) {
  const payloads = new Map<string, unknown>();
  const written: Array<{ key: string; value: any }> = [];
  return {
    payloads, written,
    value: {
      run: { input: { request }, started_at: "2026-11-29T10:00:00Z", mode: "shadow" },
      db, state: {} as Record<string, unknown>, poll: null, attempt: 1, now: () => new Date("2026-11-29T10:00:00Z"),
      env: () => undefined, signal: undefined,
      payloads: { get: async (k: string) => payloads.get(k) ?? null, put: async (k: string, v: unknown) => { payloads.set(k, v); } },
      output: { write: async (key: string, value: unknown) => { written.push({ key, value }); } },
    } as any,
  };
}

function db() {
  return fakeDb({
    clients: [{ id: "c1", name: "Olo", website_url: "https://olo.com", timezone: "America/New_York" }],
    competitors: [{ id: "k1", set_id: "s1", name: "Toast", website_url: "https://toasttab.com", is_selected: true, selected_rank: 1 }],
    social_profiles: [
      { id: "pc", client_id: "c1", competitor_id: null, platform: "instagram", handle: "olo", url: "https://www.instagram.com/olo/", followers: 1000, active: true, confirmed: true },
      { id: "pk", client_id: "c1", competitor_id: "k1", platform: "instagram", handle: "toast", url: "https://www.instagram.com/toast/", followers: 5000, active: true, confirmed: true },
    ],
    social_reads: ["pc", "pk"].map((p) => ({ id: `r-${p}`, profile_id: p, status: "done", window_start: "2026-08-31", window_end: "2026-11-29", posts: 2 })),
    social_posts: [
      { id: "a", profile_id: "pc", platform: "instagram", post_key: "a", published_at: "2026-10-05T10:00:00Z", url: "https://x/a", text: "a", format: "image", paid: null, media_url: null },
      { id: "b", profile_id: "pk", platform: "instagram", post_key: "b", published_at: "2026-10-06T10:00:00Z", url: "https://x/b", text: "b", format: "image", paid: null, media_url: null },
    ],
    social_post_metrics: [
      { post_id: "a", read_id: "r-pc", read_at: "2026-11-29T08:00:00Z", likes: 10, comments: 1, shares: 0, views: null, engagement: 11 },
      { post_id: "b", read_id: "r-pk", read_at: "2026-11-29T08:00:00Z", likes: 50, comments: 5, shares: 0, views: null, engagement: 55 },
    ],
    social_profile_snapshots: [{ profile_id: "pc", day: "2026-11-29", followers: 1000 }, { profile_id: "pk", day: "2026-11-29", followers: 5000 }],
  });
}

describe("public_sources", () => {
  it("is where a public request starts, and it hands every input to aggregate", async () => {
    const p = competitivePipeline({ rivaliq: () => { throw new Error("RivalIQ must not be read for a public request"); } });
    const c = ctx(db());
    expect(await p.steps.start(c.value)).toMatchObject({ type: "next", step: "public_sources" });
    const next = await p.steps.public_sources(c.value);
    expect(next).toMatchObject({ type: "next", step: "aggregate", state: { landscape_id: "public" } });
    for (const key of ["landscape", "rivaliq.companies", "rivaliq.metrics.summary", "rivaliq.metrics.previous", "rivaliq.metrics.timeseries", "rivaliq.metrics.audience", "rivaliq.socialposts", "linkedin.merged", "owned.collected", "posts.merged"]) {
      expect(c.payloads.has(key), key).toBe(true);
    }
    expect(c.written.map((w) => w.key)).toEqual(["snapshot.status", "snapshot.companies", "snapshot.metrics", "snapshot.socialposts"]);
    expect(c.written.every((w) => w.value.landscape_id === "public")).toBe(true);
    expect(c.written.find((w) => w.key === "snapshot.socialposts")!.value.payload).toMatchObject({ expected_windows: 1, failed_windows: 0 });

    c.value.state = (next as any).state;
    const agg = await p.steps.aggregate(c.value);
    expect(agg).toMatchObject({ type: "next", step: "analysis" });
    const aggregates: any = c.payloads.get("aggregates");
    expect(aggregates).toMatchObject({ metric_basis: "followers", time_zone: "America/New_York", total_posts_analyzed: 2 });
    const client = aggregates.companies.find((x: any) => x.is_client);
    expect(client.comparison_metrics.engagement_rate.current).toBeCloseTo(11 / 1 / 1000, 6);
  });

  it("every request starts at public_sources, one that still says rivaliq too (1 Dec 2026)", async () => {
    const p = competitivePipeline({});
    const c = ctx(db());
    c.value.run.input.request = { ...request, source: "rivaliq" };
    expect(await p.steps.start(c.value)).toMatchObject({ type: "next", step: "public_sources" });
    expect(p.steps.landscape).toBeUndefined();
  });
});
