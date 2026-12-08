// supabase/functions/_shared/strategy/profiles.ts
//
// The client's own public profiles (client_public_profiles; spec: docs/
// superpowers/specs/2026-11-03-strategy-v2-design.md, section 3, "Where
// profiles come from"), filled from data so nobody has to: RivalIQ's record
// of the client company (the tracking step's result) first, then the links on
// the client's homepage (brand_read's site_profiles), then, when neither gave
// any, a web search for the brand's profiles (the accounts step's
// profile_search, source "search"), one profile per platform. The competitor_handles rules hold: a person's entry is never
// overwritten, and a profile a person removed never comes back.
//
// A handle the competitor reads found does not exist (social_profiles,
// confirmed_reason profile_not_found) is never written again, from any
// source: the reads then search for the right one and record it as source
// search (social-read/ownSearch.ts), and that row stays (Olo and European
// Wax Center, 29 Nov 2026: the homepage linked handles that do not exist).
// When nothing replaces it, the row the app wrote for that handle is taken
// off the list (Olo, 8 Dec 2026: its profile list still named the Instagram
// handle the reads found missing). A person's entry stays.

import { canonicalProfileUrl } from "../competitive/extractSocialHandles.ts";
import { normName, textHash } from "../lifecycle/names.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const PROFILE_PLATFORMS = ["instagram", "facebook", "tiktok", "youtube", "x", "linkedin"] as const;

export interface ProfileRow { platform: string; handle: string; url: string | null; source: "rivaliq" | "website" | "search" | "person" | "removed" }

/** A profile the web search found (competitive/detectHandles.ts findBrandProfiles). */
export interface SearchedProfile { platform: string; handle: string; profile_url?: string | null }

const clean = (h: unknown) => String(h ?? "").trim().replace(/^@/, "");

/**
 * The profiles the table should hold: what people set or removed stays as it
 * is; elsewhere RivalIQ's record wins over the homepage, and a platform the
 * homepage links several profiles on takes the one named like the brand, or
 * none.
 */
export function desiredProfiles(i: { rows: ProfileRow[]; rivaliq: Array<{ platform: string; handle: string; profile_url?: string | null }>; site: string[]; brand: string; searched?: SearchedProfile[]; missing?: string[] }): ProfileRow[] {
  const out = new Map<string, ProfileRow>();
  for (const r of i.rows) if (r.source === "person" || r.source === "removed") out.set(r.platform, r);
  const brand = normName(i.brand).replace(/\s+/g, "");
  const missing = new Set((i.missing ?? []).map((k) => k.toLowerCase()));
  const exists = (platform: string, h: unknown) => !missing.has(`${platform}:${clean(h).toLowerCase()}`);
  for (const platform of PROFILE_PLATFORMS) {
    if (out.has(platform)) continue;
    const fromRivalIq = i.rivaliq.find((h) => h.platform === platform && clean(h.handle) && exists(platform, h.handle));
    if (fromRivalIq) {
      const handle = clean(fromRivalIq.handle);
      out.set(platform, { platform, handle, url: fromRivalIq.profile_url || canonicalProfileUrl(platform, handle), source: "rivaliq" });
      continue;
    }
    // One handle per lower-cased name, in the case a link wrote it (the list holds both).
    const byLower = new Map<string, string>();
    for (const h of i.site.filter((k) => k.startsWith(`${platform}:`)).map((k) => k.slice(platform.length + 1)).filter((h) => h && exists(platform, h))) {
      const lower = h.toLowerCase();
      if (!byLower.has(lower) || h !== lower) byLower.set(lower, h);
    }
    const linked = [...byLower.values()];
    const handle = linked.length === 1 ? linked[0] : linked.find((h) => brand && h.toLowerCase().replace(/[^a-z0-9]/g, "").includes(brand));
    if (handle) {
      out.set(platform, { platform, handle, url: canonicalProfileUrl(platform, handle), source: "website" });
      continue;
    }
    const searched = (i.searched ?? []).find((h) => h.platform === platform && clean(h.handle) && exists(platform, h.handle));
    if (searched) {
      const h = clean(searched.handle);
      out.set(platform, { platform, handle: h, url: searched.profile_url || canonicalProfileUrl(platform, h), source: "search" });
    }
  }
  return PROFILE_PLATFORMS.filter((p) => out.has(p)).map((p) => out.get(p)!);
}

/** The profiles as one key, for the strategy's inputs. */
export const profilesKey = (rows: ProfileRow[]) => textHash(rows.filter((r) => r.source !== "removed").map((r) => `${r.platform}:${r.handle.toLowerCase()}`).join("|"));

/** What the lifecycle reads to fill the table: the rows, RivalIQ's handles for the client company and the homepage's links. */
export async function profileInputs(db: Db, client: { id: string; name: string }, results: { tracking?: Record<string, unknown> | null; brand_read?: Record<string, unknown> | null; accounts?: Record<string, unknown> | null }) {
  const { data, error } = await db.from("client_public_profiles").select("platform, handle, url, source").eq("client_id", client.id);
  if (error) throw new Error(`Could not read the client's public profiles: ${error.message}`);
  const rivaliq = ((results.tracking?.client_company as { handles?: unknown } | null | undefined)?.handles ?? []) as Array<{ platform: string; handle: string; profile_url?: string | null }>;
  // The brand read's links (paid, read every 180 days) and the accounts step's (a free page fetch every run, so they hold a handle's own case).
  const listed = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const site = [...new Set([...listed(results.brand_read?.site_profiles), ...listed(results.accounts?.site_profiles)])];
  const search = (results.accounts?.profile_search as { handles?: unknown } | null | undefined)?.handles;
  const searched = Array.isArray(search) ? (search as SearchedProfile[]).filter((h) => h && typeof h.platform === "string" && typeof h.handle === "string") : [];
  return { rows: (data ?? []) as ProfileRow[], rivaliq: Array.isArray(rivaliq) ? rivaliq : [], site, brand: client.name, searched, missing: await missingOwnHandles(db, client.id) };
}

/** The client's own handles the competitor reads found do not exist, as "platform:handle" (lowercased). */
export async function missingOwnHandles(db: Db, clientId: string): Promise<string[]> {
  const { data, error } = await db.from("social_profiles").select("platform, handle").eq("client_id", clientId).is("competitor_id", null).eq("confirmed_reason", "profile_not_found");
  if (error) throw new Error(`Could not read the client's missing profiles: ${error.message}`);
  return ((data ?? []) as Array<{ platform: string; handle: string }>).map((r) => `${r.platform}:${clean(r.handle).toLowerCase()}`);
}

/** The handles of the client's own profiles the reads confirmed: a search keeps a profile under one of them (detectHandles.ts siteProfileResults). */
export async function confirmedOwnHandles(db: Db, clientId: string): Promise<string[]> {
  const { data, error } = await db.from("social_profiles").select("handle").eq("client_id", clientId).is("competitor_id", null).eq("confirmed", true);
  if (error) throw new Error(`Could not read the client's confirmed profiles: ${error.message}`);
  return [...new Set(((data ?? []) as Array<{ handle: string | null }>).map((r) => clean(r.handle)).filter(Boolean))];
}

/** The sources the app writes; a person's entry and a profile a person removed are theirs. */
const APP_SOURCES = new Set(["rivaliq", "website", "search"]);

/** Write what changed: only rows the lifecycle made, never a person's. A row the app wrote for a handle known to be missing goes when nothing replaces it. */
export async function syncProfiles(db: Db, clientId: string, current: ProfileRow[], desired: ProfileRow[], now: Date, missing: string[] = []): Promise<number> {
  let written = 0;
  const gone = new Set(missing.map((k) => k.toLowerCase()));
  for (const r of current) {
    if (!APP_SOURCES.has(r.source) || desired.some((d) => d.platform === r.platform)) continue;
    if (!gone.has(`${r.platform}:${clean(r.handle).toLowerCase()}`)) continue;
    const { error } = await db.from("client_public_profiles").delete().eq("client_id", clientId).eq("platform", r.platform).eq("handle", r.handle).eq("source", r.source);
    if (error) throw new Error(`Could not take a missing profile off the client's list: ${error.message}`);
    written++;
  }
  for (const d of desired) {
    if (d.source === "person" || d.source === "removed") continue;
    const had = current.find((r) => r.platform === d.platform);
    if (had && (had.source === "person" || had.source === "removed")) continue;
    if (had && had.handle === d.handle && had.url === d.url && had.source === d.source) continue;
    const { error } = await db.from("client_public_profiles").upsert({ client_id: clientId, ...d, updated_by: null, updated_at: now.toISOString() }, { onConflict: "client_id,platform" });
    if (error) throw new Error(`Could not keep the client's public profiles: ${error.message}`);
    written++;
  }
  return written;
}
