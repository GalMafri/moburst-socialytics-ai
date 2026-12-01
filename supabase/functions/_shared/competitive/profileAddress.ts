// supabase/functions/_shared/competitive/profileAddress.ts
//
// How the public profile reads (social-read/readers) turn a handle and a
// stored address into the profile's address, and the address back into the
// handle they key on. One definition for the readers, the profiles the reads
// want (social-read/profiles.ts wantedProfiles) and the swap's idea of a
// readable handle (competitorSwap.ts readableHandles).
//
// QA 1 Dec 2026: the swap counted any non-empty handle on a read platform as
// readable, while the reads used only the handles their reader can address.
// A LinkedIn slug with a dot (linkedin.com/company/booking.com) never got a
// profile, so its competitor waited for a read for ever: never searched,
// never swapped.

export type ReadPlatform = "instagram" | "facebook" | "tiktok" | "linkedin";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const FACEBOOK_RESERVED = new Set(["sharer", "sharer.php", "share", "pages", "groups", "events", "watch", "profile.php", "people", "marketplace", "login", "help", "policies", "hashtag", "reel", "reels", "story.php", "permalink.php"]);
const INSTAGRAM_RESERVED = new Set(["p", "reel", "reels", "tv", "stories", "explore", "accounts"]);

/** A Facebook address's page name, lowercased, or "". */
export const facebookSlug = (url: string) => (url.match(/facebook\.com\/([A-Za-z0-9.\-_]+)/i)?.[1] ?? "").toLowerCase();

/** A LinkedIn company page's address in one form, or "" when the value is not one. */
export const linkedinPage = (v: unknown) => {
  const m = str(v).match(/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/([a-z0-9_-]+)(?:\/|\?|$)/i);
  return m ? `https://www.linkedin.com/company/${m[1].toLowerCase()}` : "";
};

/** A TikTok address's handle, lowercased, or "". */
export const tiktokHandle = (url: string) => (url.match(/tiktok\.com\/@([a-z0-9._]+)/i)?.[1] ?? "").toLowerCase();

export interface ProfileAddress {
  /** The profile's address from a handle and a stored address, or "" when they make none. */
  profileUrl(handle: string, url: string | null): string;
  /** The handle the reader keys on, from the profile's address. */
  handleOf(url: string): string;
}

export const PROFILE_ADDRESS: Record<ReadPlatform, ProfileAddress> = {
  instagram: {
    profileUrl(handle, url) {
      const h = (str(url).match(/instagram\.com\/([a-z0-9._]+)/i)?.[1] ?? str(handle)).replace(/^@/, "").toLowerCase();
      return /^[a-z0-9._]{1,30}$/.test(h) && !INSTAGRAM_RESERVED.has(h) ? `https://www.instagram.com/${h}/` : "";
    },
    handleOf: (url) => (url.match(/instagram\.com\/([a-z0-9._]+)/i)?.[1] ?? "").toLowerCase(),
  },
  facebook: {
    profileUrl(handle, url) {
      const h = facebookSlug(str(url)) || str(handle).replace(/^@/, "").toLowerCase();
      return /^[a-z0-9.\-_]{2,80}$/.test(h) && !FACEBOOK_RESERVED.has(h) ? `https://www.facebook.com/${h}` : "";
    },
    handleOf: (url) => facebookSlug(url),
  },
  tiktok: {
    profileUrl(handle, url) {
      const h = tiktokHandle(str(url)) || str(handle).replace(/^@/, "").toLowerCase();
      return /^[a-z0-9._]{2,24}$/.test(h) ? `https://www.tiktok.com/@${h}` : "";
    },
    handleOf: tiktokHandle,
  },
  linkedin: {
    profileUrl: (handle, url) => linkedinPage(url) || (/^[a-z0-9_-]+$/i.test(str(handle)) ? linkedinPage(`https://www.linkedin.com/company/${str(handle)}`) : ""),
    handleOf: (url) => (linkedinPage(url).match(/\/company\/([a-z0-9_-]+)/)?.[1] ?? ""),
  },
};

/**
 * The handle the reads would key on for this handle and stored address, or ""
 * when the platform is not read or its reader cannot address the handle.
 */
export function readerHandle(platform: string, handle: unknown, url: unknown): string {
  const p = String(platform).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PROFILE_ADDRESS, p)) return "";
  const address = PROFILE_ADDRESS[p as ReadPlatform];
  const profileUrl = address.profileUrl(String(handle ?? ""), typeof url === "string" ? url : null);
  return profileUrl ? address.handleOf(profileUrl) : "";
}
