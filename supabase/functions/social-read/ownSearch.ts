// supabase/functions/social-read/ownSearch.ts
//
// When a read finds that the client's own profile does not exist (confirm.ts
// profile_not_found), the right handle is looked for at once, with no person
// asked (Lital, 29 Nov 2026: "it should be done automatically"). The brand
// profile search (competitive/detectHandles.ts findBrandProfiles: the
// client's homepage, then a web search whose results must name the client's
// site) gives the candidates; the first on the same platform that is not a
// handle already known to be missing is recorded in client_public_profiles
// as source search. The next round of reads (plan.ts, daily) picks it up as
// a new profile, which is confirmed like any searched one before its posts
// are read (it must link the client's site).
//
//   * When the search finds nothing, the missing handle the app wrote is taken
//     off the list, so the profile list never names a handle that does not
//     exist (Olo, 8 Dec 2026).
//   * A person's entry and a profile a person removed are never replaced.
//   * The client's Sprout account (source sprout) is its connected account:
//     it is not searched for.
//   * A missing handle is searched for once: an unconfirmed profile is not
//     read again (plan.ts toRead), and every handle known to be missing is
//     left out of the candidates, so the search never brings one back. The
//     lifecycle never writes a missing handle back either
//     (strategy/profiles.ts desiredProfiles).
//
// The search is paid (Firecrawl), charged to the client through the paying
// desk with the read job as the execution.

import { canonicalProfileUrl, type DetectedHandle } from "../_shared/competitive/extractSocialHandles.ts";
import { missingOwnHandles } from "../_shared/strategy/profiles.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const OWN_SEARCH_FEATURE = "competitors.own_profile_search";

export interface OwnSearchProfile {
  client_id: string;
  competitor_id: string | null;
  platform: string;
  handle: string;
  handle_source: string;
}

/**
 * The brand profile search, told the handles ("platform:handle", lowercased) known to be missing: it leaves them out
 * and searches the web for their platform even when the homepage links them (Olo, 29 Nov 2026: the homepage's
 * Instagram handle does not exist, and the search used to stop there).
 */
export type FindBrandProfiles = (brand: { name: string; website: string | null }, opts: { skip: string[] }) => Promise<{ handles: DetectedHandle[]; ok: boolean }>;

export interface OwnSearchResult {
  /** searched: the search ran; found: the handle recorded, when one was. */
  status: "not_own" | "kept" | "searched";
  found?: string | null;
}

const clean = (h: unknown) => String(h ?? "").trim().replace(/^@/, "");
const KEPT_SOURCES = new Set(["person", "removed", "sprout"]);

export async function searchMissingOwnProfile(db: Db, profile: OwnSearchProfile, find: FindBrandProfiles, now: Date): Promise<OwnSearchResult> {
  if (profile.competitor_id) return { status: "not_own" };
  if (KEPT_SOURCES.has(profile.handle_source)) return { status: "kept" };
  const { data: row, error: rowError } = await db.from("client_public_profiles").select("handle, source").eq("client_id", profile.client_id).eq("platform", profile.platform).maybeSingle();
  if (rowError) throw new Error(`Could not read the client's public profile: ${rowError.message}`);
  if (row && KEPT_SOURCES.has(String(row.source))) return { status: "kept" };
  const { data: client, error: clientError } = await db.from("clients").select("name, website_url").eq("id", profile.client_id).maybeSingle();
  if (clientError) throw new Error(`Could not read the client: ${clientError.message}`);
  if (!client?.name) return { status: "kept" };

  const missing = new Set([...(await missingOwnHandles(db, profile.client_id)), `${profile.platform}:${clean(profile.handle).toLowerCase()}`]);
  const found = await find({ name: String(client.name), website: client.website_url ? String(client.website_url) : null }, { skip: [...missing] });
  const pick = found.handles.find((h) => h.platform === profile.platform && clean(h.handle) && !missing.has(`${profile.platform}:${clean(h.handle).toLowerCase()}`));
  if (!pick) {
    if (row && clean(row.handle).toLowerCase() === clean(profile.handle).toLowerCase()) {
      const { error } = await db.from("client_public_profiles").delete().eq("client_id", profile.client_id).eq("platform", profile.platform).eq("handle", row.handle).not("source", "in", "(person,removed,sprout)");
      if (error) throw new Error(`Could not take the missing profile off the client's list: ${error.message}`);
    }
    return { status: "searched", found: null };
  }

  const handle = clean(pick.handle);
  const write = { handle, url: pick.profile_url || canonicalProfileUrl(profile.platform, handle), source: "search", updated_by: null, updated_at: now.toISOString() };
  if (row) {
    // Only over what the app wrote: a person's entry made since the read above is kept.
    const { error } = await db.from("client_public_profiles").update(write).eq("client_id", profile.client_id).eq("platform", profile.platform).not("source", "in", "(person,removed)");
    if (error) throw new Error(`Could not record the client's searched profile: ${error.message}`);
  } else {
    const { error } = await db.from("client_public_profiles").upsert({ client_id: profile.client_id, platform: profile.platform, ...write }, { onConflict: "client_id,platform", ignoreDuplicates: true });
    if (error) throw new Error(`Could not record the client's searched profile: ${error.message}`);
  }
  console.log(`[social-read] ${profile.platform} ${profile.handle} of client ${profile.client_id} does not exist; recorded ${handle} from the search`);
  return { status: "searched", found: handle };
}
