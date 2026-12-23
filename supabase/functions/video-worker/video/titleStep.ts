// A video's headline (16 Dec 2026): set as real type, in the client's font, by
// code (_shared/video/titleLayer.ts), never drawn by the image model. The
// title step only marks the video as carrying a headline; the headline is set
// when the video is put together, where the logo's place and the footage
// behind the headline are known, and set again with a backing when the
// footage behind it is too bright to read white type on. Setting it costs
// nothing, so it is never counted against the job's tries.
//
// The services (fonts, the renderer, storage) are passed in, so the steps run
// in a test; steps.ts gives them the real ones. Free of Deno and network imports.
import type { Faces, Spec } from "../../_shared/render/layers.ts";
import { layTitle, sequenceStyle, titleStyleOf, type Box } from "./titleLayer.ts";
import type { VideoFormatSpec } from "../../_shared/video/formats.ts";
import type { VideoJob, VideoStepResult } from "./steps.ts";

export interface TitleDeps {
  /** A font that draws `text`: the client's, else one for its script, else Inter (`used` says which; pickFace). */
  faces(text: string): Promise<{ faces: Faces; used: string; asked: string; panel: string; colors?: unknown[] }>;
  /** The layer rendered to a transparent PNG. */
  render(spec: Spec, faces: Faces): Promise<Uint8Array>;
  /** Stores the layer. */
  store(path: string, png: Uint8Array): Promise<void>;
}

/** The letters of a text (emoji, digits and punctuation left out). */
export const lettersOf = (text: string) => [...text].filter((c) => /\p{L}/u.test(c)).length;

/** A Google Fonts family for a script the brand font and Inter may not draw. */
export function scriptFamily(text: string): string | null {
  if (/\p{Script=Hebrew}/u.test(text)) return "Noto Sans Hebrew";
  if (/\p{Script=Arabic}/u.test(text)) return "Noto Sans Arabic";
  return null;
}

/**
 * Both weights a headline uses, each standing in for the other when Google
 * Fonts serves the family in one weight only (Bebas Neue, Anton); throws only
 * when neither loads.
 */
export async function loadWeights(load: (weight: number) => Promise<Uint8Array>): Promise<Record<number, Uint8Array>> {
  const [r, b] = await Promise.allSettled([load(400), load(700)]);
  const regular = r.status === "fulfilled" ? r.value : null, bold = b.status === "fulfilled" ? b.value : null;
  if (!regular && !bold) throw (r as PromiseRejectedResult).reason;
  return { 400: (regular ?? bold)!, 700: (bold ?? regular)! };
}

/**
 * The face a headline is set in: the client's family when it draws every
 * letter of the text, else a family for the text's script (Hebrew, Arabic),
 * else Inter; when none draws every letter, the one that draws the most.
 * A family that cannot be loaded is passed over.
 */
export async function pickFace(text: string, asked: string, open: (family: string) => Promise<Faces>): Promise<{ faces: Faces; used: string }> {
  const script = scriptFamily(text);
  const tries = [asked, ...(script ? [script] : []), "Inter"].filter((f, i, all) => all.indexOf(f) === i);
  const want = lettersOf(text);
  let best: { faces: Faces; used: string; kept: number } | null = null;
  let failure: unknown = null;
  for (const family of tries) {
    let faces: Faces;
    try { faces = await open(family); } catch (e) { failure = e; continue; }
    const kept = lettersOf(faces.drawable(text, 700, family));
    if (kept === want) return { faces, used: family };
    if (!best || kept > best.kept) best = { faces, used: family, kept };
  }
  if (best) return best;
  throw failure ?? new Error("No font could be loaded for the headline.");
}

export function hasTitleSequence(input: { title_sequence?: boolean; footage_upload?: unknown; copy?: string[] | null }): boolean {
  return input.title_sequence === true && !input.footage_upload && input.copy?.length === 2 && input.copy.every(line => !!line.trim());
}

const baseOf = (job: VideoJob) => `${job.client_id}/canva-finish/${job.id}`;

/** Whether the job's headline is set as type (every video from 16 Dec 2026), not a layer drawn before. */
export const setAsType = (state: Record<string, any>) => state.hook_kind === "type";

/**
 * title: the video is marked as carrying a headline set as type, and moves
 * on to `after`. A video whose copy is empty carries none. A job that drew its
 * headline before the change and already checked it keeps it.
 */
export function runTitle(job: VideoJob, after: string): VideoStepResult {
  const s = job.state;
  if (job.input.copy?.length && !s.title_ok) {
    s.hook_kind = "type";
    s.title_ok = true;
    delete s.hook_path; delete s.hook_box; delete s.hook_layer;
  }
  job.step = after;
  return "next";
}

/** title_check: a step of the drawn headline; a job found here is marked to have its headline set as type instead. */
export function runTitleCheck(job: VideoJob, after: string): VideoStepResult {
  delete job.state.title_ok;
  return runTitle(job, after);
}

/**
 * The headline set on the video's frame: laid out, rendered, stored, and its
 * box kept with the job (frame pixels; the layer is the frame's size).
 * Called while the video is put together. Returns the stored layer's path.
 */
export async function setTitle(
  deps: TitleDeps,
  job: VideoJob,
  args: { frame: { width: number; height: number }; format: VideoFormatSpec; logo: Box | null; backing: { color: string } | null },
): Promise<string> {
  const s = job.state;
  const sequence = hasTitleSequence(job.input);
  const text = job.input.copy.join(" ");
  const { faces, used, asked, colors } = await deps.faces(text);
  const description = job.input.text_style ?? "";
  const style = sequence ? sequenceStyle(description, colors ?? []) : titleStyleOf(description);
  const render = async (copy: string[]) => {
    const laid = layTitle({
      copy, frame: args.frame, spec: args.format, style,
      measure: faces, family: used, logo: args.logo, backing: args.backing,
    });
    const png = await deps.render(laid.spec, faces);
    s.titles = (s.titles ?? 0) + 1;
    const path = `${baseOf(job)}/title-${s.titles}.png`;
    await deps.store(path, png);
    return { path, ...laid };
  };
  // Record neither path until both layers have reached storage.
  const laid = await render(sequence ? [job.input.copy[0]] : job.input.copy);
  if (sequence) {
    const payoff = await render([job.input.copy[1]]);
    s.payoff_path = payoff.path;
    s.payoff_box = payoff.box;
  }
  s.hook_path = laid.path;
  s.hook_box = laid.box;
  s.hook_layer = { width: args.frame.width, height: args.frame.height };
  s.title_font = { asked, used };
  s.title_size = laid.size;
  s.title_at_floor = laid.atFloor;
  s.title_backing = !!args.backing;
  // Letters no font could draw would leave the headline short or blank: the final check stops such a video.
  s.title_missing_letters = lettersOf(faces.drawable(text, style.weight, used)) < lettersOf(text);
  return laid.path;
}
