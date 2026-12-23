// supabase/functions/_shared/sprout/publishRules.ts
//
// What each network accepts in a post scheduled through Sprout, checked
// before anything is sent, so Sprout never refuses a post a person scheduled.
// The scheduling dialog checks the same rules as schedule-sprout-post, so the
// dialog shows what a post needs while it is being prepared and the server
// never sends one the network would refuse. Pure: no Deno, no network.

import { formatKind } from "../calendar/reasonText.ts";
import { isStoryPost } from "../design/story.ts";
import { SLIDES_MAX } from "../picture/contract.ts";

export interface PublishInput {
  /** The post's network as any source names it (Sprout network type, platform name). */
  network: string | null | undefined;
  text: string;
  mediaUrls: string[];
  /** When the post goes out (ISO). */
  sendAt?: string | null;
  now?: Date;
  /** The post's format: a Story is posted by hand (_shared/design/story.ts), and a LinkedIn carousel goes as one PDF (sentAsPdf). */
  format?: string | null;
}

interface NetworkRule {
  name: string;
  maxChars: number;
  maxHashtags?: number;
  /** The post must carry media: any, or a video. */
  needs?: "media" | "video";
  maxMedia: number;
  /** At most one video, and a video is the only item. */
  singleVideo?: boolean;
}

const RULES: Record<string, NetworkRule> = {
  instagram: { name: "Instagram", maxChars: 2200, maxHashtags: 30, needs: "media", maxMedia: 10 },
  tiktok: { name: "TikTok", maxChars: 2200, needs: "video", maxMedia: 1 },
  facebook: { name: "Facebook", maxChars: 63206, maxMedia: 10 },
  linkedin: { name: "LinkedIn", maxChars: 3000, maxMedia: 9, singleVideo: true },
  x: { name: "X", maxChars: 280, maxMedia: 4, singleVideo: true },
  youtube: { name: "YouTube", maxChars: 5000, needs: "video", maxMedia: 1 },
  pinterest: { name: "Pinterest", maxChars: 500, needs: "media", maxMedia: 1 },
  threads: { name: "Threads", maxChars: 500, maxMedia: 10 },
};

// Code points X counts as one; every other character (CJK, emoji) counts as
// two. twitter-text v3 config ("weightedLength", ranges of weight 100).
const X_LIGHT: Array<[number, number]> = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const X_LINK = /https?:\/\/\S+/gi;

/**
 * The length X gives the copy: each link counts as 23 (X shortens every link
 * to t.co), and a character outside X's light ranges counts as two, an emoji
 * sequence as one such character. QA 22 Nov 2026: the raw length refused X
 * posts whose copy fit but whose link was long.
 */
export function xLength(text: string): number {
  let n = 0;
  const rest = text.replace(X_LINK, () => {
    n += 23;
    return "";
  });
  // Intl.Segmenter is ES2022; the app's type library is ES2020, so it is typed here.
  const Segmenter = (typeof Intl !== "undefined" ? (Intl as unknown as { Segmenter?: new (locale: string, o: { granularity: "grapheme" }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter : undefined);
  const graphemes = Segmenter
    ? [...new Segmenter("en", { granularity: "grapheme" }).segment(rest)].map((s) => s.segment)
    : [...rest];
  for (const g of graphemes) {
    const cp = g.codePointAt(0) ?? 0;
    n += X_LIGHT.some(([a, b]) => cp >= a && cp <= b) ? 1 : 2;
  }
  return n;
}

/** One key per network, from a Sprout network type or a platform name. */
export function networkKey(value: string | null | undefined): string {
  const v = String(value ?? "").toLowerCase();
  if (v.includes("insta")) return "instagram";
  if (v.includes("tiktok")) return "tiktok";
  if (v.includes("linkedin")) return "linkedin";
  if (v.includes("youtu")) return "youtube";
  if (v.includes("pinterest")) return "pinterest";
  if (v.includes("threads")) return "threads";
  if (v.includes("facebook") || v.startsWith("fb")) return "facebook";
  if (v === "x" || v.includes("twitter")) return "x";
  return v;
}

const VIDEO = /\.(mp4|mov|m4v|webm)(\?|#|$)/i;
export const isVideoUrl = (url: string) => VIDEO.test(url) || /^data:video\//i.test(url);
/**
 * Whether the post goes to Sprout as one PDF: a LinkedIn carousel or document
 * whose files are all images. LinkedIn's carousel is a document people swipe
 * through; several images on LinkedIn are a photo grid (social team, 23 Dec
 * 2026). The PDF is made when the post is sent (schedule-sprout-post/sprout/document.ts).
 */
export function sentAsPdf(post: { network: string | null | undefined; format?: string | null; mediaUrls: string[] }): boolean {
  if (networkKey(post.network) !== "linkedin") return false;
  const kind = formatKind(post.format, "linkedin");
  const media = (post.mediaUrls ?? []).filter((u) => typeof u === "string" && u.trim());
  return (kind === "carousel" || kind === "document") && media.length > 1 && !media.some((u) => isVideoUrl(u) || /\.pdf(\?|#|$)/i.test(u));
}

/** The longest title Sprout's Document Title box takes. */
export const DOCUMENT_TITLE_MAX = 200;
const FIRST_LINE_MAX = 100;

/**
 * The title a LinkedIn PDF goes with until a person writes their own: the
 * copy's first sentence, from its first line, without links and hashtags, cut
 * at a word. LinkedIn asks for a title on every document (Lital, 23 Dec 2026).
 */
export function documentTitle(text: string): string {
  const line = text.split(/\r?\n/).map((l) => l.replace(/https?:\/\/\S+/gi, "").replace(/#[\p{L}\p{N}_]+/gu, "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  const sentence = (/^.{12,}?[.!?…](?=\s|$)/u.exec(line)?.[0] ?? line).replace(/(?<!\.)\.$/, "");
  const chars = [...sentence];
  if (chars.length <= FIRST_LINE_MAX) return sentence || "Carousel";
  const cut = chars.slice(0, FIRST_LINE_MAX + 1).join("");
  const space = cut.lastIndexOf(" ");
  return space > 0 ? cut.slice(0, space) : chars.slice(0, FIRST_LINE_MAX).join("");
}

/** A title as a person wrote it, on one line and no longer than Sprout takes; the copy's own when it is empty. */
export function documentTitleOf(written: string | null | undefined, text: string): string {
  const clean = String(written ?? "").replace(/\s+/g, " ").trim();
  return clean ? [...clean].slice(0, DOCUMENT_TITLE_MAX).join("").trim() : documentTitle(text);
}

const count = (n: number) => n.toLocaleString("en-US");

/**
 * Sprout's Publishing API cannot create Story posts ("story posts cannot be
 * created directly; those will be created as media posts"), so a Story is
 * never sent: it is posted by hand.
 */
export const STORY_NOT_SCHEDULABLE = "Stories can't be scheduled through Sprout. Post this one from the Instagram or Facebook app, or Meta Business Suite.";

/**
 * What stops this post from being scheduled, as plain sentences about the
 * post. Empty when Sprout will take it.
 */
export function publishProblems(input: PublishInput): string[] {
  if (isStoryPost({ format: input.format, platform: input.network })) return [STORY_NOT_SCHEDULABLE];
  const rule = RULES[networkKey(input.network)];
  const text = String(input.text ?? "");
  const media = (input.mediaUrls ?? []).filter((u) => typeof u === "string" && u.trim());
  const out: string[] = [];
  if (!text.trim() && !media.length) out.push("The post has no copy yet.");
  // Sprout fetches each file from its address, so it has to be a web address.
  if (media.some((u) => !/^https:\/\//i.test(u))) out.push("One of the attached files has no web address Sprout can read.");
  if (input.sendAt) {
    const at = Date.parse(input.sendAt);
    if (!Number.isFinite(at)) out.push("The date and time are not complete.");
    else if (at <= (input.now ?? new Date()).getTime() + 60_000) out.push("The time has already passed.");
  }
  if (!rule) return out;
  const chars = rule === RULES.x ? xLength(text) : [...text].length;
  if (chars > rule.maxChars) out.push(`The copy is ${count(chars)} characters. ${rule.name} takes up to ${count(rule.maxChars)}.`);
  const tags = (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
  if (rule.maxHashtags && tags > rule.maxHashtags) out.push(`The copy has ${tags} hashtags. ${rule.name} takes up to ${rule.maxHashtags}.`);
  const videos = media.filter(isVideoUrl).length;
  if (rule.needs === "media" && !media.length) out.push(`${rule.name} posts need an image or a video.`);
  if (rule.needs === "video" && !videos) out.push(`${rule.name} posts need a video.`);
  if (sentAsPdf({ network: input.network, format: input.format, mediaUrls: media })) {
    if (media.length > SLIDES_MAX) out.push(`${media.length} slides are attached. A LinkedIn carousel takes up to ${SLIDES_MAX}.`);
  } else if (media.length > rule.maxMedia) out.push(`${media.length} files are attached. ${rule.name} takes up to ${rule.maxMedia}.`);
  if (rule.singleVideo && videos && media.length > 1) out.push(`${rule.name} takes a video on its own, without other files.`);
  return out;
}
