// supabase/functions/_shared/satellite/constants.ts
//
// The fixed values of the Satellite publisher (docs/superpowers/specs/2026-12-09-satellite-publisher-design.md).
// A Satellite site is a client with clients.satellite_site_id set.

/** The company a Satellite client counts as for an API key: a key whose company list holds this reaches every Satellite client. */
export const SATELLITE_SCOPE_SLUG = "satellites";

/** The platforms a Satellite site can post to. */
export const SATELLITE_PLATFORMS = ["Facebook", "Instagram", "X", "LinkedIn", "Threads", "Pinterest"] as const;
export type SatellitePlatform = (typeof SATELLITE_PLATFORMS)[number];

/** The timezone of a Satellite client made without one. */
export const DEFAULT_TIMEZONE = "America/New_York";
