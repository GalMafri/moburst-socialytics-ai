import { formatKind, isStoryFormat } from "@/lib/platform";
import { orientationAspect } from "@/lib/carouselOrientation";

/**
 * The box a generated variant is shown in.
 *
 * A clip or design is rendered at the ratio its platform wants, and the tile
 * has to agree with it. Tiles used to be a fixed portrait box with the media
 * cropped to fill, which quietly cut the headline off a 16:9 LinkedIn clip:
 * the file was right and the thumbnail was a lie. Pair this with
 * object-contain so nothing is ever cut, whatever the box turns out to be.
 */
export function tileAspectFor(input: { format?: string | null; platform?: string | null; carousel_orientation?: unknown } | null | undefined): string {
  // A LinkedIn carousel whose shape was chosen is shown in that shape.
  const chosen = orientationAspect(input);
  if (chosen) return chosen;
  const s = `${input?.format || ""} ${input?.platform || ""}`;
  if (/reel|stor|short|tiktok/i.test(s)) return "aspect-[9/16]";
  if (/landscape|horizontal|16:9|youtube|banner|article/i.test(s)) return "aspect-video";
  return "aspect-square";
}

/**
 * The frame a calendar card shows a post's design in: the shape the post is
 * seen in on its platform, so a cover-fitted design fills it. A Story, a
 * Reel or Short, and a video on TikTok or Instagram stand 9:16; LinkedIn and
 * X posts (and other videos) are square; every other feed post is 4:5. A
 * LinkedIn carousel or document whose shape was chosen is 4:5 or 16:9.
 */
export function cardAspectFor(input: { format?: string | null; platform?: string | null; carousel_orientation?: unknown } | null | undefined): string {
  const chosen = orientationAspect(input);
  if (chosen) return chosen;
  const format = input?.format ?? null;
  const platform = String(input?.platform ?? "");
  const kind = formatKind(format, platform);
  if (kind === "story" || kind === "short video" || isStoryFormat(String(format ?? ""))) return "aspect-[9/16]";
  if (kind === "video") return /tiktok|instagram|youtube/i.test(platform) ? "aspect-[9/16]" : "aspect-square";
  if (/linkedin|twitter|^x$|\bx\b/i.test(platform) || /square|1:1/i.test(String(format ?? ""))) return "aspect-square";
  return "aspect-[4/5]";
}
