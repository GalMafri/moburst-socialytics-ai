// supabase/functions/social-read/competitorSearch.ts
//
// A competitor's profile that a read did not confirm because it is missing
// or not the brand's (confirm.ts profile_not_found, no_link_to_brand,
// name_differs) has its real profile on the same platform searched for at
// once, with no person asked, the way the client's own is (ownSearch.ts).
// 1 Dec 2026: JustAnswer's homepage gave a Facebook and a LinkedIn handle
// that do not exist, Bigo Live's a Facebook page of someone else and an
// Instagram handle that does not exist, and HearMe gave none at all, so the
// three were blank in their clients' reports.
//
//   * The brand profile search (competitive/detectHandles.ts
//     findBrandProfiles: the competitor's homepage, then a web search whose
//     results must name its site) is told every handle already known to be
//     wrong for the competitor, so it searches past a homepage that links
//     one, and never brings one back.
//   * What it finds goes into competitor_handles as source search, in place
//     of the wrong automatic handle (one row per competitor and platform), so
//     the next round of reads (plan.ts, daily) reads the new one and leaves
//     the wrong one inactive with its reason (profiles.ts). It is confirmed
//     like any profile that was not found on the brand's site: it must link
//     the site.
//   * A handle a person entered (manual), one RivalIQ tracks and one a
//     person removed (rejected) are never touched.
//   * Searched once per wrong handle (social_profiles.searched_at), and once
//     for a competitor with no handle at all (competitors.profile_searched_at),
//     on the client's read platforms. The read round catches up on profiles
//     that were found wrong before this existed (plan.ts).
//   * A search is recorded as done only when it reached an answer (the web
//     search ran, or the site linked a profile on every platform asked about:
//     findBrandProfiles' searched). QA 1 Dec 2026: a Firecrawl outage, refusal,
//     timeout or missing key was recorded as "searched, nothing found", and
//     the daily swap (competitorSwap.ts) then took the competitor out of its
//     set for good. Such a search is left owed, so a later round tries again.
//
// The search is paid (Firecrawl), charged to the client through the paying
// desk under COMPETITOR_SEARCH_FEATURE. A search that fails never fails a
// read or a round.

import { canonicalProfileUrl, type DetectedHandle } from "../_shared/competitive/extractSocialHandles.ts";
import { readableHandles, SEARCHED_REASONS } from "../_shared/competitive/competitorSwap.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const COMPETITOR_SEARCH_FEATURE = "competitors.profile_search";

/**
 * The brand profile search, told the handles ("platform:handle", lowercased) already known to be wrong and the
 * platforms a profile is wanted on. searched: the search reached an answer (detectHandles.ts BrandProfiles).
 */
export type FindCompetitorProfiles = (brand: { name: string; website: string | null }, opts: { skip: string[]; want?: string[] }) => Promise<{ handles: DetectedHandle[]; ok: boolean; searched?: boolean }>;

export interface CompetitorSearchProfile {
  id: string;
  client_id: string;
  competitor_id: string | null;
  platform: string;
  handle: string;
  handle_source: string;
}

export interface CompetitorSearchResult {
  /**
   * searched: the search ran; found: the handle recorded, when one was. kept: a person's handle, or one already replaced.
   * not_searched: the search could not run (nothing recorded, so a later round tries again).
   */
  status: "not_competitor" | "kept" | "searched" | "not_searched";
  found?: string | null;
}

/** Sources the search never replaces: a person entered it, RivalIQ tracks it, or a person removed it. */
const KEPT_SOURCES = new Set(["manual", "rivaliq", "rejected"]);
const clean = (h: unknown) => String(h ?? "").trim().replace(/^@/, "");
const key = (platform: string, handle: unknown) => `${platform}:${clean(handle).toLowerCase()}`;

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
};

/** The competitor's handles the reads found missing or not the brand's, as "platform:handle" (lowercased). */
export async function wrongCompetitorHandles(db: Db, competitorId: string): Promise<string[]> {
  const rows = must(await db.from("social_profiles").select("platform, handle, confirmed, confirmed_reason").eq("competitor_id", competitorId).eq("confirmed", false),
    "read the competitor's unconfirmed profiles") as Array<{ platform: string; handle: string; confirmed_reason: string | null }> | null;
  return (rows ?? []).filter((r) => SEARCHED_REASONS.has(String(r.confirmed_reason))).map((r) => key(r.platform, r.handle));
}

async function competitorOf(db: Db, id: string): Promise<{ name: string; website: string | null } | null> {
  const row = must(await db.from("competitors").select("name, website_url").eq("id", id).maybeSingle(), "read the competitor") as { name?: string; website_url?: string | null } | null;
  return row?.name ? { name: String(row.name), website: row.website_url ? String(row.website_url) : null } : null;
}

async function markSearched(db: Db, profileId: string, now: Date) {
  must(await db.from("social_profiles").update({ searched_at: now.toISOString(), updated_at: now.toISOString() }).eq("id", profileId), "record the search on the profile");
}

const handleRow = (h: DetectedHandle, platform: string, now: Date) => ({
  handle: clean(h.handle), profile_url: h.profile_url || canonicalProfileUrl(platform, clean(h.handle)), source: "search", is_active: true,
  detection_confidence: h.confidence, detected_at: now.toISOString(),
});

/** Search for the real profile in place of a competitor's handle a read did not confirm, and record what it finds. */
export async function searchCompetitorProfile(db: Db, profile: CompetitorSearchProfile, find: FindCompetitorProfiles, now: Date): Promise<CompetitorSearchResult> {
  if (!profile.competitor_id) return { status: "not_competitor" };
  const competitorId = profile.competitor_id;
  if (KEPT_SOURCES.has(profile.handle_source)) {
    await markSearched(db, profile.id, now);
    return { status: "kept" };
  }
  const row = must(await db.from("competitor_handles").select("handle, source").eq("competitor_id", competitorId).eq("platform", profile.platform).maybeSingle(),
    "read the competitor's handle") as { handle: string | null; source: string | null } | null;
  // A person's choice since the read, or a handle already replaced (by an earlier search): nothing to search for.
  if (row && (KEPT_SOURCES.has(String(row.source)) || key(profile.platform, row.handle) !== key(profile.platform, profile.handle))) {
    await markSearched(db, profile.id, now);
    return { status: "kept" };
  }
  const brand = await competitorOf(db, competitorId);
  if (!brand) return { status: "kept" };

  const wrong = new Set([...(await wrongCompetitorHandles(db, competitorId)), key(profile.platform, profile.handle)]);
  const found = await find(brand, { skip: [...wrong] });
  const pick = found.handles.find((h) => h.platform === profile.platform && clean(h.handle) && !wrong.has(key(profile.platform, h.handle)));
  if (!pick && found.searched !== true) {
    console.warn(`[social-read] the search for competitor ${competitorId}'s ${profile.platform} profile could not run; it is tried again in a later round`);
    return { status: "not_searched", found: null };
  }
  await markSearched(db, profile.id, now);
  if (!pick) return { status: "searched", found: null };

  const write = handleRow(pick, profile.platform, now);
  if (row) {
    // Only over what the app wrote: a person's entry or removal made since the read above is kept.
    must(await db.from("competitor_handles").update(write).eq("competitor_id", competitorId).eq("platform", profile.platform).not("source", "in", "(manual,rivaliq,rejected)"),
      "record the competitor's searched profile");
  } else {
    must(await db.from("competitor_handles").upsert({ competitor_id: competitorId, client_id: profile.client_id, platform: profile.platform, ...write }, { onConflict: "competitor_id,platform", ignoreDuplicates: true }),
      "record the competitor's searched profile");
  }
  console.log(`[social-read] ${profile.platform} ${profile.handle} of competitor ${competitorId} is not the brand's; recorded ${write.handle} from the search`);
  return { status: "searched", found: write.handle };
}

export interface BareCompetitor {
  id: string;
  client_id: string;
  name: string;
  website_url: string | null;
}

/**
 * A competitor with no readable handle at all (HearMe), or only handles the
 * readers cannot address (a LinkedIn slug with a dot): its profiles on the
 * client's read platforms are searched for, once. A platform a person decided
 * (a removed handle, one switched off, one entered, one RivalIQ tracks) is
 * left as it is; an unreadable handle the app wrote gives way to the one found.
 */
export async function searchCompetitorWithoutHandles(db: Db, competitor: BareCompetitor, platforms: string[], find: FindCompetitorProfiles, now: Date): Promise<{ status: "has_handles" | "searched" | "not_searched"; found: string[] }> {
  const rows = (must(await db.from("competitor_handles").select("competitor_id, platform, handle, profile_url, is_active, source").eq("competitor_id", competitor.id), "read the competitor's handles") ?? []) as
    Array<{ competitor_id: string; platform: string; handle: string | null; profile_url: string | null; is_active: boolean | null; source: string | null }>;
  if (readableHandles(rows, competitor.id).length) return { status: "has_handles", found: [] };
  const byPerson = (r: (typeof rows)[number]) => KEPT_SOURCES.has(String(r.source)) || r.is_active === false;
  const decided = new Set(rows.filter(byPerson).map((r) => String(r.platform).toLowerCase()));
  const appWritten = new Set(rows.filter((r) => !byPerson(r)).map((r) => String(r.platform).toLowerCase()));
  const wrong = new Set(await wrongCompetitorHandles(db, competitor.id));
  const want = platforms.filter((p) => !decided.has(p));
  const result = await find({ name: competitor.name, website: competitor.website_url }, { skip: [...wrong], want });
  const picks = want.map((platform) => ({ platform, pick: result.handles.find((h) => h.platform === platform && clean(h.handle) && !wrong.has(key(platform, h.handle))) }))
    .filter((x): x is { platform: string; pick: DetectedHandle } => !!x.pick);
  if (!picks.length && result.searched !== true) {
    console.warn(`[social-read] the search for competitor ${competitor.name}'s profiles could not run; it is tried again in a later round`);
    return { status: "not_searched", found: [] };
  }
  const found: string[] = [];
  for (const { platform, pick } of picks) {
    if (appWritten.has(platform)) {
      // Only over what the app wrote: a person's entry or removal made since the read above is kept.
      must(await db.from("competitor_handles").update(handleRow(pick, platform, now)).eq("competitor_id", competitor.id).eq("platform", platform).not("source", "in", "(manual,rivaliq,rejected)"),
        "record the competitor's searched profile");
    } else {
      must(await db.from("competitor_handles").upsert({ competitor_id: competitor.id, client_id: competitor.client_id, platform, ...handleRow(pick, platform, now) }, { onConflict: "competitor_id,platform", ignoreDuplicates: true }),
        "record the competitor's searched profile");
    }
    found.push(`${platform}:${clean(pick.handle)}`);
  }
  must(await db.from("competitors").update({ profile_searched_at: now.toISOString() }).eq("id", competitor.id), "record the search on the competitor");
  if (found.length) console.log(`[social-read] competitor ${competitor.name} had no profile; recorded ${found.join(", ")} from the search`);
  return { status: "searched", found };
}
