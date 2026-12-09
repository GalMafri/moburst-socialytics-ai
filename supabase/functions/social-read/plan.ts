// supabase/functions/social-read/plan.ts
//
// Which profiles a round of reads covers, what it would cost, and (only
// when asked, never in a dry run) the social_read jobs that do it. Nothing
// calls this on a schedule in step 1 of the plan of 25 Nov 2026: the first
// 90-day read (step 2) is started by hand once Lital approves its spend, and
// the weekly cron comes with it. run-scheduled-jobs exposes it as
// POST {"mode":"social_reads"}, a dry run unless "dry_run": false is sent.
//
// A round covers every active client with a confirmed competitor set, and
// every one with its own public profiles and no set yet (its own posts are
// what its competitors are first chosen from), demo and test clients left
// out. Each client's profiles are first kept in
// line with its handles (profiles.ts); then every active profile that is not
// known to be unconfirmed gets one job. An unconfirmed profile is checked
// again only when its handle or its source changes (a new row, or
// profiles.ts clearing its confirmation).
//
// Once every client's reads are queued, the round catches up on the
// competitor searches a read would have run (competitorSearch.ts): a selected
// competitor's profile found missing or not the brand's that was never
// searched for, and a selected competitor with no handle at all that was
// never searched for. At most CATCH_UP_SEARCHES a round, only when the round
// is not a dry run, and no new search starts once CATCH_UP_BUDGET_MS have
// passed (the rest wait, unsearched, for the next round). What a search finds
// is synced and read in the same round. Paid (Firecrawl), charged to the
// client through the paying desk.
//
// The searches for competitors that have no readable profile at all go
// first, across every client: they are the ones that leave a place blank in a
// report and hold its automatic swap (2 Dec 2026: the first round spent its
// budget on competitors that already had other readable profiles, and
// JustAnswer, Bigo Live and HearMe waited another day).
//
// QA 1 Dec 2026: the searches used to run before any read was queued, one
// after another (each up to about 50 s), so a slow round could reach the
// function's time limit with nothing queued and every client missed that
// day's reads. The reads are queued first, so a search can never cost them.

import { READ_PLATFORMS, readableHandles, SEARCHED_REASONS } from "../_shared/competitive/competitorSwap.ts";
import { READABLE_SET_STATUSES } from "../_shared/strategy/competitorSet.ts";
import { type BareCompetitor, type FindCompetitorProfiles, searchCompetitorProfile, searchCompetitorWithoutHandles } from "./competitorSearch.ts";
import { sharesOwnHandle } from "./confirm.ts";
import { readProfileSources, type StoredProfile, storedProfiles, syncSocialProfiles } from "./profiles.ts";
import type { SocialPlatform } from "./readers/index.ts";
import { FIRST_READ_DAYS, FIRST_READ_MAX_POSTS, fullReadDone, WEEKLY_READ_DAYS, WEEKLY_READ_MAX_POSTS } from "./readJob.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** The planning pace of the plan (section 3): 30 posts a month per profile. */
export const PLANNING_POSTS_PER_MONTH = 30;

/**
 * Apify's published prices at Moburst's tier (Silver), read 25 Nov 2026
 * (plan, section 3), for the estimate only: the real cost of every run is
 * recorded through the paying desk. check: one profile record, where a price
 * was measured (Instagram's profile run, USD 0.002 in the strategy reads;
 * TikTok's one-post run); null where none was, counted apart.
 */
export const UNIT_PRICES: Record<SocialPlatform, { post: number; run: number; check: number | null }> = {
  // The posts run, plus the reels run (USD 0.0014 a reel and 0.001 a run, read 1 Dec 2026), taken as reading every post a second time: an upper bound.
  instagram: { post: 0.0013 + 0.0014, run: 0.001, check: 0.002 },
  facebook: { post: 0.0025 + 0.0008, run: 0.001, check: null },
  tiktok: { post: 0.0023, run: 0, check: 0.0023 },
  linkedin: { post: 0.00175, run: 0, check: null },
};

export interface PlannedRead {
  client_id: string;
  profile_id: string;
  platform: SocialPlatform;
  handle: string;
  first: boolean;
  usd: number;
  /** A profile read before, but never in full: its full read has its own key, so this week's weekly read does not hold it back. */
  refill?: boolean;
  /** A refused own profile checked once more (toRead): its own key, so the read that refused it this week does not hold it back. */
  recheck?: boolean;
}

export interface ReadRound {
  dry_run: boolean;
  at: string;
  clients: number;
  reads: PlannedRead[];
  /** Profiles not read: known unconfirmed, with their reasons. */
  unconfirmed: number;
  estimate: { usd: number; first_reads: number; weekly_reads: number; unpriced_checks: number; basis: string };
  queued: number;
  /** Competitor searches the round caught up on: due (never run), run this round, and how many found a handle. */
  searches: { due: number; run: number; found: number };
}

/** The most competitor searches one round catches up on (each is a homepage read and a web search, a few cents). */
export const CATCH_UP_SEARCHES = 10;

/** How long a round spends on catch-up searches: none starts after this, and one still running is no longer waited for. */
export const CATCH_UP_BUDGET_MS = 90_000;

export interface CatchUp {
  /** Selected competitors' profiles a read did not confirm for a reason the search can fix, never searched for. */
  profiles: StoredProfile[];
  /** Selected competitors with no readable handle, never searched for. */
  bare: BareCompetitor[];
  /** The client's read platforms: those its own profiles are read on, or every read platform when it has none. */
  platforms: string[];
  /** Selected competitors with no confirmed profile: a report leaves their place blank until one is found. */
  blocked: string[];
}

/** The competitor searches a client is owed. Reads only. */
export async function catchUpSearches(db: Db, clientId: string): Promise<CatchUp> {
  const sources = await readProfileSources(db, clientId);
  const ids = sources.competitors.map((c) => c.id);
  if (!ids.length) return { profiles: [], bare: [], platforms: [], blocked: [] };
  const stored = await storedProfiles(db, clientId);
  const profiles = stored.filter((p) => p.competitor_id && ids.includes(p.competitor_id) && p.active && p.confirmed === false
    && SEARCHED_REASONS.has(String(p.confirmed_reason)) && !p.searched_at);
  const { data, error } = await db.from("competitors").select("id, client_id, name, website_url, profile_searched_at").in("id", ids);
  if (error) throw new Error(`Could not read the competitors: ${error.message}`);
  const bare = ((data ?? []) as Array<BareCompetitor & { profile_searched_at: string | null }>)
    .filter((c) => !c.profile_searched_at && String(c.name ?? "").trim() && !readableHandles(sources.handles, c.id).length)
    .map(({ profile_searched_at: _s, ...c }) => c);
  const own = [...new Set(stored.filter((p) => !p.competitor_id && p.active).map((p) => p.platform as string))];
  const blocked = ids.filter((id) => !stored.some((p) => p.competitor_id === id && p.active && p.confirmed === true));
  return { profiles, bare, platforms: own.length ? own : [...READ_PLATFORMS], blocked };
}

/** The estimated cost of one read at the planning pace, the posts asked for capped as the read caps them. */
export function readEstimate(platform: SocialPlatform, first: boolean): { usd: number; unpricedCheck: boolean } {
  const p = UNIT_PRICES[platform];
  const days = first ? FIRST_READ_DAYS : WEEKLY_READ_DAYS;
  const posts = Math.min(first ? FIRST_READ_MAX_POSTS : WEEKLY_READ_MAX_POSTS, Math.ceil((PLANNING_POSTS_PER_MONTH * days) / 30));
  return { usd: posts * p.post + p.run + (p.check ?? 0), unpricedCheck: p.check === null };
}

/** The ISO week a read belongs to, for its job's dedupe key: one read per profile a week. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * The profiles a round reads: active, and not known to be unconfirmed; and, once, the client's own searched profile
 * refused for want of a link to the site before another own profile under the same handle was confirmed (EPIC Studios,
 * 2 Dec 2026: both new in one round, the Instagram was checked before the TikTok). Its check then sees the shared
 * handle (confirm.ts same_handle_as_own); a check after that confirmation is final.
 */
export const toRead = (profiles: StoredProfile[]) => profiles.filter((p) => p.active && (p.confirmed !== false || checkedAgain(p, profiles)));

function checkedAgain(p: StoredProfile, all: StoredProfile[]): boolean {
  if (p.competitor_id || p.handle_source !== "search" || p.confirmed_reason !== "no_link_to_brand") return false;
  const checked = Date.parse(p.checked_at ?? "") || 0;
  return all.some((o) => o.id !== p.id && !o.competitor_id && o.active && o.confirmed === true && sharesOwnHandle(p.handle, [o.handle])
    && (Date.parse(o.confirmed_at ?? "") || 0) > checked);
}

/**
 * The clients a round covers: active, not a demo or test client, not a
 * company that buys only thought leadership (clients.tl_only), with a
 * confirmed competitor set; then those with none yet that have their own
 * public profiles (not removed). The second are read for their own posts
 * alone: a client with no website and no Sprout account has no other posts,
 * and its brief, pillars and competitors come from them (lifecycle
 * social_read; Parure La Plee, 2 Dec 2026, waited with its Instagram found
 * and never read).
 */
export async function roundClients(db: Db, clientId?: string | null): Promise<string[]> {
  const active = (q: Db) => q.is("clients.archived_at", null).is("clients.demo_job_id", null).eq("clients.exclude_from_reporting", false).not("clients.tl_only", "is", true).is("clients.satellite_site_id", null);
  let sets = active(db.from("competitor_sets").select("client_id, clients!inner(id, archived_at, demo_job_id, exclude_from_reporting, tl_only, satellite_site_id)").in("status", [...READABLE_SET_STATUSES]));
  let own = active(db.from("client_public_profiles").select("client_id, clients!inner(id, archived_at, demo_job_id, exclude_from_reporting, tl_only, satellite_site_id)").not("source", "in", "(removed)"));
  if (clientId) {
    sets = sets.eq("client_id", clientId);
    own = own.eq("client_id", clientId);
  }
  const [withSet, withOwn] = await Promise.all([sets, own]);
  if (withSet.error) throw new Error(`Could not read the clients with a competitor set: ${withSet.error.message}`);
  if (withOwn.error) throw new Error(`Could not read the clients with their own public profiles: ${withOwn.error.message}`);
  return [...new Set([...(withSet.data ?? []), ...(withOwn.data ?? [])].map((r: { client_id: string }) => r.client_id))];
}

export interface RoundOptions {
  dryRun: boolean;
  clientId?: string | null;
  /** The competitor search, charged to the named client; without it the round only counts the searches due. */
  findCompetitorProfiles?(clientId: string): FindCompetitorProfiles;
  /** The catch-up searches' time budget (CATCH_UP_BUDGET_MS by default). */
  searchBudgetMs?: number;
  /** Milliseconds now, for the budget (Date.now by default). */
  clock?(): number;
}

interface ClientPlan { reads: PlannedRead[]; unconfirmed: number; unpriced: number }

export async function planReadRound(db: Db, now: Date, o: RoundOptions): Promise<ReadRound> {
  const clients = await roundClients(db, o.clientId);
  const reads: PlannedRead[] = [];
  const searches = { due: 0, run: 0, found: 0 };
  let unconfirmed = 0;
  let unpriced = 0;
  const add = (plan: ClientPlan) => {
    reads.push(...plan.reads);
    unconfirmed += plan.unconfirmed;
    unpriced += plan.unpriced;
  };
  for (const clientId of clients) add(await planClient(db, clientId, now, o));
  let queued = await queueReads(db, reads, now, o.dryRun, 0);

  // The catch-up searches, after the reads are queued. A client whose search found a handle is planned again,
  // so what was found is read in this round; a failure here never costs the reads already queued.
  const clock = o.clock ?? Date.now;
  const deadline = clock() + (o.searchBudgetMs ?? CATCH_UP_BUDGET_MS);
  const foundFor = await catchUp(db, clients, now, o, searches, { clock, deadline });
  for (const clientId of foundFor) {
    try {
      const again = await planClient(db, clientId, now, o);
      const known = new Set(reads.map((r) => `${r.profile_id}:${r.refill ? "full" : ""}`));
      const fresh = again.reads.filter((r) => !known.has(`${r.profile_id}:${r.refill ? "full" : ""}`));
      queued += await queueReads(db, fresh, now, o.dryRun, reads.length);
      reads.push(...fresh);
      unpriced += fresh.filter((r) => readEstimate(r.platform, r.first).unpricedCheck).length;
    } catch (e) {
      console.warn(`[social-read] could not queue the reads a search found for client ${clientId}; the next round reads them:`, e instanceof Error ? e.message : String(e));
    }
  }

  const usd = Math.round(reads.reduce((s, r) => s + r.usd, 0) * 100) / 100;
  return {
    dry_run: o.dryRun, at: now.toISOString(), clients: clients.length, reads, unconfirmed,
    estimate: {
      usd, first_reads: reads.filter((r) => r.first).length, weekly_reads: reads.filter((r) => !r.first).length, unpriced_checks: unpriced,
      basis: `${PLANNING_POSTS_PER_MONTH} posts a month per profile at Apify's published prices of 25 Nov 2026; Facebook and LinkedIn profile checks are not priced here`,
    },
    queued,
    searches,
  };
}

/** One client's profiles kept in line with its handles, and the reads they are owed. */
async function planClient(db: Db, clientId: string, now: Date, o: RoundOptions): Promise<ClientPlan> {
  const out: ClientPlan = { reads: [], unconfirmed: 0, unpriced: 0 };
  const { profiles, changes } = await syncSocialProfiles(db, clientId, now, { dryRun: o.dryRun });
  // A dry run counts the profiles syncing would add as profiles to read.
  const planned: StoredProfile[] = [
    ...profiles,
    ...(o.dryRun ? changes.insert.map((r, i) => ({ ...(r as unknown as StoredProfile), id: `new-${clientId}-${i}`, last_read_at: null, last_read_status: null, confirmed: (r.confirmed as boolean | undefined) ?? null })) : []),
  ];
  const deactivated = new Set(o.dryRun ? changes.update.filter((u) => u.patch.active === false).map((u) => u.id) : []);
  const ids = planned.map((p) => p.id).filter((id) => !id.startsWith("new-"));
  const doneReads = new Map<string, Array<{ runs?: unknown }>>();
  if (ids.length) {
    const { data, error } = await db.from("social_reads").select("profile_id, runs").in("profile_id", ids).eq("status", "done");
    if (error) throw new Error(`Could not read the earlier reads: ${error.message}`);
    for (const r of (data ?? []) as Array<{ profile_id: string; runs?: unknown }>) doneReads.set(r.profile_id, [...(doneReads.get(r.profile_id) ?? []), r]);
  }
  const readable = new Set(toRead(planned).map((p) => p.id));
  for (const p of planned) {
    if (deactivated.has(p.id)) continue;
    if (!readable.has(p.id)) {
      if (p.active && p.confirmed === false) out.unconfirmed++;
      continue;
    }
    const earlier = doneReads.get(p.id) ?? [];
    const first = !fullReadDone(p.platform, earlier);
    const e = readEstimate(p.platform, first);
    if (e.unpricedCheck) out.unpriced++;
    // A profile read before, but never in full (its reels run came later), gets its full read this week even after its weekly one.
    out.reads.push({ client_id: clientId, profile_id: p.id, platform: p.platform, handle: p.handle, first, usd: Math.round(e.usd * 10_000) / 10_000, ...(first && earlier.length ? { refill: true } : {}), ...(p.confirmed === false ? { recheck: true } : {}) });
  }
  return out;
}

/** The social_read jobs for these reads (never in a dry run); offset spreads them after reads already queued. */
async function queueReads(db: Db, reads: PlannedRead[], now: Date, dryRun: boolean, offset: number): Promise<number> {
  if (dryRun || !reads.length) return 0;
  const week = isoWeek(now);
  const rows = reads.map((r, i) => ({
    kind: "social_read", client_id: r.client_id, dedupe_key: `social_read:${r.profile_id}:${week}${r.refill ? ":full" : ""}${r.recheck ? ":recheck" : ""}`, priority: 60,
    // Spread over a few minutes so one tick does not start every run at once.
    available_at: new Date(now.getTime() + Math.floor((offset + i) / 4) * 60_000).toISOString(), payload: { profile_id: r.profile_id },
  }));
  const { data, error } = await db.from("scheduled_jobs").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(`Could not queue the reads: ${error.message}`);
  return (data ?? []).length;
}

/** Resolves with "timeout" once the deadline passes, so a search that hangs is no longer waited for. */
function beforeDeadline<T>(work: Promise<T>, clock: () => number, deadline: number): Promise<T | "timeout"> {
  const left = deadline - clock();
  if (left <= 0) return Promise.resolve("timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), left); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The round's catch-up searches, every client's, the competitors with no readable profile first. A search that fails
 * is tried again in a later round; it never fails this one. None starts once the budget's deadline has passed, and one
 * still running then is no longer waited for. Returns the clients whose search found a handle.
 */
async function catchUp(db: Db, clients: string[], now: Date, o: RoundOptions, searches: ReadRound["searches"], budget: { clock: () => number; deadline: number }): Promise<string[]> {
  type Work = { clientId: string; blocking: boolean; run: () => Promise<boolean> };
  const work: Work[] = [];
  for (const clientId of clients) {
    let due: CatchUp;
    try {
      due = await catchUpSearches(db, clientId);
    } catch (e) {
      console.warn(`[social-read] could not list the competitor searches of client ${clientId}:`, e instanceof Error ? e.message : String(e));
      continue;
    }
    searches.due += due.profiles.length + due.bare.length;
    if (o.dryRun || !o.findCompetitorProfiles) continue;
    const find = o.findCompetitorProfiles(clientId);
    const blocked = new Set(due.blocked);
    for (const p of due.profiles) work.push({ clientId, blocking: blocked.has(String(p.competitor_id)), run: async () => !!(await searchCompetitorProfile(db, p, find, now)).found });
    for (const c of due.bare) work.push({ clientId, blocking: blocked.has(c.id), run: async () => (await searchCompetitorWithoutHandles(db, c, due.platforms, find, now)).found.length > 0 });
  }
  // A competitor no profile of which can be read comes first, from every client; the rest keep their order.
  const ordered = [...work.filter((w) => w.blocking), ...work.filter((w) => !w.blocking)];
  const foundFor: string[] = [];
  for (const w of ordered) {
    if (searches.run >= CATCH_UP_SEARCHES) break;
    if (budget.clock() >= budget.deadline) {
      console.warn("[social-read] the catch-up searches used their time; the remaining searches wait for the next round");
      break;
    }
    searches.run++;
    try {
      const outcome = await beforeDeadline(w.run(), budget.clock, budget.deadline);
      if (outcome === "timeout") {
        console.warn(`[social-read] a competitor search of client ${w.clientId} outran the round's time; it is tried again in a later round`);
        break;
      }
      if (outcome) {
        searches.found++;
        if (!foundFor.includes(w.clientId)) foundFor.push(w.clientId);
      }
    } catch (e) {
      console.warn(`[social-read] a competitor search of client ${w.clientId} failed:`, e instanceof Error ? e.message : String(e));
    }
  }
  return foundFor;
}
