// Design options for calendar posts: the request rows the design-request
// function and the design and video workers keep up to date, and the words
// every screen uses for them.
//
// Wording rule (Lital, 12 Oct 2026): nothing a client sees says AI, prompt,
// model, score, pipeline or gate. Nobody, client or staff, sees why a request
// ended without a design. Since 18 Nov the person who asked does see that it
// ended (Lital: "the pop up for the status just disappears, I clicked and
// nothing happened"): the progress card and the post's Design tab say the
// design was not made and that it can be made again, in those words only.

import { supabase } from "@/integrations/supabase/client";
import { describeInvokeError } from "@/lib/invokeError";
import { designAsked } from "@/lib/designAsked";
import { invokeResendable, sendQuietly, uploadQuietly } from "@/lib/quietSend";
import { postCopyOf } from "@/lib/postCopy";
import { isUploadedDesign, type Iteration } from "@/lib/postMediaTiles";
import type { NoteLearned } from "@/lib/postNotes";

export type DesignStage = "planning" | "designing" | "finishing" | "ready";

export interface DesignRequest {
  id: string;
  client_id: string;
  report_id: string | null;
  calendar_post_key: string;
  platform: string | null;
  post_copy: string;
  /** closed: ended without a design (made again later) or a filming request that ended. Shown as nothing. */
  status: "preparing" | "ready" | "canceled" | "needs_filming" | "closed";
  /** For a video that is filmed rather than made here: who appears on camera. */
  on_camera?: string | null;
  /** A filmed clip uploaded for the post, which the video is made from. */
  footage_path?: string | null;
  /** 'posts': a generated video in the look of the client's static posts, chosen instead of filming. */
  video_route?: string | null;
  stage: DesignStage;
  kind?: "single" | "carousel" | "video";
  /** The platform_sizes row the request read: the size its design or video is made in; null when it read none. */
  upload_size?: { platform?: string; format?: string; orientation?: "vertical" | "horizontal"; width: number; height: number } | null;
  options_wanted: number;
  options_ready: number;
  /** Who asked (every request since 2 Nov names someone; older automatic ones did not). */
  requested_by?: string | null;
  /** The week run (design_week_runs) that started it; null for a post's own button. */
  batch_id?: string | null;
  /** The note left on Regenerate (or Not right): every option follows it. */
  note?: string | null;
  /** What the brand's design memory learned from the note; null while nothing was learned yet. */
  note_learned?: NoteLearned | null;
  error: string | null;
  /** Why a closed request ended (the server's end_reason); never shown as it is. */
  end_reason?: string | null;
  created_at: string;
  /** When the current preparation began (a request can prepare again). */
  started_at?: string;
  /** When the request became ready or closed (stamped by the worker); the usual time is measured to it. */
  ended_at?: string | null;
  updated_at: string;
}

export const DESIGN_STEPS: Array<{ stage: Exclude<DesignStage, "ready">; label: string }> = [
  { stage: "planning", label: "Planning" },
  { stage: "designing", label: "Designing" },
  { stage: "finishing", label: "Adding your logo and copy" },
];

/** A filmed clip's steps: its hook is drawn, then the hook and logo go on. */
export const FILMED_STEPS: Array<{ stage: Exclude<DesignStage, "ready">; label: string }> = [
  { stage: "planning", label: "Planning" },
  { stage: "designing", label: "Drawing the hook" },
  { stage: "finishing", label: "Adding the hook and your logo" },
];

/** A video's steps: its footage is made, then its hook and logo go on. */
export const VIDEO_STEPS: Array<{ stage: Exclude<DesignStage, "ready">; label: string }> = [
  { stage: "planning", label: "Planning" },
  { stage: "designing", label: "Making the footage" },
  { stage: "finishing", label: "Putting the video together" },
];

export function stepsFor(r: Pick<DesignRequest, "kind" | "footage_path">): typeof DESIGN_STEPS {
  return r.kind === "video" ? (r.footage_path ? FILMED_STEPS : VIDEO_STEPS) : DESIGN_STEPS;
}

/**
 * Used until a client has three finished requests of the kind to measure:
 * 6 min 24 s measured on 13 Oct for a single design; a carousel's five slides
 * are finished one Canva edit at a time.
 */
export const TYPICAL_MINUTES = 7;
export const TYPICAL_MINUTES_CAROUSEL = 12;
/** A video: footage that takes several minutes to generate, then its hook and logo. */
export const TYPICAL_MINUTES_VIDEO = 18;
/** A filmed clip: only its hook is drawn and laid over it with the logo. */
export const TYPICAL_MINUTES_FILMED = 4;

/**
 * How long this kind of request usually takes: the median of the client's
 * finished one-design requests of the same kind, or the defaults above.
 */
export function typicalMinutes(r: Pick<DesignRequest, "kind" | "footage_path">, history: DesignRequest[] = []): number {
  const kind = r.kind ?? "single";
  const filmed = !!r.footage_path;
  const took = history
    .filter((h) => h.status === "ready" && (h.kind ?? "single") === kind && !!h.footage_path === filmed && h.options_wanted === 1)
    // Started to ended: updated_at moves whenever the row is touched (a note, an undo), so it is not when the design came back.
    .filter((h) => !!h.ended_at)
    .map((h) => (new Date(h.ended_at as string).getTime() - new Date(h.started_at ?? h.created_at).getTime()) / 60000)
    .filter((m) => m > 0 && m < 180)
    .sort((a, b) => a - b);
  if (took.length >= 3) return Math.max(1, Math.round(took[Math.floor(took.length / 2)]));
  return kind === "carousel" ? TYPICAL_MINUTES_CAROUSEL : kind === "video" ? (filmed ? TYPICAL_MINUTES_FILMED : TYPICAL_MINUTES_VIDEO) : TYPICAL_MINUTES;
}

/** True only while the request is actually being prepared. */
export function isPreparing(r: DesignRequest | null | undefined, _isStaff?: boolean): boolean {
  return r?.status === "preparing";
}

/**
 * True for a request that was being prepared and ended without a design
 * (every option was tried, or it ran out of time). Nothing makes it again on
 * its own, so the person who asked is told and can ask again.
 */
export function endedWithoutDesign(r: Pick<DesignRequest, "status" | "end_reason"> | null | undefined): boolean {
  return r?.status === "closed" && (r.end_reason === "no_design" || r.end_reason === "no_progress");
}

/**
 * Where each post stands: its request being prepared (there is never more
 * than one), else the one touched last. Not the one created last: the answer
 * that a video is filmed is one row per post, used again and only stamped
 * anew when the post is asked for again.
 */
export function latestPerPost(requests: DesignRequest[]): Map<string, DesignRequest> {
  const byPost = new Map<string, DesignRequest>();
  for (const r of requests) {
    const held = byPost.get(r.calendar_post_key);
    if (!held) { byPost.set(r.calendar_post_key, r); continue; }
    if (held.status === "preparing") continue;
    if (r.status === "preparing" || r.updated_at > held.updated_at) byPost.set(r.calendar_post_key, r);
  }
  return byPost;
}

/** What a post's panel says on its other tabs about the post's own request; null when there is nothing to say. */
export function ownStatusLine(r: DesignRequest | null | undefined): string | null {
  if (!r) return null;
  if (r.status === "preparing") return `This post's ${nounOf(r)} is being prepared.`;
  if (endedWithoutDesign(r)) return `The last ${nounOf(r)} asked for this post wasn't made.`;
  return null;
}

/** What a request makes, in the words the screens use. */
export function nounOf(r: Pick<DesignRequest, "kind">): "design" | "carousel" | "video" {
  return r.kind === "carousel" ? "carousel" : r.kind === "video" ? "video" : "design";
}

/**
 * What a progress card says under its title once the request is no longer
 * being prepared and made nothing: what the person can do next. Null for a
 * request being prepared or one that made its design.
 */
export function nextStepLine(r: DesignRequest): string | null {
  if (r.status === "needs_filming") return "Upload the filmed clip, or make it from your posts.";
  if (endedWithoutDesign(r)) return "You can make it again from the post.";
  return null;
}

/** What the post's Design tab says when the last request for it ended without a design. */
export function notMadeLine(r: Pick<DesignRequest, "kind">, hasDesign: boolean): string {
  const noun = nounOf(r);
  return hasDesign
    ? `The new ${noun} asked for this post wasn't made. This one stays, and you can make a new one again.`
    : `The last ${noun} asked for this post wasn't made. You can make it again.`;
}

export function stageIndex(r: DesignRequest): number {
  const steps = stepsFor(r);
  const i = steps.findIndex((s) => s.stage === r.stage);
  return i < 0 ? steps.length : i;
}

/** 0–100 for a progress bar: the stage, plus the share of options already finished. */
export function progressPercent(r: DesignRequest): number {
  if (r.status === "ready") return 100;
  const base = [10, 35, 60][Math.min(stageIndex(r), 2)];
  return Math.min(95, base + Math.round((r.options_ready / Math.max(1, r.options_wanted)) * 35));
}

export function stageLine(r: DesignRequest, _isStaff?: boolean): string {
  const noun = r.kind === "carousel" ? "Carousel" : r.kind === "video" ? "Video" : "Design";
  if (r.status === "ready") return `${noun} ready`;
  if (r.status === "needs_filming") return "This video is filmed";
  if (endedWithoutDesign(r)) return `${noun} not made`;
  const steps = stepsFor(r);
  return steps[Math.min(stageIndex(r), steps.length - 1)].label;
}

export function elapsedLabel(fromIso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(fromIso).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

export async function createDesigns(args: { clientId: string; reportId?: string; post: { _calendarPostKey?: string; platform?: string; format?: string; copy?: string; [k: string]: unknown }; route?: "posts"; note?: string; logoSpot?: string | null; orientation?: "vertical" | "horizontal" | null }): Promise<{ request?: DesignRequest; notSetUp?: boolean; needsFilming?: string }> {
  // Sent again quietly when it never reached the server.
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", {
    body: {
      action: "create",
      client_id: args.clientId,
      report_id: args.reportId ?? null,
      calendar_post_key: args.post._calendarPostKey,
      platform: args.post.platform ?? null,
      format: args.post.format ?? null,
      post_copy: postCopyOf(args.post as any),
      visual_direction: (args.post as any).visual_direction ?? (args.post as any)["Visual Direction"] ?? null,
      ...(args.route ? { route: args.route } : {}),
      ...(args.note?.trim() ? { note: args.note.trim() } : {}),
      // The logo spot chosen for this design on Regenerate; none for the client's own spot.
      ...(args.logoSpot ? { logo_spot: args.logoSpot } : {}),
      // A LinkedIn carousel or document's chosen shape; none when the post has no choice (it is then made as before).
      ...(args.orientation ? { orientation: args.orientation } : {}),
    },
  }));
  if (data?.code === "not_set_up") return { notSetUp: true };
  if (!error && !data?.error) designAsked();
  // A video with a real person on camera is filmed; the post keeps that answer.
  if (data?.code === "needs_filming") return { request: data.request, needsFilming: String(data.who || "it needs footage filmed for it") };
  if (error || data?.error) throw new Error(await describeInvokeError(error, data));
  return { request: data.request as DesignRequest };
}

/** What to film for a filmed video post. Moburst staff and admins only. */
export interface ShotBrief {
  who: string;
  where: string;
  framing: string;
  seconds: number;
  shots: Array<{ seconds: number; what: string }>;
  say: string;
  notes: string;
}

/** The largest filmed clip accepted (the storage bucket's own limit). */
export const MAX_CLIP_BYTES = 500 * 1024 * 1024;

/** A clip the video cannot be made from, with why, as a fact about the file. Nothing was sent. */
export class ClipNotAccepted extends Error {}

/**
 * Upload the filmed clip for a video post with a real person on camera, and
 * start its video: the post's hook and the client's logo laid over the clip,
 * keeping its sound.
 */
export async function uploadFilmedClip(args: { clientId: string; reportId?: string; post: { _calendarPostKey?: string; platform?: string; format?: string; copy?: string; [k: string]: unknown }; file: File }): Promise<DesignRequest> {
  if (args.file.size > MAX_CLIP_BYTES) throw new ClipNotAccepted(`${args.file.name} is over 500 MB, the largest clip a video is made from.`);
  // The video is made at 9:16: a landscape clip would lose its sides.
  const shape = await clipShape(args.file);
  if (shape && shape.width > shape.height) throw new ClipNotAccepted(`${args.file.name} is filmed in landscape. The video is made from a vertical (9:16) clip.`);
  const mov = /quicktime/i.test(args.file.type) || /\.mov$/i.test(args.file.name);
  // A path made from the file, so sending the same clip again writes the same object.
  const path = `${args.clientId}/${args.post._calendarPostKey ?? "post"}-${args.file.lastModified}-${args.file.size}.${mov ? "mov" : "mp4"}`.replace(/[^a-zA-Z0-9/_.-]/g, "-");
  const { error: upload } = await uploadQuietly(() => supabase.storage.from("post-footage").upload(path, args.file, { contentType: mov ? "video/quicktime" : "video/mp4", upsert: true }));
  if (upload) throw new Error("not uploaded");
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", {
    body: {
      action: "footage",
      client_id: args.clientId,
      report_id: args.reportId ?? null,
      calendar_post_key: args.post._calendarPostKey,
      platform: args.post.platform ?? null,
      format: args.post.format ?? null,
      post_copy: postCopyOf(args.post as any),
      visual_direction: (args.post as any).visual_direction ?? (args.post as any)["Visual Direction"] ?? null,
      path,
    },
  }));
  if (error || data?.error || data?.code === "not_set_up") throw new Error("not started");
  designAsked();
  return data.request as DesignRequest;
}

/** A video file's frame size, read in the browser; null when it cannot be read. */
function clipShape(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") return resolve(null);
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const done = (v: { width: number; height: number } | null) => { URL.revokeObjectURL(url); resolve(v); };
    video.preload = "metadata";
    video.onloadedmetadata = () => done(video.videoWidth && video.videoHeight ? { width: video.videoWidth, height: video.videoHeight } : null);
    video.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    video.src = url;
  });
}

export async function putDesignInUse(iterationId: string): Promise<void> {
  // Putting a design in use twice puts it in use once.
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", { body: { action: "use", iteration_id: iterationId } }), { again: (e) => invokeResendable(e, { idempotent: true }) });
  if (error || data?.error) throw new Error(await describeInvokeError(error, data));
}

/** A design made by a design request (as opposed to the older generators). */
export function isDesignOption(it: { variant_angle?: string | null }): boolean {
  return /^Design option \d+$/.test(String(it?.variant_angle || ""));
}

/** One finished design of a post: a single image, or a carousel's slides in order. */
export interface DesignVersion {
  iterationId: string;
  urls: string[];
  isSelected: boolean;
  createdAt: string;
  /** The design request that made it (its note, and what the note taught). */
  requestId?: string | null;
  /** A person made it elsewhere and uploaded it, with their name and the PDF when it was one. */
  uploaded?: boolean;
  uploadedBy?: string | null;
  documentUrl?: string | null;
}

/** A post's designs, newest first. An uploaded one always shows, image or video, whatever the post was planned as. */
export function designVersions(iterations: Iteration[], isImage: (url: string) => boolean): DesignVersion[] {
  return iterations
    .filter((it) => it.id && isDesignOption(it) && (it.media_urls || []).some((u) => isUploadedDesign(it) || isImage(u)))
    .map((it) => ({
      iterationId: it.id!, urls: (it.media_urls || []).filter((u) => isUploadedDesign(it) || isImage(u)), isSelected: !!it.is_selected, createdAt: it.created_at || "", requestId: it.variant_group_id ?? null,
      ...(isUploadedDesign(it) ? { uploaded: true, uploadedBy: it.uploaded_by_name ?? null, documentUrl: it.document_url ?? null } : {}),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The design to show for a post: the one in use, else the newest. */
export function currentDesign(versions: DesignVersion[]): DesignVersion | null {
  return versions.find((v) => v.isSelected) ?? versions[0] ?? null;
}

/** Reasons a person can give for turning a design down; the client's next designs learn from them. */
export const DESIGN_FEEDBACK_REASONS: Array<{ value: string; label: string }> = [
  { value: "wrong_style", label: "Wrong style or layout" },
  { value: "repetitive", label: "Too similar to other designs" },
  { value: "off_brand_colours", label: "Off-brand colors" },
  { value: "not_relevant", label: "Doesn't fit the message" },
  { value: "text_errors", label: "Text is wrong or hard to read" },
  { value: "logo_or_mark", label: "A logo or mark looks wrong" },
  { value: "other", label: "Something else" },
];

/**
 * Turn a design down (its reason teaches the client's next designs, and a new
 * design is started unless makeNew is false) or delete it. Sent again
 * quietly when no reply came: the server records a design it already turned
 * down once (design-request/feedback.ts, QA 22 Nov 2026).
 */
export async function sendDesignFeedback(args: { iterationId: string; verdict: "rejected" | "deleted"; reason?: string; note?: string; makeNew?: boolean }): Promise<{ request: DesignRequest | null }> {
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", {
    body: { action: "feedback", iteration_id: args.iterationId, verdict: args.verdict, reason: args.reason, note: args.note, make_new: args.makeNew },
  }));
  if (error || data?.error) throw new Error(await describeInvokeError(error, data));
  if (data?.request) designAsked();
  return { request: (data?.request as DesignRequest | null) ?? null };
}

/** Whether a design's media is a video file. */
export function isVideoMedia(url: string): boolean {
  return /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(url);
}

/**
 * Stop a design being prepared. The post keeps the design it already had.
 * Sent again quietly when it did not get through (stopping twice stops once);
 * true once the server has stopped it.
 */
export async function cancelDesign(requestId: string): Promise<boolean> {
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", { body: { action: "cancel", request_id: requestId } }), {
    again: (e) => invokeResendable(e, { idempotent: true }),
  });
  return !error && !data?.error;
}
