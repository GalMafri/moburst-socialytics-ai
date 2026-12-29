/**
 * What a new post can be: its format and the platforms that format can go to.
 * Shared by the one-post form and the several-posts form of the New post
 * dialog (NewPostDialog.tsx).
 */

import { FORMAT_LABELS, canBeStory, normalizePlatform } from "@/lib/platform";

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

/** One post for both, offered beside the single platforms when the client has both (never for a Story). */
export const BOTH_PAGES = "Facebook and Instagram";

/** The one-post form's platforms: the ones its format can go to, and both Facebook and Instagram as one choice. */
export function onePostPlatforms(platforms: string[], format: string): string[] {
  const has = (key: string) => platforms.some((p) => normalizePlatform(p) === key);
  return [...platformChoices(platforms, format), ...(format !== "Story" && has("facebook") && has("instagram") ? [BOTH_PAGES] : [])];
}

/** What a choice is saved as: its platform, and the other one for a post on both. Instagram leads: its rules are the tighter ones. */
export function savedPlatforms(choice: string): { platform: string; also_on: string | null } {
  return choice === BOTH_PAGES ? { platform: "Instagram", also_on: "Facebook" } : { platform: choice, also_on: null };
}

/** The chosen platform once the format changes: kept when it still fits, else the only one that fits, else none. */
export function platformOnFormat(platform: string, format: string, platforms: string[]): string {
  const fits = platformChoices(platforms, format);
  if (platform && onePostPlatforms(platforms, format).includes(platform)) return platform;
  return fits.length === 1 ? fits[0] : "";
}
