import { formatKind } from "@/lib/platform";

/** The shape a person chooses for a LinkedIn carousel or document (17 Dec 2026). */
export type Orientation = "vertical" | "horizontal";

/** A kept choice as one of the two words, or null (none chosen). */
export function cleanOrientation(v: unknown): Orientation | null {
  return v === "vertical" || v === "horizontal" ? v : null;
}

/** Whether the post's shape can be chosen: a LinkedIn carousel or document. The server decides the same way (platformSize.ts canChooseOrientation). */
export function canChooseOrientation(post: { platform?: string | null; format?: string | null } | null | undefined): boolean {
  if (!/linkedin/i.test(String(post?.platform ?? ""))) return false;
  const kind = formatKind(post?.format, post?.platform);
  return kind === "carousel" || kind === "document";
}

/** The shape kept on the post (calendar_posts.raw.carousel_orientation, spread into the post), or null. */
export function orientationOf(post: object | null | undefined): Orientation | null {
  return cleanOrientation((post as { carousel_orientation?: unknown } | null | undefined)?.carousel_orientation);
}

/** The frame a chosen shape is shown in; null when the post has no choice (it is shown as it always was). */
export function orientationAspect(post: { platform?: string | null; format?: string | null; carousel_orientation?: unknown } | null | undefined): string | null {
  const chosen = canChooseOrientation(post) ? orientationOf(post) : null;
  return chosen === "horizontal" ? "aspect-video" : chosen === "vertical" ? "aspect-[4/5]" : null;
}
