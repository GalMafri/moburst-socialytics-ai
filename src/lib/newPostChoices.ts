/**
 * What a new post can be: its format and the platforms that format can go to.
 * Shared by the one-post form and the several-posts form of the New post
 * dialog (NewPostDialog.tsx).
 */

import { FORMAT_LABELS, canBeStory } from "@/lib/platform";

export const FORMATS = [
  { value: "auto", label: "Best fit for the idea" },
  { value: "Image", label: FORMAT_LABELS.image },
  { value: "Carousel", label: FORMAT_LABELS.carousel },
  { value: "Reel", label: FORMAT_LABELS["short video"] },
  { value: "Story", label: FORMAT_LABELS.story },
];

/** The formats a new post can take for a client with these platforms: Story whenever it has Instagram or Facebook. */
export function formatChoices(platforms: string[]) {
  return FORMATS.filter((f) => f.value !== "Story" || platforms.some(canBeStory));
}

/** The platforms a post of this format can go to: a Story only to Instagram or Facebook. */
export function platformChoices(platforms: string[], format: string): string[] {
  return format === "Story" ? platforms.filter(canBeStory) : platforms;
}

/** The chosen platform once the format changes: kept when it still fits, else the only one that fits, else none. */
export function platformOnFormat(platform: string, format: string, platforms: string[]): string {
  const fits = platformChoices(platforms, format);
  if (platform && fits.includes(platform)) return platform;
  return fits.length === 1 ? fits[0] : "";
}
