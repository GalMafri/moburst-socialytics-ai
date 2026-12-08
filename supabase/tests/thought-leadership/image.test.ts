// @vitest-environment node
// A piece's image (thought-leadership/imageJob.ts, the tl_image job): it acts
// for a user who can still reach the client, calls generate-post-image with
// the person, stores the returned image and saves a new version, which
// approval follows. Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.7 and 9.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import { type CallEnv, callFunction, type CallResult } from "../../functions/_shared/invoke.ts";
import { DEFER_MINUTES, IMAGE_TIMEOUT_MS, runTlImage } from "../../functions/thought-leadership-jobs/imageJob.ts";
import { IMAGE_BUCKET } from "../../functions/thought-leadership/common.ts";
import { loadPersonLook } from "../../functions/_shared/design-prompts/personLook.ts";
import { resolveBrandContext } from "../../functions/generate-post-image/design-prompts/resolveBrand.ts";

const NOW = new Date("2026-11-30T09:00:00.000Z");
const BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
const DATA_URL = `data:image/png;base64,${Buffer.from(BYTES).toString("base64")}`;
const ENV: CallEnv = { url: "https://project.test", serviceKey: "service-key", secret: "op-secret", actAs: null };

type Seed = { piece?: Record<string, unknown>; person?: Record<string, unknown>; access?: string[]; files?: string[]; spend?: boolean };

function seed(o: Seed = {}) {
  const access = new Set(o.access ?? ["u1", "u-person", "u-adder"]);
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: o.spend === false ? "false" : "true" }],
    clients: [{
      id: "c1", name: "Acme", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true,
      design_style_synthesis: { color_usage: "Acme navy with one orange accent" }, design_references: ["c1/acme-ref.png"],
    }],
    tl_people: [{ id: "p1", client_id: "c1", full_name: "Dana Levi", archived_at: null, auto_draft: true, user_id: "u-person", created_by: "u-adder", look: null, ...(o.person ?? {}) }],
    tl_pieces: [{
      id: "piece-1", person_id: "p1", client_id: "c1", kind: "post", status: "draft", topic: "Incident response", angle: "Response time tells you more than alert counts",
      title: null, hook: "I stopped trusting alert counts.", body: "Timing each response told me more than any dashboard.", sections: null, hashtags: ["#security"],
      image_path: null, image_source: "pending", current_version_id: "v1", approved_version_id: null, claim_job_id: null, ...(o.piece ?? {}),
    }],
    tl_piece_versions: [{
      id: "v1", piece_id: "piece-1", client_id: "c1", title: null, hook: "I stopped trusting alert counts.", body: "Timing each response told me more than any dashboard.",
      sections: null, hashtags: ["#security"], image_path: null, by: "u1", at: "2026-11-30T08:00:00.000Z", reason: "draft",
    }],
    scheduled_jobs: [{ id: "job-img", kind: "tl_image", client_id: "c1", status: "running", payload: { piece_id: "piece-1", person_id: "p1" } }],
  }, {
    files: { [IMAGE_BUCKET]: o.files ?? [] },
    rpc: { user_can_access_client: (a) => a._client === "c1" && access.has(String(a._user)) },
  });
}

function job(payload: Record<string, unknown> = {}, extra: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: "job-img", kind: "tl_image", client_id: "c1", schedule_id: null, occurrence: null, priority: 45, stagger_seconds: 0, status: "running", phase: null,
    report_id: null, attempts: 1, max_attempts: 3, available_at: NOW.toISOString(), lease_until: null, reason: null, result: null,
    payload: { piece_id: "piece-1", person_id: "p1", requested_by: "u1", requested_by_staff: true, ...payload }, created_at: NOW.toISOString(), started_at: null, finished_at: null,
    ...extra,
  };
}

const ok = (data: unknown): CallResult => ({ ok: true, status: 200, data, text: JSON.stringify(data) });
const fail = (status: number, data: unknown): CallResult => ({ ok: false, status, data, text: JSON.stringify(data) });

function fakeCall(answer: (body: Record<string, unknown>) => CallResult | Promise<CallResult> = () => ok({ image_url: DATA_URL, rendered_by: "gemini" })) {
  const calls: Array<{ name: string; body: Record<string, unknown>; env: CallEnv }> = [];
  const call = (async (name: string, body: unknown, env: CallEnv) => {
    calls.push({ name, body: body as Record<string, unknown>, env });
    return await answer(body as Record<string, unknown>);
  }) as typeof callFunction;
  return { call, calls };
}

const deps = (call: typeof callFunction, extra: Record<string, unknown> = {}) => ({ call, env: ENV, now: () => NOW, ...extra });
const piece = (m: ReturnType<typeof seed>) => m.rows("tl_pieces").find((r) => r.id === "piece-1")!;
const versions = (m: ReturnType<typeof seed>) => m.rows("tl_piece_versions");

describe("runTlImage", () => {
  it("calls generate-post-image with the person, stores the decoded image and saves a new version", async () => {
    const m = seed();
    const { call, calls } = fakeCall();
    const out = await runTlImage(m.db, job(), deps(call));
    expect(out).toMatchObject({ status: "done" });

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("generate-post-image");
    expect(Object.keys(calls[0].body).sort()).toEqual(["client_id", "format", "headline", "image_style", "person_id", "platform", "post", "prompt", "variant_angle", "variant_index"]);
    // QA 2 Dec 2026, TL images: a five-word hook is the headline; the place in the plan moves the references.
    expect(calls[0].body).toMatchObject({ headline: "I stopped trusting alert counts", variant_index: 0, image_style: "card" });
    expect(calls[0].body).toMatchObject({ client_id: "c1", platform: "linkedin", format: "single_image", person_id: "p1", post: { copy: expect.stringContaining("I stopped trusting alert counts.") } });
    expect(String(calls[0].body.prompt)).toMatch(/Incident response/);
    // It acts for the user who asked, with a request bounded in time.
    expect(calls[0].env).toMatchObject({ url: ENV.url, serviceKey: ENV.serviceKey, secret: ENV.secret, actAs: "u1" });
    expect(typeof calls[0].env.fetchImpl).toBe("function");

    expect(m.files(IMAGE_BUCKET)).toEqual(["c1/tl/piece-1-1.png"]);
    const stored = await m.db.storage.from(IMAGE_BUCKET).download("c1/tl/piece-1-1.png");
    expect(new Uint8Array(await (stored.data as Blob).arrayBuffer())).toEqual(BYTES);

    const added = versions(m).filter((v) => v.id !== "v1");
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      piece_id: "piece-1", client_id: "c1", hook: "I stopped trusting alert counts.", body: "Timing each response told me more than any dashboard.", hashtags: ["#security"],
      image_path: "c1/tl/piece-1-1.png", reason: "new_image", by: "u1",
    });
    expect(piece(m)).toMatchObject({ status: "draft", image_path: "c1/tl/piece-1-1.png", image_source: "generated", current_version_id: added[0].id });
  });

  it("takes the next free number in the piece's folder, and asks for an article's cover", async () => {
    const m = seed({ piece: { kind: "article", title: "Why response time beats alert counts" }, files: ["c1/tl/piece-1-1.png", "c1/tl/piece-1-2.png", "c1/tl/piece-10-7.png"] });
    const { call, calls } = fakeCall();
    await runTlImage(m.db, job(), deps(call));
    expect(calls[0].body).toMatchObject({ format: "article" });
    expect(String((calls[0].body.post as { copy: string }).copy)).toContain("Why response time beats alert counts");
    expect(piece(m).image_path).toBe("c1/tl/piece-1-3.png");
  });

  it("treats a first-pipeline refusal as no image: image_source none, logged, done", async () => {
    const m = seed();
    const { call } = fakeCall(() => fail(500, { error: "Prepare a new creative direction from the client’s social references before rendering.", code: "reference_pipeline_v1" }));
    const out = await runTlImage(m.db, job(), deps(call));
    expect(out).toMatchObject({ status: "done", reason: expect.stringMatching(/reference_pipeline_v1/) });
    expect(piece(m)).toMatchObject({ image_source: "none", image_path: null, current_version_id: "v1" });
    expect(versions(m)).toHaveLength(1);
    expect(m.files(IMAGE_BUCKET)).toEqual([]);
  });

  describe("approval follows the version", () => {
    it("sends an approved piece back to waiting for approval when staff asked", async () => {
      const m = seed({ piece: { status: "approved", approved_version_id: "v1" } });
      await runTlImage(m.db, job(), deps(fakeCall().call));
      expect(piece(m)).toMatchObject({ status: "waiting_approval", approved_version_id: "v1", image_source: "generated" });
      expect(piece(m).current_version_id).not.toBe("v1");
    });

    it.each(["approved", "waiting_approval"])("approves a %s piece at the new version when the linked person asked", async (status) => {
      const m = seed({ piece: { status, approved_version_id: status === "approved" ? "v1" : null, approved_by: null, approved_at: null } });
      await runTlImage(m.db, job({ requested_by: "u-person", requested_by_staff: false }), deps(fakeCall().call));
      const p = piece(m);
      expect(p.current_version_id).not.toBe("v1");
      expect(p).toMatchObject({ status: "approved", approved_version_id: p.current_version_id, approved_by: "u-person", approved_at: NOW.toISOString(), image_source: "generated" });
    });

    it("leaves a piece waiting for approval waiting when staff asked", async () => {
      const m = seed({ piece: { status: "waiting_approval", approved_version_id: null } });
      await runTlImage(m.db, job(), deps(fakeCall().call));
      expect(piece(m)).toMatchObject({ status: "waiting_approval", approved_version_id: null, image_source: "generated" });
    });

    it("leaves a draft a draft, whoever asked", async () => {
      const m = seed();
      await runTlImage(m.db, job({ requested_by: "u-person", requested_by_staff: false }), deps(fakeCall().call));
      expect(piece(m)).toMatchObject({ status: "draft", approved_version_id: null });
    });
  });

  it("looks again in two minutes while the piece is being drafted, without counting an attempt", async () => {
    const m = seed({ piece: { status: "drafting", claim_job_id: "job-draft" } });
    const { call, calls } = fakeCall();
    const out = await runTlImage(m.db, job(), deps(call));
    expect(DEFER_MINUTES).toBe(2);
    expect(out).toMatchObject({ status: "queued", deferred: true, available_at: new Date(NOW.getTime() + 2 * 60_000).toISOString() });
    expect(out.payload).toMatchObject({ piece_id: "piece-1", person_id: "p1", requested_by: "u1" });
    expect(calls).toHaveLength(0);
    expect(piece(m).image_source).toBe("pending");
  });

  it("does nothing for a piece no longer waiting for an image", async () => {
    const m = seed({ piece: { image_source: "uploaded", image_path: "c1/tl/piece-1-1.png" } });
    const { call, calls } = fakeCall();
    expect(await runTlImage(m.db, job(), deps(call))).toMatchObject({ status: "skipped", reason: "not_pending" });
    expect(calls).toHaveLength(0);
    expect(piece(m)).toMatchObject({ image_source: "uploaded", image_path: "c1/tl/piece-1-1.png" });
  });

  describe("who it acts for", () => {
    it("acts for the person's adder when the requester can no longer reach the client", async () => {
      const m = seed({ access: ["u-adder"] });
      const { call, calls } = fakeCall();
      await runTlImage(m.db, job(), deps(call));
      expect(calls[0].env.actAs).toBe("u-adder");
    });

    it("acts for the person's adder for scheduled work", async () => {
      const m = seed();
      const { call, calls } = fakeCall();
      await runTlImage(m.db, job({ requested_by: undefined, requested_by_staff: undefined, scheduled: true }), deps(call));
      expect(calls[0].env.actAs).toBe("u-adder");
    });

    it("ends with no image when nobody it could act for reaches the client", async () => {
      const m = seed({ access: [] });
      const { call, calls } = fakeCall();
      expect(await runTlImage(m.db, job(), deps(call))).toMatchObject({ status: "skipped", reason: "no_acting_user" });
      expect(calls).toHaveLength(0);
      expect(piece(m).image_source).toBe("none");
    });
  });

  describe("a failed call", () => {
    it("is retried while attempts remain, with the attempt counted", async () => {
      const m = seed();
      const { call } = fakeCall(() => fail(502, { error: "Gemini API error: 503" }));
      const out = await runTlImage(m.db, job({}, { attempts: 1, max_attempts: 3 }), deps(call));
      expect(out).toMatchObject({ status: "queued", reason: expect.stringMatching(/Gemini API error/) });
      expect(out.deferred).toBeUndefined();
      expect(out.payload).toMatchObject({ piece_id: "piece-1", person_id: "p1", requested_by: "u1" });
      expect(piece(m).image_source).toBe("pending");
    });

    it("after the last attempt fails, and the piece offers Upload image", async () => {
      const m = seed();
      const { call } = fakeCall(() => ok({ error: "no image" }));
      const out = await runTlImage(m.db, job({}, { attempts: 3, max_attempts: 3 }), deps(call));
      expect(out).toMatchObject({ status: "failed" });
      expect(piece(m).image_source).toBe("none");
      expect(versions(m)).toHaveLength(1);
    });

    it("gives up waiting after the timeout and is retried", async () => {
      expect(IMAGE_TIMEOUT_MS).toBe(120_000);
      const m = seed();
      const signals: Array<AbortSignal | null | undefined> = [];
      const hang = (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
        signals.push(init.signal);
        init.signal?.addEventListener("abort", () => reject(new Error("The request was aborted")));
      });
      const out = await runTlImage(m.db, job(), { call: callFunction, env: { ...ENV, fetchImpl: hang }, now: () => NOW, timeoutMs: 20 });
      expect(signals[0]).toBeDefined();
      expect(signals[0]?.aborted).toBe(true);
      expect(out).toMatchObject({ status: "queued", reason: expect.stringMatching(/abort/i) });
      expect(piece(m).image_source).toBe("pending");
    });
  });

  // Owner, 2 Dec 2026: designs come from the person. generate-post-image loads the person's look from person_id
  // (personLook.ts) and resolves the brand with it (resolveBrand.ts); this runs the same two steps on what tl_image sends.
  describe("the design comes from the person's look and the piece's topic", () => {
    async function designFrom(m: ReturnType<typeof seed>) {
      const seen: Array<{ prompt: string; synthesis: unknown; references: string[] }> = [];
      const { call } = fakeCall(async (body) => {
        const found = await loadPersonLook(m.db, String(body.person_id), String(body.client_id));
        if ("error" in found) throw new Error(found.error);
        const brand = await resolveBrandContext({ supabase: m.db, clientId: String(body.client_id), platform: "LinkedIn", person: found.look });
        seen.push({ prompt: String(body.prompt), synthesis: brand.synthesis, references: brand.designReferences });
        return ok({ image_url: DATA_URL });
      });
      expect(await runTlImage(m.db, job(), deps(call))).toMatchObject({ status: "done" });
      return seen[0];
    }

    it("uses the person's learned look, never the client's, with the piece's topic and point in the brief", async () => {
      const look = { synthesis: { color_usage: "Near-black with electric blue", source_count: 2 }, reference_paths: ["c1/people/p1/look-1-a.png", "c1/people/p1/look-1-b.png"] };
      const d = await designFrom(seed({ person: { look } }));
      expect(d.synthesis).toEqual(look.synthesis);
      expect(d.references).toEqual(look.reference_paths);
      expect(d.prompt).toContain("Topic: Incident response.");
      expect(d.prompt).toContain("Its point: Response time tells you more than alert counts.");
    });

    it("falls back to the client's look when the person has none", async () => {
      const d = await designFrom(seed({ person: { look: null } }));
      expect(d.synthesis).toEqual({ color_usage: "Acme navy with one orange accent" });
      expect(d.references).toEqual(["c1/acme-ref.png"]);
      expect(d.prompt).toContain("Topic: Incident response.");
    });
  });

  // 6 Dec 2026, owner: images "fully off-brand for that person"; the words were the topic's name, and people who post
  // photos were never offered a photo ("ask if they want an ai photo in xyz style").
  describe("the words and the style of the image", () => {
    const LONG = { hook: "After eleven years of pitching for free I finally changed how my agency wins new work.", topic: "Agency model" };
    function fakeAsk(answer: string | Error) {
      const asked: Array<{ cost: Record<string, unknown>; body: Record<string, unknown> }> = [];
      const ask = (async (cost: Record<string, unknown>, body: Record<string, unknown>) => {
        asked.push({ cost, body });
        if (answer instanceof Error) throw answer;
        return { text: answer, stopReason: "end_turn", raw: null };
      }) as never;
      return { ask, asked };
    }

    it("asks for one short statement of the post's point when the hook is long, tracked to the client, and uses it", async () => {
      const m = seed({ piece: LONG });
      const { call, calls } = fakeCall();
      const { ask, asked } = fakeAsk(JSON.stringify({ line: "Stop pitching for free" }));
      expect(await runTlImage(m.db, job(), deps(call, { ask }))).toMatchObject({ status: "done" });
      expect(asked).toHaveLength(1);
      expect(asked[0].cost).toMatchObject({ clientId: "c1", feature: "tl.image.line", executionId: "job-img" });
      const prompt = JSON.stringify(asked[0].body);
      expect(prompt).toContain("Dana Levi");
      expect(prompt).toContain("After eleven years of pitching");
      expect(calls[0].body).toMatchObject({ headline: "Stop pitching for free", image_style: "card" });
    });

    it("makes a picture with no words when the answer is long, is the topic, or the call fails", async () => {
      for (const answer of [JSON.stringify({ line: "Why every agency should stop pitching for free work today" }), JSON.stringify({ line: "Agency model" }), "not json", new Error("Anthropic API error 529")]) {
        const m = seed({ piece: LONG });
        const { call, calls } = fakeCall();
        const { ask } = fakeAsk(answer);
        expect(await runTlImage(m.db, job(), deps(call, { ask }))).toMatchObject({ status: "done" });
        expect(calls[0].body.headline).toBeNull();
      }
    });

    it("asks nothing when the hook is short already", async () => {
      const m = seed();
      const { call } = fakeCall();
      const { ask, asked } = fakeAsk(JSON.stringify({ line: "Unused" }));
      await runTlImage(m.db, job(), deps(call, { ask }));
      expect(asked).toHaveLength(0);
    });

    it("makes an AI photo, with no words and no call, when the job asks for one, and carries the style on a retry", async () => {
      const m = seed({ piece: LONG });
      const { call, calls } = fakeCall(() => fail(502, { error: "upstream" }));
      const { ask, asked } = fakeAsk(JSON.stringify({ line: "Unused" }));
      const out = await runTlImage(m.db, job({ style: "photo" }), deps(call, { ask }));
      expect(calls[0].body).toMatchObject({ image_style: "photo", headline: null });
      expect(asked).toHaveLength(0);
      expect(out.payload).toMatchObject({ style: "photo" });
    });
  });

  it("is skipped with spend off and leaves the piece pending", async () => {
    const m = seed({ spend: false });
    const { call, calls } = fakeCall();
    expect(await runTlImage(m.db, job(), deps(call))).toMatchObject({ status: "skipped", reason: "spend_off" });
    expect(calls).toHaveLength(0);
    expect(piece(m).image_source).toBe("pending");
  });

  it("keeps a piece someone changed during the call as it is, and removes the stored file", async () => {
    const m = seed();
    const { call } = fakeCall(() => {
      Object.assign(piece(m), { image_source: "uploaded", image_path: "c1/tl/piece-1-9.png" });
      return ok({ image_url: DATA_URL });
    });
    const out = await runTlImage(m.db, job(), deps(call));
    expect(out).toMatchObject({ status: "skipped", reason: "changed" });
    expect(piece(m)).toMatchObject({ image_source: "uploaded", image_path: "c1/tl/piece-1-9.png", current_version_id: "v1" });
    expect(m.files(IMAGE_BUCKET)).toEqual([]);
  });
});

// 8 Dec 2026 (look upgrade): a remake after a person's look is learned again never leaves a piece without its image.
describe("runTlImage: a remake after a look upgrade", () => {
  const REMAKE = { scheduled: true, upgrade: true, requested_by: undefined, requested_by_staff: undefined };

  it("a remake that fails keeps the image the piece had", async () => {
    const m = seed({ piece: { image_path: "c1/old.png" } });
    const { call } = fakeCall(() => fail(500, { error: "render failed" }));
    const out = await runTlImage(m.db, job(REMAKE, { attempts: 3, max_attempts: 3 }), deps(call));
    expect(out.status).toBe("failed");
    expect(piece(m)).toMatchObject({ image_source: "generated", image_path: "c1/old.png" });
  });

  it("a remake with nobody to act for keeps the image the piece had", async () => {
    const m = seed({ piece: { image_path: "c1/old.png" }, access: [] });
    const { call } = fakeCall();
    expect(await runTlImage(m.db, job(REMAKE), deps(call))).toMatchObject({ status: "skipped", reason: "no_acting_user" });
    expect(piece(m)).toMatchObject({ image_source: "generated", image_path: "c1/old.png" });
  });

  it("a remake that is stopped (spend switched off) gives the piece its image back", async () => {
    const m = seed({ piece: { image_path: "c1/old.png" }, spend: false });
    const { call, calls } = fakeCall();
    expect((await runTlImage(m.db, job(REMAKE), deps(call))).status).toBe("skipped");
    expect(calls).toHaveLength(0);
    expect(piece(m)).toMatchObject({ image_source: "generated", image_path: "c1/old.png" });
  });

  // Review 8 Dec 2026: an approval made while a remake ran must stand.
  it("a remake that finds the piece approved meanwhile keeps the approval and the old image", async () => {
    const m = seed({ piece: { status: "approved", approved_version_id: "v1", image_path: "c1/old.png" } });
    const { call } = fakeCall();
    const out = await runTlImage(m.db, job(REMAKE), deps(call));
    expect(out.status).toBe("skipped");
    expect(piece(m)).toMatchObject({ status: "approved", approved_version_id: "v1", image_source: "generated", image_path: "c1/old.png" });
    expect(versions(m)).toHaveLength(1);
    expect(m.files(IMAGE_BUCKET)).toEqual([]);
  });

  it("a remake of a waiting piece stays waiting", async () => {
    const m = seed({ piece: { status: "waiting_approval", image_path: "c1/old.png" } });
    const { call } = fakeCall();
    const out = await runTlImage(m.db, job(REMAKE), deps(call));
    expect(out.status).toBe("done");
    expect(piece(m)).toMatchObject({ status: "waiting_approval", image_source: "generated" });
    expect(piece(m).image_path).not.toBe("c1/old.png");
  });
});
