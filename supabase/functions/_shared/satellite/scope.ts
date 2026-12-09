// supabase/functions/_shared/satellite/scope.ts
//
// How a Satellite client counts for an API key's reach: as a client of the company "satellites"
// (SATELLITE_SCOPE_SLUG), whatever company_slug it carries. A key whose company list holds `satellites` reaches
// every Satellite client from the moment it is linked, and no key for another company reaches one.

import type { AuthContext } from "../api/router.ts";
import { SATELLITE_SCOPE_SLUG } from "./constants.ts";

export interface ScopeClient { id: string; company_slug: string | null }

/** The clients the API resolves a key's reach over, with each Satellite client under the Satellite company. */
export const withSatelliteCompany = (rows: Array<ScopeClient & { satellite_site_id?: number | null }>): ScopeClient[] =>
  rows.map((r) => ({ id: r.id, company_slug: r.satellite_site_id != null ? SATELLITE_SCOPE_SLUG : r.company_slug }));

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** The active clients a key's company list or client list is resolved over (the api and mcp functions' clientsForScope). */
export async function clientsForScope(db: Db): Promise<ScopeClient[]> {
  const { data } = await db.from("clients").select("id, company_slug, satellite_site_id").is("archived_at", null);
  return withSatelliteCompany((data ?? []) as Array<ScopeClient & { satellite_site_id?: number | null }>);
}

/**
 * True when the key's reach is the Satellite clients: a tool key whose company list holds `satellites` and that is
 * not for every company. A personal key (it has an owner) is a person's own reach, never the Satellites key, and the
 * admin session is not one either.
 */
export const keyReachesSatellites = (auth: Pick<AuthContext, "kind" | "clients">, key: { company_slugs?: string[] | null; owner_user_id?: string | null } | null): boolean =>
  auth.kind === "key" && !auth.clients.all && !!key && !key.owner_user_id && (key.company_slugs ?? []).includes(SATELLITE_SCOPE_SLUG);

/** keyReachesSatellites for an authenticated request, reading the key's row (api_keys). */
export const satelliteReachOver = (db: Db) => async (auth: Pick<AuthContext, "kind" | "clients" | "keyId">): Promise<boolean> => {
  if (auth.kind !== "key" || auth.clients.all || !auth.keyId) return false;
  const { data, error } = await db.from("api_keys").select("company_slugs, owner_user_id").eq("id", auth.keyId).maybeSingle();
  if (error) throw new Error(`Could not read the key's reach: ${error.message}`);
  return keyReachesSatellites(auth, data as { company_slugs?: string[] | null; owner_user_id?: string | null } | null);
};
