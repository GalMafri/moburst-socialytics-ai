// Which client holds each Sprout account (QA 2 Dec 2026, F1-10).
//
// One Sprout account belongs to one client (owner, 2 Dec 2026; the database
// rule is 20261206090000_sprout_profile_one_client.sql). Client setup offered
// every account on the agency's Sprout account with no word of who had it, so
// staff could give a client an account another client used. sprout-profiles
// now says, per account, which client holds it, and the page shows "Used by"
// that client instead of offering it.
//
// The same reading as the database rule: an account is held while its row is
// in use (is_active not false) or parked by the one-account-per-network rule
// (parked_at set), by a client that is neither archived nor a demo copy. Read
// from clients, so it holds before the migration's client_live column exists.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface HeldBy {
  client_id: string;
  client_name: string;
}

const CHUNK = 200;

/** Profile id to the live client that holds it; a read that does not answer holds nothing (the database still refuses). */
export async function readHolders(db: Db, profileIds: Array<string | number>): Promise<Map<string, HeldBy>> {
  const out = new Map<string, HeldBy>();
  const ids = [...new Set(profileIds.map(Number).filter(Number.isFinite))];
  try {
    const rows: Array<{ client_id: string; sprout_profile_id: number | string; is_active: boolean | null; parked_at: string | null }> = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await db.from("sprout_profiles").select("client_id, sprout_profile_id, is_active, parked_at").in("sprout_profile_id", ids.slice(i, i + CHUNK));
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
    }
    const held = rows.filter((r) => r.is_active !== false || !!r.parked_at);
    const clientIds = [...new Set(held.map((r) => String(r.client_id)))];
    const live = new Map<string, string>();
    for (let i = 0; i < clientIds.length; i += CHUNK) {
      const { data, error } = await db.from("clients").select("id, name, archived_at, demo_job_id").in("id", clientIds.slice(i, i + CHUNK));
      if (error) throw new Error(error.message);
      for (const c of data ?? []) if (!c.archived_at && !c.demo_job_id) live.set(String(c.id), String(c.name ?? ""));
    }
    for (const r of held) {
      const name = live.get(String(r.client_id));
      if (name !== undefined && !out.has(String(r.sprout_profile_id))) out.set(String(r.sprout_profile_id), { client_id: String(r.client_id), client_name: name });
    }
  } catch (e) {
    console.warn("[sprout-profiles] who holds each account not read:", e instanceof Error ? e.message : String(e));
    return new Map();
  }
  return out;
}
