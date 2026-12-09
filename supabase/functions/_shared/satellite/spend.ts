// supabase/functions/_shared/satellite/spend.ts
//
// Read by the satellite function, the public API's Satellite routes, the week planner and the calendar's copy save.
//
// The switch that keeps every paid Satellite call off until a person turns it on (app_settings
// satellite_spend_approved, 'false' at first), and the caps on what a Satellite site may ask for (app_settings
// satellite_caps). Both rows come from 20261210090000_satellite_sites.sql; a missing row reads as its default.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface SatelliteCaps { sites: number; posts_per_week: number; platforms: number }

export const SPEND_OFF = "Satellite publishing is off in Socialytics.";
export const DEFAULT_CAPS: SatelliteCaps = { sites: 10, posts_per_week: 5, platforms: 4 };

const SPEND_KEY = "satellite_spend_approved";
const CAPS_KEY = "satellite_caps";

/** The range each cap may be set to, and its name in a refusal. */
const CAP_RANGES: Record<keyof SatelliteCaps, { min: number; max: number; name: string }> = {
  sites: { min: 1, max: 500, name: "Sites" },
  posts_per_week: { min: 1, max: 14, name: "Posts per week" },
  platforms: { min: 1, max: 6, name: "Platforms" },
};
const CAP_KEYS = Object.keys(CAP_RANGES) as Array<keyof SatelliteCaps>;

const inRange = (k: keyof SatelliteCaps, v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= CAP_RANGES[k].min && v <= CAP_RANGES[k].max;

async function setting(db: Db, key: string): Promise<string | null> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`Could not read ${key}: ${error.message}`);
  const value = (data as { value?: unknown } | null)?.value;
  return typeof value === "string" ? value : null;
}

/** True only when a person turned Satellite spending on. */
export async function spendOn(db: Db): Promise<boolean> {
  return (await setting(db, SPEND_KEY))?.trim().toLowerCase() === "true";
}

/**
 * True when the client is a Satellite site and Satellite spending is off, so its paid work waits (a copy save's
 * learning, calendar/saveCopy.ts). A switch that cannot be read counts as off. False for every other client, and
 * when the client cannot be read: that work goes on as it did before Satellite sites.
 */
export async function satelliteSpendOff(db: Db, clientId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from("clients").select("satellite_site_id").eq("id", clientId).maybeSingle();
    if (error || (data as { satellite_site_id?: number | null } | null)?.satellite_site_id == null) return false;
  } catch {
    return false;
  }
  try {
    return !(await spendOn(db));
  } catch {
    return true;
  }
}

/** The caps, each one that is missing or out of its range read as its default. */
export async function capsOf(db: Db): Promise<SatelliteCaps> {
  let stored: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse((await setting(db, CAPS_KEY)) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed;
  } catch {
    // A value that is not JSON reads as the defaults.
  }
  return Object.fromEntries(CAP_KEYS.map((k) => [k, inRange(k, stored[k]) ? stored[k] : DEFAULT_CAPS[k]])) as unknown as SatelliteCaps;
}

/** The caps a request sends, checked: each a whole number in its range. Throws a plain refusal otherwise. */
export function capsInput(raw: unknown): Partial<SatelliteCaps> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some((k) => !(CAP_KEYS as string[]).includes(k))) {
    throw new Error("Caps are sites, posts_per_week and platforms.");
  }
  const out: Partial<SatelliteCaps> = {};
  for (const k of CAP_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (v === undefined) continue;
    const r = CAP_RANGES[k];
    if (!inRange(k, v)) throw new Error(`${r.name} must be a whole number from ${r.min} to ${r.max}.`);
    out[k] = v;
  }
  return out;
}

export interface SpendState { on: boolean; caps: SatelliteCaps; linked_sites: number }

/** The switch, the caps and how many sites are linked to clients that are not archived. */
export async function spendState(db: Db): Promise<SpendState> {
  const { count, error } = await db.from("satellite_sites").select("client_id, clients!inner(archived_at)", { count: "exact", head: true }).is("clients.archived_at", null);
  if (error) throw new Error(`Could not count the linked sites: ${error.message}`);
  return { on: await spendOn(db), caps: await capsOf(db), linked_sites: count ?? 0 };
}

/** Turns spending on or off and changes caps (merged with the stored ones). Writes only what it was given. */
export async function setSpend(db: Db, change: { on?: boolean; caps?: Partial<SatelliteCaps> }, now: Date): Promise<void> {
  const write = async (key: string, value: string) => {
    const { error } = await db.from("app_settings").upsert({ key, value, updated_at: now.toISOString() }, { onConflict: "key" });
    if (error) throw new Error(`Could not save ${key}: ${error.message}`);
  };
  if (typeof change.on === "boolean") await write(SPEND_KEY, String(change.on));
  if (change.caps && Object.keys(change.caps).length) await write(CAPS_KEY, JSON.stringify({ ...(await capsOf(db)), ...change.caps }));
}
