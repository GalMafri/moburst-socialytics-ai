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
import { layTitle, titleStyleOf, type Box } from "../../_shared/video/titleLayer.ts";
import type { VideoFormatSpec } from "../../_shared/video/formats.ts";
import type { VideoJob, VideoStepResult } from "./steps.ts";

export interface TitleDeps {
  /** The client's font, loaded; Inter when the client's family cannot be loaded (`used` says which). */
  faces(): Promise<{ faces: Faces; used: string; asked: string; panel: string }>;
  /** The layer rendered to a transparent PNG. */
  render(spec: Spec, faces: Faces): Promise<Uint8Array>;
  /** Stores the layer. */
  store(path: string, png: Uint8Array): Promise<void>;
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
  const { faces, used, asked } = await deps.faces();
  const laid = layTitle({
    copy: job.input.copy, frame: args.frame, spec: args.format, style: titleStyleOf(job.input.text_style ?? ""),
    measure: faces, family: used, logo: args.logo, backing: args.backing,
  });
  const png = await deps.render(laid.spec, faces);
  s.titles = (s.titles ?? 0) + 1;
  const path = `${baseOf(job)}/title-${s.titles}.png`;
  await deps.store(path, png);
  s.hook_path = path;
  s.hook_box = laid.box;
  s.hook_layer = { width: args.frame.width, height: args.frame.height };
  s.title_font = { asked, used };
  s.title_size = laid.size;
  s.title_at_floor = laid.atFloor;
  s.title_backing = !!args.backing;
  return path;
}
