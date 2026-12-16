// supabase/functions/video-worker/video/titleStep.ts
//
// A video's title: drawn by the image model on a transparent layer (title),
// then read back, and its words must be the copy's exactly (title_check).
// Its services are handed in (deps), so the steps can be run through an
// outage in a test; steps.ts gives them the image model, storage, the
// picture service and the vision model. Free of Deno and network imports.
//
// A title is paid for, so it is counted (state.hooks) only once it exists,
// and it follows the rule for every paid picture (canva/jobs.ts,
// saveJobProgress): stored, counted, saved to the job row with its check's
// step, then used, so a run that dies in the check's picture call leaves
// the title on the row and the next pass checks it instead of paying for
// another. It is drawn again only when it is known to be no good: the picture
// service could not work with the layer, the layer came back empty, or its
// words are not the copy's. Anything else leaves the title as it is: an
// unavailable picture service or a busy image model waits (canva/stepError.ts),
// and an answer that could not be read is asked for again on the same title.

import { copyMatches } from "../../_shared/design/pipeline.ts";
import { PictureError, notePicture } from "../../_shared/picture/client.ts";
import type { TitleReadResult } from "../../_shared/picture/contract.ts";
import { hookBoxOf } from "./hook.ts";
import type { VideoJob, VideoStepResult } from "./steps.ts";

/** Titles drawn for one video before it ends. */
export const MAX_HOOKS = 3;

/**
 * A title's lines as one text, set the way a reader takes them, for the
 * exact-words check (copyMatches): a word hyphenated over a line end is one
 * word, an ellipsis is three dots, a dash reads the same tight or spaced, and
 * an emoji (with or without its selector) is a picture, no word. The brand
 * marks ©, ® and ™ are text and stay. (QA 22 Nov 2026, P54-03: titles that
 * showed the copy's words were drawn again, each a paid draw, until the
 * video ended.)
 */
export function titleWords(lines: string[]): string {
  const joined = lines.map((l) => l.trim()).filter(Boolean)
    .reduce((text, line) => (!text ? line : /\p{L}-$/u.test(text) ? text + line : `${text} ${line}`), "");
  return joined
    .replace(/\p{Extended_Pictographic}/gu, (c) => ("©®™".includes(c) ? c : " "))
    .replace(/[︎️‍⃣]/g, "")
    .replace(/…/g, "...")
    .replace(/\s*([-–—])\s*/g, "$1");
}

export interface TitleDeps {
  /** The image model draws the title layer; a ModelBusy at its rate limit. */
  draw(): Promise<Uint8Array>;
  /** Stores the layer. */
  store(path: string, png: Uint8Array): Promise<void>;
  /** Holds the job for the picture call, which may outlast the pass's lease. */
  renewLease(): Promise<void>;
  /**
   * The picture service finds the lettering on the stored layer and writes the picture its words are read from,
   * and, when the layer was not clear around its lettering (a wash, a stray mark), the layer cleaned to its
   * lettering alone at cleanPath (result.clean true).
   */
  locate(layerPath: string, readPath: string, cleanPath: string): Promise<{ result: TitleReadResult; ms: number }>;
  /** The vision model reads that picture's words; null when its answer cannot be read. */
  read(readPath: string): Promise<string[] | null>;
  /** Saves the job's step and state to its row. */
  save(): Promise<void>;
}

const baseOf = (job: VideoJob) => `${job.client_id}/canva-finish/${job.id}`;

/** title: the next title drawn and stored, or on to `after` when the video carries none or its title is already checked. */
export async function runTitle(deps: TitleDeps, job: VideoJob, after: string): Promise<VideoStepResult> {
  const s = job.state;
  // A client whose videos carry no text over the footage gets no title; a title already checked is kept.
  if (!job.input.copy?.length || s.title_ok) { job.step = after; return "next"; }
  const n = (s.hooks ?? 0) + 1;
  if (n > MAX_HOOKS) throw new Error("FINAL: The video's title could not be drawn with the exact words.");
  const png = await deps.draw();
  // Counted once it is paid for: a wait before that uses no title.
  s.hooks = n;
  const path = `${baseOf(job)}/hook-${n}.png`;
  await deps.store(path, png);
  s.hook_path = path;
  job.step = "title_check";
  // Saved with its check's step before the check calls the picture service in this same pass.
  await deps.save();
  return "next";
}

/** title_check: the title's words read back; on to `after` when they are the copy's, back to title when the title is no good. */
export async function runTitleCheck(deps: TitleDeps, job: VideoJob, after: string): Promise<VideoStepResult> {
  const s = job.state;
  const again = (why: string): VideoStepResult => {
    console.warn(`[video-worker] job ${job.id}: ${why}; drawing the title again.`);
    delete s.hook_path;
    job.step = "title";
    return "next";
  };
  // One picture call may take two timeouts and the retry pause, more than the pass's lease: the lease covers it.
  await deps.renewLease();
  // The picture service finds where the lettering is on its layer and lays it over a mid-grey ground, so light and dark lettering both show.
  const readPath = `${baseOf(job)}/hook-${s.hooks}-read.jpg`;
  // The layer cleaned to its lettering alone, written by the service only when the image model left more than the
  // words on it (2 Dec 2026: a white, see-through wash over Bader Law's whole title layer covered most of the video).
  const cleanPath = `${baseOf(job)}/hook-${s.hooks}-clean.png`;
  let found: { result: TitleReadResult; ms: number };
  try {
    found = await deps.locate(s.hook_path, readPath, cleanPath);
  } catch (e) {
    if (e instanceof PictureError && e.why === "unusable") return again(`the picture service could not work with the title (${e.message})`);
    throw e;
  }
  notePicture(s, "title-read", found.ms);
  if (!found.result.box) return again("the title came back empty");
  // The box and the read-back are the cleaned layer's, so the video lays that layer over the footage.
  if (found.result.clean) s.hook_path = cleanPath;
  const { box, layer } = hookBoxOf(found.result);
  // Lettering over most of its layer, not cleaned to the words, is a wash the image model left: it would grey the whole video.
  if (!found.result.clean && box.width * box.height > 0.5 * layer.width * layer.height) return again("the title layer is covered, not just lettered");
  s.hook_box = box;
  s.hook_layer = layer;
  const lines = await deps.read(readPath);
  if (!lines) throw new Error("The title's words could not be read.");
  s.hook_read = lines;
  if (!copyMatches([titleWords(lines)], [titleWords(job.input.copy)])) return again(`title read ${JSON.stringify(lines)}, wanted ${JSON.stringify(job.input.copy)}`);
  s.title_ok = true;
  job.step = after;
  return "next";
}
