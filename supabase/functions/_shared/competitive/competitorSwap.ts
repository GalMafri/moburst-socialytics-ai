// supabase/functions/_shared/competitive/competitorSwap.ts
//
// Every client's monthly competitor analysis compares three competitors that
// can actually be read (1 Dec 2026: JustAnswer, Bigo Live and HearMe were
// blank in their clients' reports). A competitor whose profiles a read found
// missing or not the brand's first has its real profiles searched for
// (social-read/competitorSearch.ts). One that still has no readable profile
// after that search gives its place to the next company the identification
// proposed in the same set. The lifecycle step competitor_swap runs this
// daily for each client (lifecycle/steps.ts).
//
//   * Only a set chosen automatically is touched (competitor_sets.confirmed_by
//     null). Any edit a person makes to a set from the app sets confirmed_by
//     to that person, and such a set is never swapped.
//   * A competitor is swapped only once its standing is settled: every
//     readable handle it has was checked by a read and not confirmed, and
//     every one not confirmed for a reason the search can fix was searched
//     for (or, with no handle at all, the search for it ran and found none).
//     Until then it waits.
//   * A competitor with a handle a person entered or RivalIQ tracks is never
//     swapped: a person stands behind it.
//   * The replacement is the proposed company with the highest similarity
//     that has a website and was never swapped out; it takes the same rank,
//     and its profiles are looked up at once (detectCompetitorHandles).
//   * A place is swapped again when the company swapped in is no more
//     readable after its own read and search, down the proposed companies
//     until one can be read or none is left (the last one then stays). A
//     competitor swapped out of a set is never chosen for it again
//     (swapped_out_at), so a set never flips back.
//   * When no proposed company is left for an unreadable place, more are
//     proposed for the client (identify.ts proposeMoreCompetitors: the same
//     identification, leaving out every company the set holds, swapped out
//     ones included), added to the same set unselected, and the swap goes on
//     with them. At most once in MORE_CANDIDATES_DAYS per set, whatever the
//     answer, so a client with few real competitors is not paid for daily
//     (2 Dec 2026: such a place used to stay blank for good).
//
// A swap changes which companies the next monthly report compares, and
// nothing else. The paid calls are the swapped-in competitor's profile
// lookup (Firecrawl, through the paying desk in detectCompetitorHandles) and,
// when the proposals are used up, the identification (Anthropic, through the
// paying desk).

import { readerHandle } from "./profileAddress.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** Why a read did not confirm a profile, where a web search can find the real one (social-read/confirm.ts). */
export const SEARCHED_REASONS = new Set(["profile_not_found", "no_link_to_brand", "name_differs"]);

/** The platforms the public reads cover (social-read/readers). */
export const READ_PLATFORMS = ["instagram", "facebook", "tiktok", "linkedin"] as const;

/** Handle sources that mean a person (or RivalIQ, which a person set up) stands behind the handle. */
const BY_PERSON = new Set(["manual", "rivaliq"]);

const clean = (h: unknown) => String(h ?? "").trim().replace(/^@/, "").toLowerCase();

export interface SwapCompetitor {
  id: string;
  client_id: string;
  name: string;
  website_url: string | null;
  similarity_score: number | string | null;
  is_selected: boolean;
  selected_rank: number | null;
  profile_searched_at: string | null;
  swapped_out_at: string | null;
  replaces: string | null;
}

export interface SwapHandle {
  competitor_id: string;
  platform: string;
  handle: string | null;
  /** The stored address, which the reads prefer to the handle (profileAddress.ts). */
  profile_url?: string | null;
  is_active: boolean | null;
  source: string | null;
}

export interface SwapProfile {
  competitor_id: string | null;
  platform: string;
  handle: string;
  active: boolean;
  confirmed: boolean | null;
  confirmed_reason: string | null;
  searched_at: string | null;
}

/**
 * The handles the reads would use: on a read platform, switched on, not
 * removed by a person, and one its reader can address (the same test the
 * reads apply, profileAddress.ts). A handle the readers reject never gets a
 * profile, so it counts as no handle: its competitor is searched for and,
 * when nothing readable is found, swapped like one with no handle at all.
 */
export function readableHandles<T extends SwapHandle>(handles: T[], competitorId: string): T[] {
  return handles.filter((h) => h.competitor_id === competitorId && (READ_PLATFORMS as readonly string[]).includes(String(h.platform).toLowerCase())
    && h.is_active !== false && h.source !== "rejected" && !!clean(h.handle) && !!readerHandle(h.platform, h.handle, h.profile_url));
}

export type Standing =
  | { state: "readable" }
  | { state: "unreadable" }
  | { state: "waiting"; why: "not_checked" | "search_pending" }
  | { state: "kept"; why: "chosen_by_person" };

/** Where a selected competitor stands: readable, settled as unreadable, waiting for a read or a search, or never swapped. */
export function competitorStanding(c: SwapCompetitor, handles: SwapHandle[], profiles: SwapProfile[]): Standing {
  const mine = readableHandles(handles, c.id);
  if (mine.some((h) => BY_PERSON.has(String(h.source)))) return { state: "kept", why: "chosen_by_person" };
  if (!mine.length) return c.profile_searched_at ? { state: "unreadable" } : { state: "waiting", why: "search_pending" };
  let waiting: "not_checked" | "search_pending" | null = null;
  for (const h of mine) {
    const keyed = readerHandle(h.platform, h.handle, h.profile_url);
    const p = profiles.find((x) => x.competitor_id === c.id && x.platform === String(h.platform).toLowerCase() && (clean(x.handle) === keyed || clean(x.handle) === clean(h.handle)));
    if (p?.active && p.confirmed === true) return { state: "readable" };
    if (!p || !p.active || p.confirmed !== false) waiting = "not_checked";
    else if (SEARCHED_REASONS.has(String(p.confirmed_reason)) && !p.searched_at) waiting ??= "search_pending";
  }
  if (waiting) return { state: "waiting", why: waiting };
  return { state: "unreadable" };
}

export interface PlannedSwap {
  out: SwapCompetitor;
  in: SwapCompetitor;
  rank: number;
}

export interface SwapPlan {
  swaps: PlannedSwap[];
  /** Competitors left as they are, and why: waiting for a read or a search, kept, or no proposed company left to take the place. */
  left: Array<{ competitor: SwapCompetitor; why: string }>;
}

const hasWebsite = (c: SwapCompetitor) => !!String(c.website_url ?? "").trim();

/** Which selected competitors give their place, and to whom. */
export function planSwaps(competitors: SwapCompetitor[], handles: SwapHandle[], profiles: SwapProfile[]): SwapPlan {
  const selected = competitors.filter((c) => c.is_selected).sort((a, b) => (a.selected_rank ?? 9) - (b.selected_rank ?? 9));
  const candidates = competitors.filter((c) => !c.is_selected && !c.swapped_out_at && hasWebsite(c))
    .sort((a, b) => (Number(b.similarity_score) || 0) - (Number(a.similarity_score) || 0));
  const plan: SwapPlan = { swaps: [], left: [] };
  for (const c of selected) {
    const s = competitorStanding(c, handles, profiles);
    if (s.state === "readable") continue;
    if (s.state !== "unreadable") { plan.left.push({ competitor: c, why: s.why }); continue; }
    const next = candidates.shift();
    if (!next || c.selected_rank == null) { plan.left.push({ competitor: c, why: "no_candidate" }); continue; }
    plan.swaps.push({ out: c, in: next, rank: c.selected_rank });
  }
  return plan;
}

/** How often a set has more companies proposed when its proposals are used up. */
export const MORE_CANDIDATES_DAYS = 30;

/** When more companies were last proposed for a set, and how many were added (an identification that failed says why). */
export interface MoreRecord { set_id: string; at: string; added: number; error?: string }

export interface MoreCandidates {
  /** The last time more were proposed for the client's set, if any. */
  last: MoreRecord | null;
  /** Propose more companies for the set, leaving out these, add them to it unselected, and answer how many were added. */
  ask(setId: string, exclude: Array<{ name: string; website_url: string | null }>): Promise<number>;
}

export interface SwapResult {
  set_id: string | null;
  /** person: the set is a person's, and nothing was looked at. */
  owner: "system" | "person" | "none";
  swapped: Array<{ out: string; in: string; rank: number }>;
  left: Array<{ name: string; why: string }>;
  /** More companies proposed in this run, when the proposals were used up. */
  more?: MoreRecord;
}

const COMPETITOR_COLUMNS = "id, client_id, name, website_url, similarity_score, is_selected, selected_rank, profile_searched_at, swapped_out_at, replaces";

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
};

/** The client's current set (the newest readable one), with who confirmed it. */
async function currentSet(db: Db, clientId: string): Promise<{ id: string; confirmed_by: string | null } | null> {
  return must(await db.from("competitor_sets").select("id, confirmed_by").eq("client_id", clientId).in("status", ["confirmed", "analyzing", "complete", "failed"])
    .order("confirmed_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).limit(1).maybeSingle(), "read the competitor set");
}

export type DetectFor = (c: { id: string; client_id: string; name: string; website_url: string | null }) => Promise<unknown>;

/** The set's competitors, and the handles and read profiles of the selected ones. */
async function readSet(db: Db, clientId: string, setId: string) {
  const competitors = (must(await db.from("competitors").select(COMPETITOR_COLUMNS).eq("set_id", setId), "read the set's competitors") ?? []) as SwapCompetitor[];
  const ids = competitors.filter((c) => c.is_selected).map((c) => c.id);
  let handles: SwapHandle[] = [];
  let profiles: SwapProfile[] = [];
  if (ids.length) {
    const [h, p] = await Promise.all([
      db.from("competitor_handles").select("competitor_id, platform, handle, profile_url, is_active, source").in("competitor_id", ids),
      db.from("social_profiles").select("competitor_id, platform, handle, active, confirmed, confirmed_reason, searched_at").eq("client_id", clientId).in("competitor_id", ids),
    ]);
    handles = must(h, "read the competitors' handles") ?? [];
    profiles = must(p, "read the competitors' read profiles") ?? [];
  }
  return { competitors, handles, profiles };
}

/** Whether more may be proposed for the set now: never before, for another set, or MORE_CANDIDATES_DAYS ago. */
export function moreDue(last: MoreRecord | null, setId: string, now: Date): boolean {
  if (!last || last.set_id !== setId) return true;
  const at = Date.parse(last.at);
  return !Number.isFinite(at) || now.getTime() - at >= MORE_CANDIDATES_DAYS * 86_400_000;
}

/**
 * Swap each selected competitor of the client's automatically chosen set that
 * has no readable profile after its search for the next proposed company.
 * `detect` looks up the profiles of a competitor swapped in. With `more`, a
 * place no proposed company is left for has more proposed (see the header).
 */
export async function swapUnreadableCompetitors(db: Db, clientId: string, now: Date, detect: DetectFor, more?: MoreCandidates): Promise<SwapResult> {
  const set = await currentSet(db, clientId);
  if (!set) return { set_id: null, owner: "none", swapped: [], left: [] };
  if (set.confirmed_by) return { set_id: set.id, owner: "person", swapped: [], left: [] };
  const result: SwapResult = { set_id: set.id, owner: "system", swapped: [], left: [] };
  let read = await readSet(db, clientId, set.id);
  let plan = planSwaps(read.competitors, read.handles, read.profiles);
  if (!(await applySwaps(db, clientId, set.id, plan, now, detect, result))) return result;
  if (more && plan.left.some((l) => l.why === "no_candidate") && moreDue(more.last, set.id, now)) {
    // A person may have taken the set over meanwhile: theirs from then on, and nothing more is proposed for it.
    const again = await currentSet(db, clientId);
    if (!again || again.id !== set.id || again.confirmed_by) {
      result.owner = again?.confirmed_by ? "person" : result.owner;
      result.left = plan.left.map((l) => ({ name: l.competitor.name, why: l.why }));
      return result;
    }
    const exclude = read.competitors.map((c) => ({ name: c.name, website_url: c.website_url }));
    result.more = { set_id: set.id, at: now.toISOString(), added: 0 };
    try {
      result.more.added = await more.ask(set.id, exclude);
      console.log(`[competitors] set ${set.id} had no proposed company left; ${result.more.added} more proposed`);
    } catch (e) {
      result.more.error = e instanceof Error ? e.message : String(e);
      console.warn(`[competitors] more companies could not be proposed for set ${set.id}; asked again in ${MORE_CANDIDATES_DAYS} days:`, result.more.error);
    }
    if (result.more.added > 0) {
      read = await readSet(db, clientId, set.id);
      plan = planSwaps(read.competitors, read.handles, read.profiles);
      if (!(await applySwaps(db, clientId, set.id, plan, now, detect, result))) return result;
    }
  }
  result.left = plan.left.map((l) => ({ name: l.competitor.name, why: l.why }));
  return result;
}

/** Makes the plan's swaps; false when a person took the set over before one of them (result.owner then says so). */
async function applySwaps(db: Db, clientId: string, setId: string, plan: SwapPlan, now: Date, detect: DetectFor, result: SwapResult): Promise<boolean> {
  result.left = plan.left.map((l) => ({ name: l.competitor.name, why: l.why }));
  for (const s of plan.swaps) {
    // A person may have taken the set over since it was read: theirs from then on.
    const again = await currentSet(db, clientId);
    if (!again || again.id !== setId || again.confirmed_by) {
      result.owner = again?.confirmed_by ? "person" : result.owner;
      return false;
    }
    await swapOne(db, s, now);
    result.swapped.push({ out: s.out.name, in: s.in.name, rank: s.rank });
    console.log(`[competitors] ${s.out.name} has no readable profile; ${s.in.name} takes rank ${s.rank} in set ${setId}`);
    // Its profiles for the next round of reads; a lookup that fails is tried again by the read round's search.
    try {
      await detect({ id: s.in.id, client_id: s.in.client_id, name: s.in.name, website_url: s.in.website_url });
    } catch (e) {
      console.warn("[competitors] profile lookup of a swapped-in competitor failed", s.in.name, e instanceof Error ? e.message : e);
    }
  }
  return true;
}

/** The place changes hands: the rank is freed first (one competitor per rank in a set), then taken. */
async function swapOne(db: Db, s: PlannedSwap, now: Date) {
  const at = now.toISOString();
  const out = must(await db.from("competitors").update({ is_selected: false, selected_rank: null, swapped_out_at: at, replaced_by: s.in.id })
    .eq("id", s.out.id).eq("is_selected", true).is("swapped_out_at", null).select("id"), "take the unreadable competitor out") as unknown[] | null;
  if (!out?.length) throw new Error(`${s.out.name} was changed meanwhile; it is looked at again tomorrow.`);
  const { error } = await db.from("competitors").update({ is_selected: true, selected_rank: s.rank, replaces: s.out.id }).eq("id", s.in.id).eq("is_selected", false);
  if (error) {
    // Put the first back, so the set never loses a place.
    await db.from("competitors").update({ is_selected: true, selected_rank: s.rank, swapped_out_at: null, replaced_by: null }).eq("id", s.out.id);
    throw new Error(`Could not put ${s.in.name} in ${s.out.name}'s place: ${error.message}`);
  }
}
