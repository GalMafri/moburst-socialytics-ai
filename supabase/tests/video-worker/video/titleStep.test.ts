// @vitest-environment node
// The headline set as type (16 Dec 2026): the title step only marks the video, costs nothing and never
// draws; the headline is set on the frame while the video is put together, in the client's font or Inter.
import { describe, expect, it, vi } from "vitest";
import { advanceVideoJob } from "../../../functions/video-worker/video/advance";
import { type TitleDeps, loadWeights, pickFace, runTitle, runTitleCheck, scriptFamily, setAsType, setTitle } from "../../../functions/video-worker/video/titleStep";
import { videoFormat } from "../../../functions/_shared/video/formats";
import type { VideoJob } from "../../../functions/video-worker/video/steps";
import { jobRow } from "../../_shared/canva/jobRow";

const COPY = ["Fresh every morning"];
const V = { width: 1080, height: 1920 };
// Every character is half the size wide.
const faces = { advance: (t: string, s: number) => [...t].length * s * 0.5, drawable: (t: string) => t } as any;

function fakes(over: Partial<TitleDeps> = {}) {
  const calls: string[] = [];
  const deps: TitleDeps = {
    faces: async () => { calls.push("faces"); return { faces, used: "Poppins", asked: "Poppins", panel: "#16162a" }; },
    render: async (spec) => { calls.push(`render:${spec.width}x${spec.height}`); return new Uint8Array([1]); },
    store: async (path) => { calls.push(`store:${path}`); },
    ...over,
  };
  return { calls, deps };
}

async function pass(r: ReturnType<typeof jobRow>): Promise<boolean> {
  const step = (job: VideoJob) => {
    if (job.step === "title") return Promise.resolve(runTitle(job, "frame"));
    if (job.step === "title_check") return Promise.resolve(runTitleCheck(job, "frame"));
    return Promise.resolve("wait" as const);
  };
  return advanceVideoJob(r.admin, r.read() as VideoJob & { attempts: number }, step, () => true);
}

describe("the title step", () => {
  it("marks the headline to be set as type and moves on, with no paid call", async () => {
    const r = jobRow({ step: "title", input: { copy: COPY, brand_name: "Acme" } });
    await pass(r);
    expect(r.row).toMatchObject({ step: "frame", state: { hook_kind: "type", title_ok: true } });
    expect(setAsType(r.row.state)).toBe(true);
  });
  it("a video with no copy carries no headline", async () => {
    const r = jobRow({ step: "title", input: { copy: [], brand_name: "Acme" } });
    await pass(r);
    expect(r.row.step).toBe("frame");
    expect(r.row.state.hook_kind).toBeUndefined();
  });
  it("a job left at title_check from before the change has its headline set as type instead", async () => {
    const r = jobRow({ step: "title_check", input: { copy: COPY, brand_name: "Acme" }, state: { hooks: 1, hook_path: "c1/canva-finish/job-1/hook-1.png", hook_box: { x: 1, y: 2, width: 3, height: 4 } } });
    await pass(r);
    expect(r.row.step).toBe("frame");
    expect(r.row.state).toMatchObject({ hook_kind: "type", title_ok: true });
    expect(r.row.state.hook_path).toBeUndefined();
    expect(r.row.state.hook_box).toBeUndefined();
  });
  it("a job that drew and checked its headline before the change keeps it", async () => {
    const r = jobRow({ step: "title", input: { copy: COPY, brand_name: "Acme" }, state: { title_ok: true, hook_path: "c1/canva-finish/job-1/hook-1.png", hook_box: { x: 1, y: 2, width: 3, height: 4 } } });
    await pass(r);
    expect(r.row.state.hook_kind).toBeUndefined();
    expect(r.row.state.hook_path).toBe("c1/canva-finish/job-1/hook-1.png");
  });
});

describe("setting the headline on the frame", () => {
  const job = () => ({ id: "job-1", client_id: "c1", step: "assemble", input: { copy: COPY, brand_name: "Acme", text_style: "bold white, lower third" }, state: { hook_kind: "type", title_ok: true } }) as unknown as VideoJob;
  it("renders a frame-sized layer, stores it, and keeps its box and font with the job", async () => {
    const { calls, deps } = fakes();
    const j = job();
    const path = await setTitle(deps, j, { frame: V, format: videoFormat({}, "vertical"), logo: null, backing: null });
    expect(path).toBe("c1/canva-finish/job-1/title-1.png");
    expect(calls).toEqual(["faces", "render:1080x1920", "store:c1/canva-finish/job-1/title-1.png"]);
    expect(j.state).toMatchObject({ hook_path: path, hook_layer: V, title_font: { asked: "Poppins", used: "Poppins" }, title_backing: false, title_at_floor: false });
    expect(j.state.title_size).toBe(Math.round(0.055 * 1920));
    expect(j.state.hook_box.y + j.state.hook_box.height).toBeLessThanOrEqual(Math.round(1920 * 0.78));
  });
  it("a second setting stores a new layer and says it has a backing", async () => {
    const { deps } = fakes();
    const j = job();
    await setTitle(deps, j, { frame: V, format: videoFormat({}, "vertical"), logo: null, backing: null });
    const again = await setTitle(deps, j, { frame: V, format: videoFormat({}, "vertical"), logo: null, backing: { color: "#16162a" } });
    expect(again).toBe("c1/canva-finish/job-1/title-2.png");
    expect(j.state.title_backing).toBe(true);
  });
  it("keeps the font it was asked for and the one it used when they differ", async () => {
    const { deps } = fakes({ faces: async () => ({ faces, used: "Inter", asked: "Brand Sans", panel: "#16162a" }) });
    const j = job();
    await setTitle(deps, j, { frame: V, format: videoFormat({}, "vertical"), logo: null, backing: null });
    expect(j.state.title_font).toEqual({ asked: "Brand Sans", used: "Inter" });
  });
  it("a render error is the step's error, and nothing is kept", async () => {
    const { deps } = fakes({ render: vi.fn(async () => { throw new Error("resvg could not load"); }) });
    const j = job();
    await expect(setTitle(deps, j, { frame: V, format: videoFormat({}, "vertical"), logo: null, backing: null })).rejects.toThrow("resvg could not load");
    expect(j.state.hook_path).toBeUndefined();
  });
});

// A face that draws Latin letters only, as a Latin-only brand font or Inter does.
const latinOnly = { advance: faces.advance, drawable: (t: string) => t.replace(/[^\p{Script=Latin}\s\d\p{P}]/gu, "") } as any;

describe("the font a headline is set in", () => {
  it("a family served in one weight only stands in for the other", async () => {
    const one = new Uint8Array([7]);
    expect(await loadWeights(async (w) => { if (w === 700) throw new Error("Google Fonts has no Bebas Neue 700"); return one; })).toEqual({ 400: one, 700: one });
    await expect(loadWeights(async () => { throw new Error("no such family"); })).rejects.toThrow("no such family");
  });
  it("the client's font is used when it draws every letter", async () => {
    const got = await pickFace("Fresh every morning", "Poppins", async () => latinOnly);
    expect(got.used).toBe("Poppins");
  });
  it("a Hebrew headline the brand font cannot draw is set in a Hebrew font", async () => {
    expect(scriptFamily("פגיעה בעבודה?")).toBe("Noto Sans Hebrew");
    expect(scriptFamily("مرحبا")).toBe("Noto Sans Arabic");
    const got = await pickFace("פגיעה בעבודה?", "Poppins", async (family) => (family === "Noto Sans Hebrew" ? faces : latinOnly));
    expect(got.used).toBe("Noto Sans Hebrew");
  });
  it("a brand font that cannot be loaded gives way to Inter", async () => {
    const got = await pickFace("Fresh every morning", "Brand Sans", async (family) => { if (family === "Brand Sans") throw new Error("Google Fonts has no Brand Sans 400"); return latinOnly; });
    expect(got.used).toBe("Inter");
  });
  it("a headline whose letters no font draws is marked, so the final check stops it", async () => {
    const { deps } = fakes({ faces: async () => ({ faces: latinOnly, used: "Inter", asked: "Poppins", panel: "#16162a" }) });
    const j = { id: "job-1", client_id: "c1", step: "assemble", input: { copy: ["פגיעה בעבודה"], brand_name: "Acme", text_style: "" }, state: { hook_kind: "type" } } as unknown as VideoJob;
    await setTitle(deps, j, { frame: V, format: videoFormat({}, "vertical"), logo: null, backing: null });
    expect(j.state.title_missing_letters).toBe(true);
  });
});
