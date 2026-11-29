// @vitest-environment node
// What advance-creative-plan does with a frame's submitted image job on each tick (QA 22 Nov 2026, P37-03): a job
// Higgsfield answers is completed or failed; one whose look-up keeps failing is asked again, and given up once it is
// two hours old, so its frame never shows "rendering" for ever. The step lives in stale.ts so this test runs the code
// the function runs.
import { describe, expect, it } from "vitest";
import { STALE_SUBMITTED_MS, settleSubmitted, type SubmittedJob } from "../../functions/advance-creative-plan/stale";

const MADE = Date.parse("2026-11-29T08:00:00Z");
const job: SubmittedJob = { id: "j1", status: "submitted", request_id: "hf-1", created_at: new Date(MADE).toISOString(), error: null, output_url: null };

function deps(check: () => Promise<{ status: string; url?: string | null; error?: string | null }>, now: number) {
  const updates: Array<Record<string, unknown>> = [];
  return {
    updates,
    d: { check, store: async (url: string) => `stored:${url}`, update: async (patch: Record<string, unknown>) => { updates.push(patch); }, now: () => now },
  };
}

describe("a frame's submitted image job", () => {
  it("is completed with the stored image when Higgsfield has it", async () => {
    const { d, updates } = deps(async () => ({ status: "completed", url: "https://hf/img.png" }), MADE + 60_000);
    const out = await settleSubmitted(job, d);
    expect(out).toMatchObject({ status: "completed", output_url: "stored:https://hf/img.png" });
    expect(updates[0]).toMatchObject({ status: "completed", output_url: "stored:https://hf/img.png" });
  });

  it("is failed with Higgsfield's reason when the render failed", async () => {
    const { d } = deps(async () => ({ status: "failed", error: "nsfw" }), MADE + 60_000);
    expect(await settleSubmitted(job, d)).toMatchObject({ status: "failed", error: "nsfw" });
  });

  it("is asked again next tick while its look-up fails and it is young", async () => {
    const { d, updates } = deps(async () => { throw new Error("lookup_failed"); }, MADE + STALE_SUBMITTED_MS - 1);
    expect(await settleSubmitted(job, d)).toMatchObject({ status: "submitted" });
    expect(updates).toEqual([]);
  });

  it("is given up once its look-up still fails after two hours (lookup_failed, or completed with no file)", async () => {
    const { d, updates } = deps(async () => { throw new Error("completed without a url"); }, MADE + STALE_SUBMITTED_MS + 1);
    const out = await settleSubmitted(job, d);
    expect(out).toMatchObject({ status: "failed", error: "The image service could not say where this image stands." });
    expect(updates[0]).toMatchObject({ status: "failed" });
  });

  it("stays submitted while Higgsfield says it is still rendering", async () => {
    const { d, updates } = deps(async () => ({ status: "processing" }), MADE + STALE_SUBMITTED_MS + 1);
    expect(await settleSubmitted(job, d)).toMatchObject({ status: "submitted" });
    expect(updates).toEqual([]);
  });

  // QA hunt 29 Nov 2026 (AC-1): the download used to sit inside the same catch as the look-up.
  it("is asked again when the finished image cannot be downloaded, and given up after two hours", async () => {
    const fail = { check: async () => ({ status: "completed", url: "https://hf/img.png" }), store: async () => { throw new Error("The rendered image could not be fetched [403]."); } };
    const young = deps(fail.check, MADE + 10 * 60_000);
    expect(await settleSubmitted(job, { ...young.d, store: fail.store })).toMatchObject({ status: "submitted" });
    const old = deps(fail.check, MADE + STALE_SUBMITTED_MS + 1);
    expect(await settleSubmitted(job, { ...old.d, store: fail.store })).toMatchObject({ status: "failed", error: "The image service could not say where this image stands." });
  });
});
