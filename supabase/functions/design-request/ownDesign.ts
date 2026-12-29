// supabase/functions/design-request/ownDesign.ts
//
// A design a person made elsewhere and uploads to a post (Lital, 23 Dec
// 2026: "upload their own design/video for the post"): which files a post
// takes, said before anything is uploaded. The upload window and design-request
// read the same rules, and how many files and of which kind is the sending
// rules' own answer (_shared/sprout/publishRules.ts), so a design that
// uploads is one Sprout takes. Pure: no Deno, no network.
//
// The video lengths and Instagram's 300 MB are Sprout's ("Video Requirements
// per Network with Sprout Publishing", support.sproutsocial.com, as quoted by
// a web search on 23 Dec 2026).

import { SLIDES_MAX } from "../_shared/picture/contract.ts";
import { networkKey, publishProblems } from "../_shared/sprout/publishRules.ts";
import { isStoryPost } from "../_shared/design/story.ts";
import { pagesOf, type PagedPost } from "../_shared/calendar/bothPages.ts";

export type OwnFileKind = "image" | "video" | "pdf";

export interface OwnFile {
  name: string;
  /** The file's content type, as the browser or the storage gives it. */
  type: string;
  /** Bytes. */
  size: number;
  /** A video's length in seconds; null when it could not be read. */
  seconds?: number | null;
}

const MB = 1024 * 1024;
export const OWN_IMAGE_MAX = 20 * MB;
export const OWN_VIDEO_MAX = 500 * MB;
export const OWN_PDF_MAX = 100 * MB;

/** What sets a video apart on its network, where Sprout is stricter than OWN_VIDEO_MAX. */
const VIDEO_LIMITS: Record<string, { name: string; maxBytes?: number; minSeconds?: number; maxMinutes?: number }> = {
  instagram: { name: "Instagram", maxBytes: 300 * MB, minSeconds: 3, maxMinutes: 15 },
  tiktok: { name: "TikTok", maxMinutes: 10 },
  linkedin: { name: "LinkedIn", maxMinutes: 10 },
};

const EXTENSIONS: Array<{ kind: OwnFileKind; ext: string; type: RegExp; name: RegExp }> = [
  { kind: "image", ext: "png", type: /^image\/png$/i, name: /\.png$/i },
  { kind: "image", ext: "jpg", type: /^image\/jpe?g$/i, name: /\.jpe?g$/i },
  { kind: "video", ext: "mp4", type: /^video\/mp4$/i, name: /\.mp4$/i },
  { kind: "video", ext: "mov", type: /^video\/quicktime$/i, name: /\.mov$/i },
  { kind: "pdf", ext: "pdf", type: /^application\/pdf$/i, name: /\.pdf$/i },
];

/** What a file is, by its content type, or by its name when the browser gives no type; null for a file no post takes. */
export function fileKind(file: { name: string; type: string }): { kind: OwnFileKind; ext: string } | null {
  const type = file.type.split(";")[0].trim();
  const hit = EXTENSIONS.find((e) => (type ? e.type.test(type) : e.name.test(file.name)));
  return hit ? { kind: hit.kind, ext: hit.ext } : null;
}

const takesPdf = (platform: string | null | undefined) => networkKey(platform) === "linkedin";

/** The files a post's upload offers to choose, as an input's accept. */
export function acceptedFiles(platform: string | null | undefined): string {
  return ["image/png", "image/jpeg", "video/mp4", "video/quicktime", ...(takesPdf(platform) ? ["application/pdf"] : [])].join(",");
}

/** The same, in words. */
export function acceptedLine(platform: string | null | undefined): string {
  return takesPdf(platform) ? "PNG or JPG images, an MP4 or MOV video, or a PDF." : "PNG or JPG images, or an MP4 or MOV video.";
}

/**
 * What stops these files from being the post's design, as plain sentences
 * about the files. Empty when the post takes them. `pages` is a PDF's page
 * count, when it is known.
 */
export function ownDesignProblems(post: PagedPost, files: OwnFile[], pages?: number | null): string[] {
  if (!files.length) return ["Choose a file."];
  const kinds = files.map(fileKind);
  const unknown = files.filter((_, i) => !kinds[i]);
  if (unknown.length) return unknown.map((f) => `${f.name} can't be used here. This post takes ${acceptedLine(post.platform)}`);
  const has = (kind: OwnFileKind) => kinds.some((k) => k!.kind === kind);
  if (has("pdf") && !takesPdf(post.platform)) return ["A PDF can only go on a LinkedIn post."];
  if (has("pdf") && files.length > 1) return ["Upload the PDF on its own."];
  if (has("video") && files.length > 1) return ["Upload one video on its own."];

  const out: string[] = [];
  // A post on both Facebook and Instagram takes only what both take; Facebook has no video limit of its own here.
  const networks = pagesOf(post).length ? pagesOf(post) : [post.platform];
  const video = networks.map((n) => VIDEO_LIMITS[networkKey(n)]).find(Boolean);
  files.forEach((f, i) => {
    const kind = kinds[i]!.kind;
    const max = kind === "image" ? OWN_IMAGE_MAX : kind === "pdf" ? OWN_PDF_MAX : video?.maxBytes ?? OWN_VIDEO_MAX;
    if (f.size > max) out.push(`${f.name} is over ${max / MB} MB, the largest ${kind === "pdf" ? "PDF" : kind} this post takes.`);
    if (kind !== "video" || !video || f.seconds == null) return;
    if (video.minSeconds && f.seconds < video.minSeconds) out.push(`${f.name} is shorter than ${video.minSeconds} seconds, the shortest video ${video.name} takes.`);
    if (video.maxMinutes && f.seconds > video.maxMinutes * 60) out.push(`${f.name} is longer than ${video.maxMinutes} minutes, the longest video ${video.name} takes.`);
  });
  if (isStoryPost(post)) {
    if (files.length > 1) out.push("A Story is one image or one video.");
    return out;
  }
  // How many files and of which kind: what sending the post would say. The copy has its own checks at sending.
  const mediaUrls = kinds.map((k, i) => `https://upload.invalid/${i}.${k!.ext}`);
  out.push(...new Set(networks.flatMap((network) => publishProblems({ network, format: post.format, text: "-", mediaUrls }))));
  if (has("pdf") && pages != null && pages > SLIDES_MAX) out.push(`The PDF has ${pages} pages. This post takes up to ${SLIDES_MAX}.`);
  return out;
}
