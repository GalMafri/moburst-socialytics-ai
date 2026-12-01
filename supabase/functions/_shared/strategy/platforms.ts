// supabase/functions/_shared/strategy/platforms.ts
//
// Where a client's content strategy stands on each platform, decided from
// data rather than a toggle (spec: docs/superpowers/specs/2026-11-02-content-
// strategy-tab-design.md, "Brand new or set up"), so one client can run
// Instagram and launch TikTok in the same strategy:
//   posting    the client published there in the last 90 days, read the way
//              the calendar reads its own posts (Sprout, or RivalIQ's copy);
//   new        a platform the client chose, or one with an active Sprout
//              account, with no posts in 90 days (a quiet account is new,
//              and its handle is named);
//   candidate  a platform the trend profile lists for the industry that the
//              client neither posts on nor chose; the strategy's writer marks
//              each one new or not now, at most two new.
// Platforms nobody chose (the setup page's untouched default) are no choice,
// so a client with no posts and no accounts gets its list from the profile.
// Cadence is the calendar's own rhythm wherever the calendar has a line, and
// otherwise the same fallbacks it uses: the tracked competitors' median, then
// every tracked company's. Free of Deno and network imports so it can be
// tested, and so the screens can read the same keys.
//
// The team's not now list (the person's version of the not_now section) wins
// over the data, for every client and in every reader (Lital, 1 Dec 2026:
// Moburst's X account is connected but not used): a platform on it is not
// now, with the team's reason, everywhere the strategy is read (the writer,
// the weekly plan, the page, the deck, the connector), and one the team took
// off the list is new. teamNotNow, notNowReasons, withTeamNotNow and
// teamCalls are that one rule.

import { median, platformName, SETTLE_HOURS, OWN_DAYS, type OwnPost, type RhythmLine, type RhythmSource, type StrategyPlatformPlan } from "../calendar/evidence.ts";
import { editShown, sectionLines } from "./sections.ts";

/** not_now comes only from the team's not now list (teamCalls); data alone never makes a platform not now. */
export type PlatformState = "posting" | "new" | "candidate" | "not_now";
/** A platform's state once the strategy is written: a candidate has become new or not now. */
export type WrittenState = "posting" | "new" | "not_now";

export interface Cadence {
  /** Posts per week: the calendar's average rate, a setting as set, or a fallback median. */
  per_week: number;
  source: RhythmSource;
}

/** The last 90 days on a platform, measured in code: what a strategy's targets are stated against. */
export interface Baseline {
  posts: number;
  posts_per_week: number;
  /** Over settled organic posts; null with none. */
  median_engagement: number | null;
  /** Engagement over impressions, settled organic posts that report impressions; null with none. */
  engagement_rate: number | null;
}

export interface StrategyPlatform {
  /** As people write it: Instagram, TikTok, X. */
  platform: string;
  /** The platform in a section key: instagram, tiktok, x. */
  key: string;
  state: PlatformState;
  /** The handle of the client's active Sprout account there, if it has one. */
  handle: string | null;
  /** Why the trend profile lists it, when it does. */
  profile_reason: string | null;
  cadence: Cadence | null;
  /** Posting platforms only. */
  baseline: Baseline | null;
  /** A platform on the team's not now list: the team's reason. */
  reason?: string | null;
}

/** A platform once the strategy is written, with the code's numbers, as content_strategies.platforms stores it. */
export interface WrittenPlatform extends Omit<StrategyPlatform, "state"> {
  state: WrittenState;
  /** Why a suggested platform was marked new or not now. */
  reason: string | null;
  /** It came from the trend profile's suggestions. */
  suggested: boolean;
}

export interface PlatformInput {
  /** The client's own posts, as the calendar's gatherEvidence reads them. */
  own: PresencePost[];
  now: Date;
  /** clients.primary_platforms, as stored. */
  primary: unknown;
  /** Someone (a person, the lifecycle or the portal) set the primary platforms; the untouched default is no choice. */
  primarySet: boolean;
  /** The client's active Sprout accounts. */
  accounts: Array<{ network_type: string | null; native_name: string | null }>;
  /** trend_profiles.platforms. */
  profile: Array<{ platform: string; reason: string }>;
  /** The calendar's rhythm per platform, staff's setting applied. */
  rhythm: RhythmLine[];
  /** The rhythm's fallbacks: posts per week among the tracked competitors, and across every tracked company (null until read). */
  rates: { competitors: Record<string, number>; allTracked: Record<string, number> | null };
  /** The team's calls on the platforms (teamCalls); absent or null when the team never edited its not now list. */
  team?: TeamCalls | null;
}

const DAY = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** A platform as a section key names it: lowercase letters and digits only. */
export function platformKey(name: string): string {
  return platformName(name).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** The key of a platform's section. The state is part of it, so an edited launch plan stops showing once the platform is posting. */
export function platformSectionKey(name: string, state: "posting" | "new"): string {
  return `platform:${platformKey(name)}:${state}`;
}

/** The key of a pillar's section: the pillar's name as Client setup has it. */
export function pillarSectionKey(name: string): string {
  return `pillar:${String(name ?? "").trim()}`;
}

/**
 * A post of the client's, kept for presence, cadence and counts. A public post
 * whose platform hides its engagement has null: it is a post, and never a
 * figure in a median, a rate or a score. A calendar OwnPost fits as it is.
 */
export type PresencePost = Omit<OwnPost, "engagement"> & { engagement: number | null };

/** The last 90 days on one platform. Engagement measures leave out paid posts and posts younger than 48 hours. */
export function baselineOf(own: PresencePost[], platform: string, now: Date): Baseline {
  const t = now.getTime();
  const recent = own.filter((p) => {
    const at = Date.parse(p.publishedAt);
    return p.platform === platform && Number.isFinite(at) && at <= t && at >= t - OWN_DAYS * DAY;
  });
  const settled = recent.filter((p) => !p.boosted && Date.parse(p.publishedAt) <= t - SETTLE_HOURS * 3600_000);
  // A post whose engagement is unknown counts as a post, never in a median or a rate.
  const known = settled.filter((p) => p.engagement !== null);
  const mid = median(known.map((p) => Number(p.engagement) || 0));
  const reach = known.filter((p) => (p.impressions ?? 0) > 0);
  const impressions = reach.reduce((s, p) => s + (p.impressions as number), 0);
  return {
    posts: recent.length,
    posts_per_week: round2((recent.length * 7) / OWN_DAYS),
    median_engagement: mid === null ? null : Math.round(mid * 10) / 10,
    engagement_rate: impressions > 0 ? round4(reach.reduce((s, p) => s + (Number(p.engagement) || 0), 0) / impressions) : null,
  };
}

/**
 * Every platform in play for the client, posting first, then new (chosen
 * platforms, then accounts), then the profile's candidates. needsAllTracked:
 * a platform has no rate without every tracked company's, which was not read;
 * read it and ask again (the calendar's resolveRhythm works the same way).
 */
export function platformStates(i: PlatformInput): { platforms: StrategyPlatform[]; needsAllTracked: boolean } {
  const t = i.now.getTime();
  const posting: string[] = [];
  for (const p of i.own) {
    const at = Date.parse(p.publishedAt);
    const name = platformName(p.platform);
    if (name && Number.isFinite(at) && at <= t && at >= t - OWN_DAYS * DAY && !posting.includes(name)) posting.push(name);
  }
  // Most posts first.
  const count = (name: string) => i.own.filter((p) => platformName(p.platform) === name).length;
  posting.sort((a, b) => count(b) - count(a));

  const handles = new Map<string, string>();
  const accountPlatforms: string[] = [];
  for (const a of i.accounts) {
    const name = platformName(a.network_type);
    if (!name) continue;
    if (!accountPlatforms.includes(name)) accountPlatforms.push(name);
    const handle = String(a.native_name ?? "").trim();
    if (handle && !handles.has(name)) handles.set(name, handle);
  }
  const chosen = i.primarySet && Array.isArray(i.primary) ? i.primary.map((p) => platformName(String(p))).filter(Boolean) : [];
  const profile = new Map<string, string>();
  for (const p of i.profile) {
    const name = platformName(p.platform);
    if (name && !profile.has(name)) profile.set(name, String(p.reason ?? "").trim());
  }

  const order: Array<[string, PlatformState]> = [];
  const seen = new Set<string>();
  const add = (name: string, state: PlatformState) => {
    if (seen.has(name)) return;
    seen.add(name);
    order.push([name, state]);
  };
  const team = i.team ?? null;
  for (const name of posting) add(name, "posting");
  // A platform the team took off its not now list is new, as the weekly plan plans it (plannedPlatforms).
  for (const name of [...chosen, ...accountPlatforms, ...(team?.backOn ?? [])]) add(name, "new");
  for (const name of profile.keys()) add(name, "candidate");
  for (const name of team?.notNow.keys() ?? []) add(name, "not_now");
  // The team's not now list wins over the data: a platform on it is not now wherever the data put it.
  for (const entry of order) if (team?.notNow.has(entry[0])) entry[1] = "not_now";

  let needsAllTracked = false;
  const cadenceOf = (name: string): Cadence | null => {
    const line = i.rhythm.find((l) => l.platform === name);
    if (line) return { per_week: line.source === "setting" ? line.perWeek : line.average, source: line.source };
    if ((i.rates.competitors[name] ?? 0) > 0) return { per_week: i.rates.competitors[name], source: "competitors" };
    if (i.rates.allTracked === null) {
      needsAllTracked = true;
      return null;
    }
    return (i.rates.allTracked[name] ?? 0) > 0 ? { per_week: i.rates.allTracked[name], source: "all_tracked" } : null;
  };

  const platforms = order.map(([name, state]): StrategyPlatform => ({
    platform: name,
    key: platformKey(name),
    state,
    handle: handles.get(name) ?? null,
    profile_reason: profile.get(name) || null,
    // A not now platform plans no posts, so it has no cadence to read.
    cadence: state === "not_now" ? null : cadenceOf(name),
    baseline: state === "posting" ? baselineOf(i.own, name, i.now) : null,
    ...(state === "not_now" ? { reason: team?.notNow.get(name) || null } : {}),
  }));
  return { platforms, needsAllTracked };
}

/**
 * The platforms a not now section names, each with its reason: its items as
 * fields, or its lines ("YouTube: reason") as text. A line with no reason
 * gives "".
 */
export function notNowReasons(section: unknown): Map<string, string> {
  const pairs: Array<[string, string]> = typeof section === "string"
    ? section.split("\n").map((line): [string, string] => {
      const at = line.indexOf(":");
      const name = (at < 0 ? line : line.slice(0, at)).replace(/^[-*\s]+/, "").trim();
      return [name, at < 0 ? "" : line.slice(at + 1).trim()];
    })
    : Array.isArray((section as { items?: unknown } | null)?.items)
      ? ((section as { items: Array<{ platform?: unknown; reason?: unknown }> }).items).map((i): [string, string] => [String(i?.platform ?? "").trim(), String(i?.reason ?? "").trim()])
      : [];
  const out = new Map<string, string>();
  for (const [raw, reason] of pairs) {
    const name = raw ? platformName(raw) : "";
    if (name && !out.has(name)) out.set(name, reason);
  }
  return out;
}

/** The platforms a not now section names: its items as fields, or its lines ("YouTube: reason") as text. */
export function notNowPlatforms(section: unknown): string[] {
  return [...notNowReasons(section).keys()];
}

/**
 * The team's not now list: the person's version of the not_now section as
 * every reader shows it (editShown, over the latest write's), or null when
 * nobody edited it. A version with no lines stands for nothing, as everywhere
 * a person's version is read.
 */
export function teamNotNow(edits: ReadonlyArray<{ section_key: string; text?: string | null; value?: unknown }> | null | undefined, sections: Record<string, unknown> | null | undefined): unknown {
  const edit = (edits ?? []).find((e) => e?.section_key === "not_now");
  if (!edit) return null;
  const shown = editShown("not_now", edit, sections?.not_now);
  return shown !== null && sectionLines("not_now", shown) ? shown : null;
}

/** The team's calls on the platforms, for the writer (platformStates): its not now list with reasons, and the platforms it took off the list. */
export interface TeamCalls {
  notNow: Map<string, string>;
  /** Platforms the latest write marked not now that the team's list leaves out: new. */
  backOn: string[];
}

type PlatformRow = { platform?: unknown; state?: unknown };
const rowsOf = <T,>(stored: unknown): T[] => (Array.isArray(stored) ? stored : []).filter((r) => r && typeof r === "object") as T[];

/** The team's calls from its not now list (teamNotNow) and the latest write's platforms; null when the team never edited the list. */
export function teamCalls(team: unknown, written: unknown): TeamCalls | null {
  if (team === null || team === undefined) return null;
  const notNow = notNowReasons(team);
  const backOn: string[] = [];
  for (const r of rowsOf<PlatformRow>(written)) {
    const name = platformName(r.platform);
    if (name && r.state === "not_now" && !notNow.has(name) && !backOn.includes(name)) backOn.push(name);
  }
  return { notNow, backOn };
}

/**
 * The stored platforms (content_strategies.platforms) as the team decided
 * them, so a change to the not now list takes effect as it is saved, with no
 * new write: a platform on the team's list is not now with the team's reason
 * (its platform section is no longer an active platform's), one the latest
 * write marked not now that the list leaves out is new, and one the list
 * names that the write has no row for is added as not now. team is
 * teamNotNow's answer; null leaves the stored platforms as they are.
 */
export function withTeamNotNow<T extends PlatformRow>(stored: unknown, team: unknown): T[] {
  const rows = rowsOf<T>(stored);
  if (team === null || team === undefined) return rows;
  const reasons = notNowReasons(team);
  const out = rows.map((r): T => {
    const name = platformName(r.platform);
    if (reasons.has(name)) return { ...r, state: "not_now", reason: reasons.get(name) || (r as { reason?: unknown }).reason || null };
    return r.state === "not_now" ? { ...r, state: "new" } : r;
  });
  for (const [platform, reason] of reasons) {
    if (!rows.some((r) => platformName(r.platform) === platform)) {
      out.push({ platform, key: platformKey(platform), state: "not_now", reason: reason || null, handle: null, cadence: null } as unknown as T);
    }
  }
  return out;
}

/** The keys (platformKey) of the platforms that are not now in a list withTeamNotNow gave: a goal on one of them is not shown. */
export function notNowKeys(platforms: ReadonlyArray<PlatformRow>): Set<string> {
  return new Set(platforms.filter((p) => p?.state === "not_now").map((p) => platformKey(String(p.platform ?? ""))).filter(Boolean));
}

/**
 * A section's fields as they are shown with the not now platforms (notNowKeys)
 * left out of where the strategy would plan on them: the goals on one, and
 * the audience's where. For showing only: a person's version is saved as they
 * wrote it. Anything else, or a section with nothing to leave out, is itself.
 */
export function withoutNotNow(key: string, value: unknown, notNow: ReadonlySet<string> | null | undefined): unknown {
  if (!notNow?.size || !value || typeof value !== "object") return value;
  const v = value as Record<string, unknown>;
  const kept = (p: unknown) => !notNow.has(platformKey(String(p ?? "")));
  const list = key === "goals" ? "items" : key === "audience" ? "where" : null;
  if (!list || !Array.isArray(v[list])) return value;
  const all = v[list] as unknown[];
  const left = all.filter((x) => kept(list === "items" ? (x as { platform?: unknown } | null)?.platform : x));
  return left.length === all.length ? value : { ...v, [list]: left };
}

/**
 * The strategy's platforms as the weekly plan follows them (Lital, 1 Dec
 * 2026: plans follow each client's content strategy). The written state and
 * cadence of each platform, with the team's own not now list applied
 * (withTeamNotNow): a platform the team lists there is not now; one the
 * writer left out that the team took off the list is new, at the strategy's
 * cadence for it. team is teamNotNow's answer: null when the team never edited the section.
 */
export function plannedPlatforms(stored: unknown, team: unknown): StrategyPlatformPlan[] {
  const out: StrategyPlatformPlan[] = [];
  for (const r of withTeamNotNow<PlatformRow & { cadence?: { per_week?: unknown } | null }>(stored, team)) {
    const platform = platformName(r?.platform);
    if (!platform || out.some((p) => p.platform === platform)) continue;
    const n = Number(r?.cadence?.per_week);
    out.push({ platform, state: String(r?.state ?? ""), perWeek: Number.isFinite(n) && n > 0 ? n : null });
  }
  return out;
}
