// supabase/functions/social-read/confirm.ts
//
// Whether a public profile is the brand's own, before its posts are read
// (plan of 25 Nov 2026, section 4). Nobody is asked to approve anything: an
// unconfirmed profile is simply not read, and staff see why.
//
//   * A profile a person entered is confirmed (competitor_handles source
//     manual, client_public_profiles source person), and so is one RivalIQ
//     tracks (source rivaliq): a person set that tracking up. So is the
//     client's own account connected in Sprout (source sprout).
//   * Otherwise the profile's own record (one cheap profile read) decides:
//     it is confirmed when it links the brand's website, or when its name
//     matches the brand and the brand's website links to it.
//   * A profile that is not there, is private (or a Facebook page a
//     logged-out visitor cannot see), or is a personal Facebook profile is not
//     confirmed. A private one, a page a logged-out visitor cannot see, or a
//     personal profile is not confirmed whoever chose it, a person or Sprout:
//     its posts cannot be read (1 Dec 2026, European Wax Center's Facebook).
//
// "The brand's website links to it": the handle was found on the brand's own
// site with the score the competitor review already trusts (detection
// confidence 0.8 or more; competitive/extractSocialHandles.ts), or the
// client's own profile came from its homepage links (source website).
//
// A client with no website has no site to link (Parure La Plee and Faranak,
// 2 Dec 2026). Its own profile the web search found (source search, found
// only under the brand's own name, competitive/detectHandles.ts) is
// confirmed when the profile's name or handle is the brand's name
// (name_and_search); without that rule such a profile was never read, and
// its client had no posts to take a brief, pillars and competitors from.
//
// A client whose site links none of its profiles (EPIC Studios, 2 Dec 2026:
// its TikTok @epic_studios_inc links epicstudios.ai and is read; an Instagram
// that links no site was refused as no_link_to_brand and never read). Its own
// profile the search found is confirmed, when its name or handle is the
// brand's name, by either of two things that tie it to the brand as surely as
// a link: its handle is the handle of another of the client's own profiles
// already confirmed (same_handle_as_own), or its handle is the site's address
// ("epicstudiosai" for epicstudios.ai: handle_names_site). A handle that is
// only the site's name without its suffix ("parure" for parure.app) is not
// enough: another brand of that name may hold it.

import type { ProfileRecord } from "./readers/types.ts";

export type ConfirmReason =
  | "entered_by_person" | "tracked_in_rivaliq" | "connected_in_sprout" | "links_brand_site" | "name_and_site_link" | "name_and_search"
  | "same_handle_as_own" | "handle_names_site"
  | "profile_not_found" | "private" | "not_a_page" | "name_differs" | "no_link_to_brand";

export interface Confirmation {
  confirmed: boolean;
  reason: ConfirmReason;
}

/** Sources that mean a person chose the profile. */
const BY_PERSON = new Set(["manual", "person"]);

export interface ConfirmInput {
  /** competitor_handles.source or client_public_profiles.source. */
  source: string;
  /** The brand's website links to the profile (see the header). */
  foundOnSite: boolean;
  brand: { name: string; website: string | null };
  handle: string;
  /** The client's own profile (competitor_id null), not a competitor's. */
  own?: boolean;
  /** The profile's own record; null when the read found none. */
  record: ProfileRecord | null;
  /** The handles of the client's other own profiles already confirmed (for the client's own profile). */
  ownHandles?: string[];
}

/** A confirmation that needs no read, or null when the profile's record must decide. */
export function confirmedWithoutRead(source: string): Confirmation | null {
  if (BY_PERSON.has(source)) return { confirmed: true, reason: "entered_by_person" };
  if (source === "rivaliq") return { confirmed: true, reason: "tracked_in_rivaliq" };
  // The client's own account connected in Sprout (social-read/profiles.ts): it is the client's.
  if (source === "sprout") return { confirmed: true, reason: "connected_in_sprout" };
  return null;
}

export function confirmProfile(i: ConfirmInput): Confirmation {
  const r = i.record;
  if (r?.found && !r.page) return { confirmed: false, reason: "not_a_page" };
  if (r?.found && r.private) return { confirmed: false, reason: "private" };
  // A person's entry, a profile RivalIQ tracked or the client's Sprout account stands even when the record read failed
  // to come back: its posts read says whether it can be read (readJob.ts emptyAnswer).
  const given = confirmedWithoutRead(i.source);
  if (given) return given;
  if (!r || !r.found) return { confirmed: false, reason: "profile_not_found" };
  if (linksSite(r, i.brand.website)) return { confirmed: true, reason: "links_brand_site" };
  if (i.foundOnSite) {
    return nameMatches(i.brand.name, r.name, i.handle) ? { confirmed: true, reason: "name_and_site_link" } : { confirmed: false, reason: "name_differs" };
  }
  // The client has no website to link: its own profile the search found under its name stands on the name.
  if (i.own && i.source === "search" && !siteHost(i.brand.website)) {
    return nameMatches(i.brand.name, r.name, i.handle) ? { confirmed: true, reason: "name_and_search" } : { confirmed: false, reason: "name_differs" };
  }
  // The client's site links none of its profiles: its own searched profile stands on its handle (see the header).
  if (i.own && i.source === "search" && nameMatches(i.brand.name, r.name, i.handle)) {
    if (sharesOwnHandle(i.handle, i.ownHandles)) return { confirmed: true, reason: "same_handle_as_own" };
    if (handleNamesSite(i.handle, i.brand.website)) return { confirmed: true, reason: "handle_names_site" };
  }
  return { confirmed: false, reason: "no_link_to_brand" };
}

/** A handle as it is compared across platforms: lowercased, letters and digits only ("epic_studios_inc" and "epic.studios.inc" are one). */
export const handleStem = (h: string | null | undefined) => String(h ?? "").trim().replace(/^@/, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The handle is one of the client's other confirmed own handles (four characters or more, so a short one tells no brand apart). */
export function sharesOwnHandle(handle: string, own: string[] | null | undefined): boolean {
  const stem = handleStem(handle);
  return stem.length >= 4 && (own ?? []).some((h) => handleStem(h) === stem);
}

/** The handle is the site's address, its suffix included: "epicstudios.ai" or "epicstudiosai" for epicstudios.ai. */
export function handleNamesSite(handle: string, website: string | null | undefined): boolean {
  const host = siteHost(website);
  return !!host && handleStem(handle) === handleStem(host);
}

/** The site's host without www, lowercased, or "" when the value is not an address. */
export function siteHost(v: string | null | undefined): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** The host's name without its public suffix: poliform.it and poliform.com are both "poliform". */
const brandLabel = (host: string) => {
  const parts = host.split(".");
  if (parts.length < 2) return host;
  // co.uk, com.au and the like: the label before the two-part suffix.
  const twoPart = parts.length >= 3 && parts[parts.length - 2].length <= 3 && parts[parts.length - 1].length === 2;
  return parts[parts.length - (twoPart ? 3 : 2)];
};

/** The profile links the brand's site: the same host or a subdomain of it, or the same name under another country's domain. */
export function linksSite(r: ProfileRecord, website: string | null): boolean {
  const brand = siteHost(website);
  if (!brand) return false;
  const label = brandLabel(brand);
  const hosts = [...r.links.map(siteHost), ...[...r.bio.matchAll(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => siteHost(m[1]))].filter(Boolean);
  return hosts.some((h) => h === brand || h.endsWith(`.${brand}`) || brand.endsWith(`.${h}`) || (label.length >= 5 && brandLabel(h) === label));
}

const compact = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "");
const LEGAL = /\b(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|pllc|pc|group|official)\b\.?/gi;

/** The profile's name (or its handle) and the brand's name are the same name: one holds the other, ignoring legal words, spaces and punctuation. */
export function nameMatches(brand: string, name: string | null, handle: string): boolean {
  const b = compact(brand.replace(/\([^)]*\)/g, " ").replace(LEGAL, " "));
  if (b.length < 3) return false;
  return [name ?? "", handle].some((n) => {
    const c = compact(n.replace(LEGAL, " "));
    return c.length >= 3 && (c.includes(b) || (b.includes(c) && c.length >= Math.min(5, b.length)));
  });
}
