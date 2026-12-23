// @vitest-environment node
// Putting a video together with its headline set as type and its logo read (16 Dec 2026), through the worker's own
// passes (advance.ts) over a fake sandbox, fake storage and a fake renderer: the footage behind the headline is read
// once, the headline is set again on a backing only when it needs one, a logo lost on its footage gets a plate, and a
// headline drawn before the change keeps its old place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { (globalThis as { Deno?: unknown }).Deno = { env: { get: (k: string) => (k === "ANTHROPIC_API_KEY" ? "test-key" : undefined) } }; });
vi.mock("https://deno.land/std@0.168.0/encoding/base64.ts", () => ({ decode: () => new Uint8Array(), encode: () => "" }));

const sandbox = vi.hoisted(() => ({ started: [] as string[], ended: new Set<string>() }));
vi.mock("../../../functions/video-worker/video/sandbox.ts", () => ({
  startScript: vi.fn(async (_cost: unknown, script: string) => { sandbox.started.push(script); return `sess-${sandbox.started.length}`; }),
  // A footage read answers that its frames were cut; a join, that the video was made in the vertical frame.
  checkScript: vi.fn(async (_cost: unknown, id: string) => {
    const script = sandbox.started[Number(id.slice(5)) - 1];
    return { state: "finished", reply: script.includes("GROUNDS") ? "GROUNDS 4" : "COMPOSED 500000 8.0 1 1080x1920" };
  }),
  endScript: vi.fn(async (_cost: unknown, id: string) => { sandbox.ended.add(id); }),
}));
vi.mock("../../../functions/_shared/anthropic.ts", () => ({
  anthropicMessages: vi.fn(async () => ({ text: '{"writing":[]}', stopReason: "end_turn", raw: null })),
  anthropicFetch: vi.fn(),
}));
// The renderer: every character half the size wide; what it rendered is counted.
const rendered = vi.hoisted(() => ({ specs: [] as Array<Spec> }));
vi.mock("../../../functions/_shared/render/layers", () => ({
  Faces: class {
    files: Uint8Array[] = [];
    constructor(public defaultFamily: string) {}
    advance(text: string, size: number) { return [...text].length * size * 0.5; }
    drawable(text: string) { return text; }
  },
  renderLayers: vi.fn(async (_db: unknown, spec: Spec) => { rendered.specs.push(spec); return new Uint8Array([1]); }),
}));
vi.mock("../../../functions/_shared/render/fonts", () => ({ fontBytes: vi.fn(async () => new Uint8Array([2])) }));
// The footage under a place: bright (a white desk) or dark (a night street).
const footage = vi.hoisted(() => ({ rgb: [244, 243, 240] as [number, number, number] }));
vi.mock("https://deno.land/x/imagescript@1.3.0/mod.ts", () => ({
  Image: {
    decode: async () => {
      const bitmap = new Uint8ClampedArray(20 * 10 * 4);
      for (let i = 0; i < 200; i++) bitmap.set([...footage.rgb, 255], i * 4);
      return { width: 20, height: 10, bitmap };
    },
  },
}));
// A white wordmark: lost on a white desk.
vi.mock("../../../functions/_shared/lifecycle/imaging", () => ({ logoWhole: vi.fn(async () => ({ inks: [[255, 255, 255]] })) }));

import { runVideoStep, type VideoJob } from "../../../functions/video-worker/video/steps";
import { advanceVideoJob } from "../../../functions/video-worker/video/advance";
import type { Spec } from "../../../functions/_shared/render/layers";
import { hookPlacement } from "../../../functions/_shared/video/compose";
import { jobRow } from "../../_shared/canva/jobRow";

const NOW = Date.parse("2026-12-16T10:00:00.000Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sandbox.started.length = 0; sandbox.ended.clear(); rendered.specs.length = 0; footage.rgb = [244, 243, 240];
});
afterEach(() => { vi.useRealTimers(); });

/** A PNG's first bytes, enough for its size to be read (picture/headers.ts pngSize). */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

function world(r: ReturnType<typeof jobRow>) {
  const stored: string[] = [];
  const admin = {
    from(table: string) {
      if (table === "clients") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { brand_identity: { font_family: "Poppins", primary_color: "#1b2a4a", secondary_color: "#ff6259", accent_color: "#48d16e" } }, error: null }) }) }) };
      if (table === "design_brand_settings") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      return r.admin.from(table);
    },
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([png(600, 200)]), error: null }),
        upload: async (path: string) => { stored.push(path); return { error: null }; },
        createSignedUploadUrl: async () => ({ data: { signedUrl: "https://example.test/upload" }, error: null }),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://example.test/${path}` } }),
      }),
    },
  };
  return { admin, stored };
}

async function passes(r: ReturnType<typeof jobRow>, admin: unknown, n: number) {
  for (let pass = 0; pass < n && r.row.status === "running" && r.row.step === "assemble"; pass++) {
    await advanceVideoJob(admin, r.read() as VideoJob & { attempts: number }, (job) => runVideoStep(admin, job), () => true);
    vi.setSystemTime(Date.now() + 31_000);
  }
}

const placement = { anchor: "center", width: 0.2, top: 0.05 };
const typed = (over: Record<string, unknown> = {}) => jobRow({
  step: "assemble",
  state: { footage_path: "c1/canva-finish/job-1/clip.mp4", hook_kind: "type", title_ok: true },
  input: { brand_name: "Acme", copy: ["Fresh every morning"], text_style: "bold white, lower third", show_logo: false, logo_size: [600, 200], logo_path: "c1/logo.png", placement, ...over },
});
const joinScript = () => sandbox.started.find((s) => s.includes("COMPOSED"))!;

describe("a headline set as type at assembly", () => {
  it("on bright footage: read once, set again on its backing, and laid where it was set", async () => {
    const r = typed();
    const { admin } = world(r);
    await passes(r, admin, 4);
    const s = r.row.state as Record<string, any>;
    expect(r.row.step).toBe("assemble_wait");
    expect(s).toMatchObject({ title_needs_backing: true, title_backing: true, titles: 2, hook_path: "c1/canva-finish/job-1/title-2.png", repairs: true });
    // One footage read and one join; the read's session is ended.
    expect(sandbox.started.filter((x) => x.includes("GROUNDS"))).toHaveLength(1);
    expect(sandbox.started).toHaveLength(2);
    expect(sandbox.ended.has("sess-1")).toBe(true);
    // Rendered twice: plain, then on its panel in the client's darkest brand color.
    expect(rendered.specs).toHaveLength(2);
    expect(rendered.specs[1].layers[0]).toMatchObject({ type: "panel", fill: "#1b2a4a" });
    const b = s.hook_box;
    expect(joinScript()).toContain(`crop=${b.width}:${b.height}:${b.x}:${b.y}`);
    expect(joinScript()).toContain(`overlay=${b.x}:${b.y}`);
  });

  it("on dark footage: set once, with no backing", async () => {
    footage.rgb = [20, 22, 30];
    const r = typed();
    const { admin } = world(r);
    await passes(r, admin, 4);
    expect(r.row.state).toMatchObject({ title_needs_backing: false, title_backing: false, titles: 1, hook_path: "c1/canva-finish/job-1/title-1.png" });
    expect(rendered.specs).toHaveLength(1);
  });

  it("a pass that comes back after the read never reads the footage or sets the headline again", async () => {
    const r = typed();
    const { admin } = world(r);
    await passes(r, admin, 4);
    const before = { started: sandbox.started.length, rendered: rendered.specs.length };
    r.row.step = "assemble";
    await passes(r, admin, 1);
    expect(sandbox.started.filter((x) => x.includes("GROUNDS"))).toHaveLength(1);
    expect(rendered.specs).toHaveLength(before.rendered);
    expect(sandbox.started).toHaveLength(before.started + 1);
  });
});

describe("a headline drawn before the change", () => {
  it("keeps its old place at assembly and is never set as type", async () => {
    const hook_box = { x: 100, y: 900, width: 800, height: 200 };
    const r = jobRow({
      step: "assemble",
      state: { footage_path: "c1/canva-finish/job-1/clip.mp4", title_ok: true, hook_path: "c1/canva-finish/job-1/hook-1.png", hook_box, hook_layer: { width: 1088, height: 1936 } },
      input: { brand_name: "Acme", copy: ["Fresh every morning"], text_style: "bold white, lower third", show_logo: false, logo_size: [600, 200], logo_path: "c1/logo.png", placement },
    });
    const { admin } = world(r);
    await passes(r, admin, 2);
    const at = hookPlacement(hook_box, { width: 1088, height: 1936 }, "bold white, lower third", 0, { width: 1080, height: 1920 });
    expect(r.row.step).toBe("assemble_wait");
    expect(rendered.specs).toHaveLength(0);
    expect(sandbox.started).toHaveLength(1);
    expect(joinScript()).toContain(`overlay=${at.x}:${at.y}`);
    expect((r.row.state as Record<string, unknown>).title_ground).toBeUndefined();
  });
});

describe("a one-file logo lost on its footage", () => {
  it("is read, carried on a plate, and the plate is what the join places", async () => {
    const r = typed({ show_logo: true, copy: [] });
    const { admin, stored } = world(r);
    await passes(r, admin, 4);
    const s = r.row.state as Record<string, any>;
    expect(r.row.step).toBe("assemble_wait");
    expect(s.logo_pick).toMatchObject({ by: "one" });
    expect(s.logo_pick.shows.stored).toBeLessThan(3);
    expect(s.logo_plate).toMatchObject({ path: "c1/canva-finish/job-1/logo-plate.png" });
    expect(stored).toContain("c1/canva-finish/job-1/logo-plate.png");
    // A white logo goes on the dark plate.
    expect(rendered.specs[0].layers[0]).toMatchObject({ type: "panel", fill: "#0b0e1a" });
    expect(joinScript()).toContain("logo-plate.png");
  });
});

describe("a generated hook followed by a payoff", () => {
  const copy = ["Full fridge. Zero dinner ideas.", "the thinking is harder than the cooking"];
  const text_style = "Heavy bold sentence-case sans in warm white, with 'Zero dinner ideas' picked out in PrepSmart coral-red, stacked tight at the top of the frame with a soft dark shadow so it stays crisp over the moving footage.";

  it("keeps each line legible separately, clear of the logo and controls, in one join", async () => {
    const r = typed({ copy, text_style, title_sequence: true, show_logo: true, logo_at: "top-center" });
    footage.rgb = [18, 20, 27]; // The white logo needs no plate.
    const { admin } = world(r);
    await passes(r, admin, 5);
    const s = r.row.state as Record<string, any>;
    expect(r.row.step).toBe("assemble_wait");
    expect(rendered.specs).toHaveLength(2);
    for (const [index, spec] of rendered.specs.entries()) {
      expect(spec.layers).toHaveLength(1);
      const layer = spec.layers[0];
      if (layer.type !== "text") throw Error("Expected only type over the moving footage");
      expect(layer.lines.map(line => line.map((span, j) => (j && span.gap ? " " : "") + span.text).join("")).join(" ")).toBe(copy[index]);
      expect(layer.outline?.width).toBeGreaterThan(0);
      expect(layer.outline?.soft).toBe(true);
      expect(layer.outline?.width).toBeLessThanOrEqual(3);
      expect(layer.size).toBeLessThanOrEqual(84);
      if (index === 0) expect(layer.lines[0].map(span => span.text).join(" ")).toBe("Full fridge.");
      const accent = layer.lines.flat().filter(span => span.color === "#ff6259");
      expect(accent.map(span => span.text).join(" ")).toBe(index ? "" : "Zero dinner ideas");
    }
    expect(s.hook_path).not.toEqual(s.payoff_path);
    expect(s.hook_box).not.toEqual(s.payoff_box);
    for (const [path, b] of [[s.hook_path, s.hook_box], [s.payoff_path, s.payoff_box]]) {
      expect(joinScript()).toContain(path);
      expect(joinScript()).toContain(`crop=${b.width}:${b.height}:${b.x}:${b.y}`);
      expect(joinScript()).toContain(`overlay=${b.x}:${b.y}`);
      expect(b.y).toBeGreaterThanOrEqual(230 + 72 + 58); // Top safe margin, logo, gap.
      expect(b.y + b.height).toBeLessThanOrEqual(1498);
      expect(b.x).toBeGreaterThanOrEqual(151);
      expect(b.x + b.width).toBeLessThanOrEqual(929);
    }
    expect(s.composes).toBe(1);
    expect(joinScript().match(/-i clip\.mp4 \-loop/g)).toHaveLength(1);
    r.row.step = "assemble";
    await passes(r, admin, 1);
    expect(rendered.specs).toHaveLength(2); // Assembly resumes with both stored layers.
  });

  it("keeps an unmarked two-line title together on the old path", async () => {
    footage.rgb = [18, 20, 27];
    const r = typed({ copy });
    await passes(r, world(r).admin, 4);
    expect(rendered.specs).toHaveLength(1);
    expect(rendered.specs[0].layers).toHaveLength(2);
    expect(joinScript()).not.toContain("payoff.png");
  });
});
