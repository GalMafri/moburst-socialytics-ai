// A page Sprout no longer lists is not a Sprout page (Lital, 9 Dec 2026: Wendover's LinkedIn page left Moburst's Sprout
// account, and a client that is not on Sprout gets the path every such client gets). The weekly Sprout run lists every
// page on the account in one answer; a client's active page missing from it is switched off and marked with when it left
// (sprout_profiles.left_sprout_at), so client_in_sprout no longer counts it and the client is strategy-only when it was its
// last Sprout page. A page marked so that Sprout lists again is switched back on. A page a person switched off, one the
// one-account-per-network rule parked (accounts.ts) and a prospect's demo copy are never touched. An empty list is never
// read as every page leaving.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface LeftSproutPage { client_id: string; sprout_profile_id: string }
export interface LeftSprout { left: LeftSproutPage[]; back: LeftSproutPage[] }

interface Row { id: string; client_id: string; sprout_profile_id: number | string; is_active: boolean; left_sprout_at: string | null }

const page = (r: Row): LeftSproutPage => ({ client_id: r.client_id, sprout_profile_id: String(r.sprout_profile_id) });

/** Which pages left Sprout and which came back, from Sprout's whole list; written unless `dryRun`. */
export async function markLeftSprout(db: Db, listedIds: string[], now: Date, dryRun: boolean): Promise<LeftSprout> {
  const none: LeftSprout = { left: [], back: [] };
  if (!listedIds.length) return none;
  const listed = new Set(listedIds.map(String));

  const { data: demos, error: demoError } = await db.from("clients").select("id").not("demo_job_id", "is", null);
  if (demoError) throw new Error(`Could not read the demo clients: ${demoError.message}`);
  const demo = new Set(((demos ?? []) as Array<{ id: string }>).map((c) => String(c.id)));

  const { data: active, error: activeError } = await db.from("sprout_profiles").select("id, client_id, sprout_profile_id, is_active, left_sprout_at").eq("is_active", true);
  if (activeError) throw new Error(`Could not read the Sprout pages in use: ${activeError.message}`);
  const { data: gone, error: goneError } = await db.from("sprout_profiles").select("id, client_id, sprout_profile_id, is_active, left_sprout_at").not("left_sprout_at", "is", null);
  if (goneError) throw new Error(`Could not read the pages that left Sprout: ${goneError.message}`);

  const leaving = ((active ?? []) as Row[]).filter((r) => !demo.has(String(r.client_id)) && !listed.has(String(r.sprout_profile_id)));
  const coming = ((gone ?? []) as Row[]).filter((r) => !r.is_active && listed.has(String(r.sprout_profile_id)));
  const out: LeftSprout = { left: leaving.map(page), back: coming.map(page) };
  if (dryRun) return out;

  for (const r of leaving) {
    const { error } = await db.from("sprout_profiles").update({ is_active: false, left_sprout_at: now.toISOString() }).eq("id", r.id).eq("is_active", true);
    if (error) throw new Error(`Could not mark a page that left Sprout: ${error.message}`);
  }
  for (const r of coming) {
    const { error } = await db.from("sprout_profiles").update({ is_active: true, left_sprout_at: null }).eq("id", r.id).eq("is_active", false);
    if (error) throw new Error(`Could not switch on a page that is back in Sprout: ${error.message}`);
  }
  return out;
}
