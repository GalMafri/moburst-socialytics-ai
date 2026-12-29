// supabase/functions/_shared/calendar/evidence.ts
//
// What a week's plan is written from (weekly calendar, Lital 19 Oct 2026),
// scored in code so no model decides what "worked":
//   * the client's own posts, each against the client's own median for the
//     same platform and format, once the post has had 48 hours to settle;
//   * competitor posts from the newest weekly feed, each against that
//     competitor's own median on that platform over the stored weeks, per
//     follower, leaving out posts RivalIQ marks as likely boosted;
//   * the industry trends of the newest finished Trends week: each theme staff
//     did not dismiss, shown by up to two of its best-fitting kept posts,
//     ranked by fit and by engagement against the platform's kept median;
//     the planner reads each as a subject in the team's own words (the
//     theme's why and angle, the post's lesson), never its caption or author
//     (copy sources, 17 Nov 2026: an outside post tells which subject is
//     timely and nothing more). A competitor's post is read by its format,
//     its numbers and its subject the same way;
//   * the client's posting rhythm, which always resolves (resolveRhythm):
//     the platforms its content strategy plans, at its own posting pace, the
//     strategy's pace for a new platform, then its competitors', then every
//     tracked company's.
// There is no published threshold for "outperformed", so posts are ranked by
// how far above their own median they are and the multiple is shown as is.
// Free of Deno and network imports so it can be tested.

import type { TrendFormat, TrendPlatform } from "../trends/types.ts";
import { sameName } from "../lifecycle/names.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface OwnPost {
  id: string;
  /** Display name: Instagram, LinkedIn, Facebook, TikTok, YouTube, X. */
  platform: string;
  format: string;
  publishedAt: string;
  text: string;
  link: string | null;
  impressions: number | null;
  engagement: number;
  /** Paid promotion (Sprout's is_boosted, RivalIQ's "Likely Boosted", a public post's paid label): left out, paid reach is not a content signal. */
  boosted?: boolean;
  /** False when the platform hides the post's engagement (Instagram's hidden likes on a public read): it counts as a post, never in a median or a score. */
  engagementKnown?: boolean;
}

export interface CompetitorPost {
  id: string;
  company: string;
  platform: string;
  format: string;
  publishedAt: string;
  text: string;
  link: string | null;
  engagement: number;
  followers: number | null;
  boosted: boolean;
}

export interface EvidenceItem {
  /** P = the client's post, C = competitor post, T = competitor topic, N = platform trend, R = report finding, M = a dated moment (moments.ts), A = one of the Satellite site's own articles (satellite/articles.ts). */
  id: string;
  kind: "own" | "competitor" | "topic" | "trend" | "report" | "moment" | "article";
  text: string;
  platform?: string;
  company?: string;
  format?: string;
  date?: string;
  link?: string | null;
  metric?: string;
  value?: number;
  median?: number;
  multiple?: number;
  /** Posts the median is from. */
  sample?: number;
  /** Too little history to call it more than an early signal. */
  thin?: boolean;
  /** Topics: how many companies posted about it. */
  companies?: number;
  /** Trends: the weekly theme this example post shows. A trend's author is kept in company. */
  theme?: string;
  /** Moments: the moment's key ("us:election-day"), its category, and the judge's sentence on why it fits. */
  key?: string;
  category?: string;
  fit?: string;
  /**
   * What the planner reads of an outside post in place of its caption, in the
   * team's own words; never kept on a post's reason (weekPlan.ts toRef).
   * Trends: what the post teaches (trend_posts.lesson), and its theme's why it
   * matters and angle for the client. Competitor posts: the topic that lists it.
   */
  lesson?: string;
  matters?: string;
  angle?: string;
  subject?: string;
  /** Articles: the Satellites article id and the article's title (its text holds the title, category, excerpt and body). */
  articleId?: number;
  title?: string;
}

/**
 * Where a platform's posts per week came from, in order of preference:
 * the client's own posts over the last 8 full weeks, its own posts over 90
 * days, the pace its content strategy plans (first for a platform the
 * strategy launches), the median of its tracked competitors, the median of
 * every company the app tracks; or staff's setting, which overrides all of
 * them.
 */
export type RhythmSource = "published_8w" | "published_90d" | "strategy" | "competitors" | "all_tracked" | "setting";

/**
 * A platform of the client's content strategy as the calendar plans from it
 * (strategy/prompt.ts strategyPlatforms): its state, with the team's own
 * not now list applied, and the posts per week the strategy plans for it.
 */
export interface StrategyPlatformPlan {
  platform: string;
  /** posting, new or not_now; a state the calendar does not know plans nothing. */
  state: string;
  /** The strategy's cadence (content_strategies.platforms[].cadence.per_week); null without one. */
  perWeek: number | null;
}

export interface RhythmLine {
  platform: string;
  /** Posts this week (a rate under 1 a week plans some weeks only). */
  perWeek: number;
  /** Weekdays the client usually posts on this platform, most used first. */
  days: string[];
  /** The hour it usually posts at, in the client's time zone ("17:00"). */
  time: string | null;
  /** Posts per week, before rounding. */
  average: number;
  source: RhythmSource;
  /** The other platform each of this line's posts also goes to (sharePlan.ts); absent on every other line. */
  also?: string;
}

export const SETTLE_HOURS = 48;
export const OWN_DAYS = 90;
export const MIN_SAMPLE = 5;
export const MIN_COMPETITOR_WEEKS = 4;
export const RHYTHM_WEEKS = 8;
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const PLATFORM_NAMES: Record<string, string> = {
  instagram: "Instagram", fb_instagram_account: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", linkedin_company: "LinkedIn",
  tiktok: "TikTok", youtube: "YouTube", twitter: "X", x: "X", "twitter/x": "X", "x (twitter)": "X", threads: "Threads", pinterest: "Pinterest",
};

export function platformName(raw: unknown): string {
  const key = String(raw ?? "").trim().toLowerCase();
  return PLATFORM_NAMES[key] ?? (key ? key[0].toUpperCase() + key.slice(1) : "");
}

/**
 * RivalIQ marks Facebook posts "Likely Boosted", "Not Likely Boosted" or "No
 * Prediction" (as text); paid reach is not a content signal. The same reading
 * as the competitor feed page and the competitive aggregate.
 */
export function isBoosted(v: unknown): boolean {
  return typeof v === "string" ? v.trim().toLowerCase() === "likely boosted" : v === true;
}

export function median(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const day = (iso: string) => String(iso).slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;
const excerpt = (s: string, n = 220) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

interface Scored<T> {
  post: T;
  value: number;
  median: number;
  multiple: number;
  metric: string;
  sample: number;
  thin: boolean;
}

/** How far above its usual a value is, smoothed so a near-zero usual can't produce a four-digit multiple. */
export const ratio = (value: number, usual: number) => (value + 1) / (usual + 1);

/**
 * The client's organic posts from the last 90 days that have settled, each
 * against the client's median for the same platform and format. A post
 * counts as far above its usual as both its reach (impressions, where the
 * platform reports them for most posts) and its engagement say: paid views
 * inflate reach far more than engagement, so an ad cannot top the list on
 * reach alone. The multiple shown is the lower of the two, with its metric.
 */
export function scoreOwnPosts(posts: OwnPost[], now: Date, opts: { top?: number; low?: number; days?: number } = {}): {
  top: Scored<OwnPost>[];
  low: Scored<OwnPost>[];
  platforms: Record<string, { posts: number; thin: boolean }>;
} {
  const t = now.getTime();
  const settled = posts.filter((p) => {
    const at = Date.parse(p.publishedAt);
    return !p.boosted && p.engagementKnown !== false && Number.isFinite(at) && at <= t - SETTLE_HOURS * 3600_000 && at >= t - (opts.days ?? OWN_DAYS) * 86400_000;
  });
  const perPlatform = new Map<string, number>();
  for (const p of settled) perPlatform.set(p.platform, (perPlatform.get(p.platform) ?? 0) + 1);
  const groups = new Map<string, OwnPost[]>();
  for (const p of settled) {
    const key = `${p.platform}|${p.format}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const scored: Scored<OwnPost>[] = [];
  for (const group of groups.values()) {
    const reported = group.filter((p) => (p.impressions ?? 0) > 0);
    const useImpressions = reported.length >= Math.ceil(group.length / 2);
    const engagementMid = median(group.map((p) => p.engagement)) ?? 0;
    const impressionsMid = useImpressions ? median(reported.map((p) => p.impressions as number)) : null;
    const thin = group.length < MIN_SAMPLE || (perPlatform.get(group[0].platform) ?? 0) < MIN_SAMPLE;
    for (const p of group) {
      const byEngagement = { metric: "engagement", value: p.engagement, median: engagementMid, multiple: ratio(p.engagement, engagementMid) };
      const byReach = impressionsMid !== null && (p.impressions ?? 0) > 0
        ? { metric: "impressions", value: p.impressions as number, median: impressionsMid, multiple: ratio(p.impressions as number, impressionsMid) }
        : null;
      const binding = byReach && byReach.multiple < byEngagement.multiple ? byReach : byEngagement;
      scored.push({ post: p, value: binding.value, median: binding.median, multiple: round1(binding.multiple), metric: binding.metric, sample: group.length, thin });
    }
  }
  const platforms = Object.fromEntries([...perPlatform].map(([k, n]) => [k, { posts: n, thin: n < MIN_SAMPLE }]));
  return {
    top: scored.filter((s) => s.multiple > 1).sort((a, b) => b.multiple - a.multiple).slice(0, opts.top ?? 8),
    low: scored.filter((s) => s.multiple < 1).sort((a, b) => a.multiple - b.multiple).slice(0, opts.low ?? 4),
    platforms,
  };
}

/**
 * Competitor posts from the newest feed week that beat that competitor's own
 * median on the same platform, measured over every stored week. Engagement
 * per follower where RivalIQ gives followers; likely-boosted posts are left
 * out because paid reach is not a content signal.
 */
export function scoreCompetitorPosts(posts: CompetitorPost[], newestStart: string, weeksOfHistory: number, opts: { top?: number } = {}): Scored<CompetitorPost>[] {
  // A post with no date can't be placed in a week, and one with no text can't be judged for fit.
  const organic = posts.filter((p) => !p.boosted && /^\d{4}-\d{2}-\d{2}/.test(String(p.publishedAt)) && String(p.text || "").trim().length > 0);
  const groups = new Map<string, CompetitorPost[]>();
  for (const p of organic) {
    const key = `${p.company}|${p.platform}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const out: Scored<CompetitorPost>[] = [];
  for (const group of groups.values()) {
    const perFollower = group.every((p) => (p.followers ?? 0) > 0);
    const metric = perFollower ? "engagement per follower" : "engagement";
    const valueOf = (p: CompetitorPost) => (perFollower ? p.engagement / (p.followers as number) : p.engagement);
    const mid = median(group.map(valueOf));
    if (mid === null || (perFollower && mid <= 0)) continue;
    const thin = group.length < MIN_SAMPLE || weeksOfHistory < MIN_COMPETITOR_WEEKS;
    for (const p of group) {
      if (day(p.publishedAt) < newestStart) continue;
      const v = valueOf(p);
      // Per follower, both sides are small fractions of the same scale; raw engagement is smoothed like the client's.
      const multiple = round1(perFollower ? v / mid : ratio(v, mid));
      if (multiple <= 1) continue;
      out.push({ post: p, value: v, median: mid, multiple, metric, sample: group.length, thin });
    }
  }
  return out.sort((a, b) => b.multiple - a.multiple).slice(0, opts.top ?? 10);
}

function zoned(iso: string, timeZone: string): { weekday: string; hour: string | null; date: string } {
  const text = String(iso ?? "");
  // A date with no time (some feed rows) is that calendar day, with no hour to learn from.
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return { weekday: WEEKDAYS[(new Date(`${text}T00:00:00Z`).getUTCDay() + 6) % 7], hour: null, date: text };
  }
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return { weekday: "", hour: null, date: "" };
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return { weekday: get("weekday"), hour: get("hour"), date: `${get("year")}-${get("month")}-${get("day")}` };
  } catch {
    return { weekday: WEEKDAYS[(d.getUTCDay() + 6) % 7], hour: String(d.getUTCHours()).padStart(2, "0"), date: d.toISOString().slice(0, 10) };
  }
}

const DAY_MS = 86400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const addDay = (isoDay: string, n: number) => new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const validDay = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) && Number.isFinite(Date.parse(s.slice(0, 10)));

function mondayOfDate(isoDay: string): string {
  const d = new Date(`${isoDay}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400_000).toISOString().slice(0, 10);
}

interface Timing {
  posts: number;
  days: string[];
  time: string | null;
}

/**
 * Per platform: how many posts went out from one date up to (not including)
 * another, in the client's time zone, the weekdays used most and the usual
 * hour.
 */
function timing(posts: Array<{ platform: string; publishedAt: string }>, timeZone: string, from: string, before: string): Map<string, Timing> {
  const seen = new Map<string, Array<{ weekday: string; hour: string | null }>>();
  for (const p of posts) {
    const z = zoned(p.publishedAt, timeZone);
    if (!p.platform || !z.date || z.date < from || z.date >= before) continue;
    seen.set(p.platform, [...(seen.get(p.platform) ?? []), z]);
  }
  const out = new Map<string, Timing>();
  for (const [platform, list] of seen) {
    const dayCounts = new Map<string, number>();
    const hourCounts = new Map<string, number>();
    for (const s of list) {
      dayCounts.set(s.weekday, (dayCounts.get(s.weekday) ?? 0) + 1);
      if (s.hour !== null) hourCounts.set(s.hour, (hourCounts.get(s.hour) ?? 0) + 1);
    }
    const days = [...dayCounts].sort((a, b) => b[1] - a[1] || WEEKDAYS.indexOf(a[0]) - WEEKDAYS.indexOf(b[0])).map(([d]) => d);
    const hour = [...hourCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    out.set(platform, { posts: list.length, days, time: hour ? `${hour}:00` : null });
  }
  return out;
}

/** The last eight full weeks, Monday to Sunday in the client's time zone, before the current one. */
function rhythmWindow(now: Date, timeZone: string): { from: string; before: string } {
  const before = mondayOfDate(zoned(now.toISOString(), timeZone).date);
  return { from: addDay(before, -RHYTHM_WEEKS * 7), before };
}

const sortLines = (lines: RhythmLine[]) =>
  lines.sort((a, b) => b.perWeek - a.perWeek || b.average - a.average || a.platform.localeCompare(b.platform));

/**
 * How often the client publishes on each platform: posts per week over the
 * last eight full weeks, with the weekdays and hour it usually posts at.
 * Platforms it posts on less than every other week are left out. This is the
 * learned part of the rhythm; resolveRhythm plans from it first.
 */
export function rhythmFromPosts(posts: OwnPost[], now: Date, timeZone: string): RhythmLine[] {
  const { from, before } = rhythmWindow(now, timeZone);
  const lines: RhythmLine[] = [];
  for (const [platform, t] of timing(posts, timeZone, from, before)) {
    const average = t.posts / RHYTHM_WEEKS;
    const perWeek = Math.min(7, Math.round(average));
    if (perWeek < 1) continue;
    lines.push({ platform, perWeek, days: t.days, time: t.time, average: round1(average), source: "published_8w" });
  }
  return sortLines(lines);
}

/** The Monday the rule for rates under one a week counts weeks from. */
export const RATE_EPOCH = "2026-01-05";

/**
 * Posts a platform gets in the week that starts on a Monday, by a fixed rule
 * with no state: week w, counted in whole weeks from RATE_EPOCH, gets
 * floor(rate*(w+1)) - floor(rate*w) posts, at most 7, so the weeks average
 * the rate: 0.5 a week posts every other week, 0.25 every fourth, 2.6 a week
 * is 2 some weeks and 3 others. A weekly habit (WEEKLY_RATE or more, such as
 * Moburst's Instagram at 0.88) posts at least once every week.
 * QA 2 Dec 2026, C2-02: a rate of WEEKLY_RATE or more used to be rounded the
 * same way every week, so 2.6 a week planned 3 every week.
 */
export const WEEKLY_RATE = 0.75;
export function postsInWeek(rate: number, monday: string): number {
  if (!(rate > 0)) return 0;
  const w = Math.floor((Date.parse(`${monday}T00:00:00Z`) - Date.parse(`${RATE_EPOCH}T00:00:00Z`)) / (7 * DAY_MS));
  // The small margin keeps float error (0.29 * 100 = 28.999…) from moving a post a week.
  const floor = (x: number) => Math.floor(x + 1e-9);
  const spread = Math.min(7, floor(rate * (w + 1)) - floor(rate * w));
  return rate >= WEEKLY_RATE ? Math.max(1, spread) : spread;
}

/**
 * The client's own Instagram Story rate (Stories design, 2 Nov 2026): its
 * Stories per week over the last 90 days, turned into this week's count with
 * postsInWeek, as a feed platform's rate is. No setting. A client with no
 * Story in 90 days gets one with each Instagram post instead (weekPlan.ts
 * storyPlan, Lital 3 Nov 2026).
 */
export function storyRhythm(storyDates: string[], now: Date, monday: string): { stories: number; average: number; perWeek: number } {
  const from = now.getTime() - OWN_DAYS * DAY_MS;
  const stories = storyDates.filter((d) => { const t = Date.parse(d); return Number.isFinite(t) && t >= from && t <= now.getTime(); }).length;
  const average = round2((stories * 7) / OWN_DAYS);
  return { stories, average, perWeek: postsInWeek(average, monday) };
}

/**
 * Staff's posts-per-week setting wins for the platforms it names; 0 removes a
 * platform. A platform it adds gets its usual days and hour from timingOf.
 */
export function applyRhythmSetting(
  learned: RhythmLine[],
  setting: Record<string, unknown> | null | undefined,
  timingOf: (platform: string) => { days: string[]; time: string | null } | undefined = () => undefined,
): RhythmLine[] {
  if (!setting || typeof setting !== "object") return learned;
  const out = new Map(learned.map((l) => [l.platform, l]));
  for (const [rawPlatform, rawCount] of Object.entries(setting)) {
    if (rawCount === null || rawCount === undefined || rawCount === "") continue;
    const platform = platformName(rawPlatform);
    const n = Math.max(0, Math.min(7, Math.round(Number(rawCount))));
    if (!platform || !Number.isFinite(n)) continue;
    if (n === 0) { out.delete(platform); continue; }
    const had = out.get(platform);
    const usual = had ?? timingOf(platform);
    out.set(platform, { platform, perWeek: n, days: usual?.days ?? [], time: usual?.time ?? null, average: had?.average ?? n, source: "setting" });
  }
  return sortLines([...out.values()]);
}

// ── Where the rhythm comes from when the client's own posting can't say ────

/** A company's post, as posting rates need it. */
export interface TrackedPost {
  /** The company, the same key in every feed (its normalized name). */
  company: string;
  platform: string;
  publishedAt: string;
}

/** A company's name without case, punctuation or legal suffixes ("Ltd", "LLC"), so feeds and competitor sets agree on who is who. */
export function companyKey(name: unknown): string {
  return String(name ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh|pa|llp|lp|group|the)\b/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The median posts per week on each platform across companies. A company's
 * rate is its posts there over the weeks its feed covers; only companies that
 * posted on the platform count. A company seen in several clients' feeds
 * counts once, from the feed that covers the most weeks.
 */
export function medianRates(groups: Array<{ weeks: number; posts: TrackedPost[] }>): Record<string, number> {
  const best = new Map<string, { weeks: number; counts: Map<string, number> }>();
  for (const g of groups) {
    const weeks = Math.max(1, g.weeks);
    const byCompany = new Map<string, Map<string, number>>();
    for (const p of g.posts) {
      if (!p.company || !p.platform) continue;
      const counts = byCompany.get(p.company) ?? new Map<string, number>();
      counts.set(p.platform, (counts.get(p.platform) ?? 0) + 1);
      byCompany.set(p.company, counts);
    }
    for (const [company, counts] of byCompany) {
      const had = best.get(company);
      if (!had || weeks > had.weeks) best.set(company, { weeks, counts });
    }
  }
  const rates = new Map<string, number[]>();
  for (const { weeks, counts } of best.values()) {
    for (const [platform, n] of counts) rates.set(platform, [...(rates.get(platform) ?? []), n / weeks]);
  }
  const out: Record<string, number> = {};
  for (const [platform, xs] of rates) {
    const m = round2(median(xs) ?? 0);
    if (m > 0) out[platform] = m;
  }
  return out;
}

/** Which company in a feed is the client: the feed's own id for it, else its Sprout posts or its name. */
// deno-lint-ignore no-explicit-any
export function clientCompanyId(payload: any, clientName: string): string | null {
  if (payload?.client_company_id) return String(payload.client_company_id);
  // deno-lint-ignore no-explicit-any
  const own = (payload?.socialPosts ?? []).find((p: any) => p?.source === "sprout" || String(p?.companyName || "").toLowerCase() === clientName.toLowerCase());
  return own?.companyId ? String(own.companyId) : null;
}

/**
 * Whether a feed post is the client's own: the feed's id for the client, or
 * the exact company name by the lifecycle's name rule (names.ts). A company
 * whose name only contains the client's ("Harbor Wax (Lakeside)" for "Harbor
 * Wax") is another company: counting it as the client mixed two brands'
 * posts (copy sources, 17 Nov 2026).
 */
// deno-lint-ignore no-explicit-any
export function isClientPost(p: any, clientCompany: string | null, clientName: string): boolean {
  if (clientCompany && String(p?.companyId) === clientCompany) return true;
  return sameName(p?.companyName, clientName);
}

/** A weekly feed snapshot reduced to what posting rates need; the post text is left behind, since snapshots are large. */
export interface FeedRow {
  client_id: string;
  window: { start: string; end: string } | null;
  client_company_id: string | null;
  posts: Array<{ id: string; companyId: string; companyName: string; channel: string; publishedAt: string; source: string | null }>;
}

// deno-lint-ignore no-explicit-any
export function compactFeedRow(row: { client_id: unknown; feed_window?: any; client_company_id?: unknown; posts?: unknown }): FeedRow {
  const w = row.feed_window;
  // deno-lint-ignore no-explicit-any
  const posts = (Array.isArray(row.posts) ? row.posts : []).map((p: any) => ({
    id: String(p?.postId || p?.nativeId || p?.postLink || ""),
    companyId: String(p?.companyId ?? ""),
    companyName: String(p?.companyName ?? ""),
    channel: String(p?.channel ?? ""),
    publishedAt: String(p?.publishedAt ?? ""),
    source: p?.source ? String(p.source) : null,
  }));
  return {
    client_id: String(row.client_id ?? ""),
    window: w && validDay(w.start) && validDay(w.end) ? { start: String(w.start).slice(0, 10), end: String(w.end).slice(0, 10) } : null,
    client_company_id: row.client_company_id ? String(row.client_company_id) : null,
    posts,
  };
}

export interface FeedPost extends TrackedPost {
  companyId: string;
  companyName: string;
  /** The client's own post, in its own feed. */
  own: boolean;
}

export interface FeedHistory {
  /** Weeks the feeds cover: the distinct days inside their windows over 7, at least 1. */
  weeks: number;
  posts: FeedPost[];
}

/**
 * Each client's feed history: every post once (by post id, native id or
 * link), only posts with a date, and the weeks the feeds cover with
 * overlapping windows counted once.
 */
export function feedHistories(rows: FeedRow[], clientNames: Record<string, string> = {}): Map<string, FeedHistory> {
  const acc = new Map<string, { days: Set<string>; posts: Map<string, FeedPost> }>();
  for (const row of rows) {
    if (!row.client_id) continue;
    const h = acc.get(row.client_id) ?? { days: new Set<string>(), posts: new Map<string, FeedPost>() };
    acc.set(row.client_id, h);
    if (row.window && row.window.start <= row.window.end) {
      for (let d = row.window.start, i = 0; d <= row.window.end && i < 400; d = addDay(d, 1), i++) h.days.add(d);
    }
    const name = clientNames[row.client_id] ?? "";
    const clientCompany = clientCompanyId({ client_company_id: row.client_company_id, socialPosts: row.posts }, name);
    for (const p of row.posts) {
      if (!p.id || h.posts.has(p.id) || !validDay(p.publishedAt)) continue;
      const platform = platformName(p.channel);
      const company = companyKey(p.companyName) || (p.companyId ? `id:${p.companyId}` : "");
      if (!platform || !company) continue;
      h.posts.set(p.id, { company, platform, publishedAt: p.publishedAt, companyId: p.companyId, companyName: p.companyName, own: isClientPost(p, clientCompany, name) });
    }
  }
  return new Map([...acc].map(([id, h]) => [id, { weeks: Math.max(1, h.days.size / 7), posts: [...h.posts.values()] }]));
}

/**
 * The posts of the client's tracked competitors: only the companies in its
 * current competitor set, matched by RivalIQ company id where the set stores
 * one and by name otherwise, so a feed that briefly held another landscape
 * can't skew the client's numbers. Never the client's own posts.
 */
export function competitorPosts(history: FeedHistory | undefined, set: Array<{ name: string; rivaliq_company_id?: string | null }>): { weeks: number; posts: TrackedPost[] } {
  const weeks = history?.weeks ?? 1;
  if (!history || !set.length) return { weeks, posts: [] };
  const idOf = (c: { rivaliq_company_id?: string | null }) => String(c.rivaliq_company_id ?? "").trim();
  const ids = new Set(set.map(idOf).filter(Boolean));
  const names = new Set(set.filter((c) => !idOf(c)).map((c) => companyKey(c.name)).filter(Boolean));
  return { weeks, posts: history.posts.filter((p) => !p.own && (ids.has(p.companyId) || names.has(companyKey(p.companyName)))) };
}

export interface RhythmInput {
  /** The client's own posts from the last 90 days. */
  own: OwnPost[];
  /** clients.primary_platforms, as stored. */
  primaryPlatforms: unknown;
  /** The client's tracked competitors' posts, from all its feeds. */
  competitors: { weeks: number; posts: TrackedPost[] };
  /** Median posts per week per platform across every company the app tracks; null when not read yet (it is read only when needed). */
  allTracked: Record<string, number> | null;
  /** clients.posting_rhythm: staff's override, optional. */
  setting: Record<string, unknown> | null | undefined;
  /** The client's content strategy's platforms; null or absent without a written strategy. */
  strategy?: StrategyPlatformPlan[] | null;
  /** The Monday of the week being planned. */
  monday: string;
  now: Date;
  timeZone: string;
}

export interface RhythmSources {
  /** Where the list of platforms came from. */
  platforms: "strategy" | "published_90d" | "primary_platforms" | "all_tracked" | "satellite";
  /** Weeks of competitor feeds the competitor rates are from. */
  competitor_weeks: number;
  /** Competitors with posts in those feeds. */
  competitor_companies: number;
  /** Platforms no source had a rate for, left out of the plan. */
  unrated: string[];
}

export interface ResolvedRhythm {
  /** Each platform's rate, where it came from, and its posts this week before staff's setting. */
  learned: RhythmLine[];
  /** What the week follows: the setting applied, platforms with no post this week left out. */
  applied: RhythmLine[];
  /** A rate can only come from every tracked company and allTracked was not given: read it and resolve again. */
  needsAllTracked: boolean;
  sources: RhythmSources;
}

/**
 * The posting rhythm a week is planned with. It never needs a setting:
 *   * platforms: with a written content strategy, the ones it posts on and
 *     launches (posting and new, the team's not now list applied), and any
 *     the client publishes on that the strategy does not name; a platform the
 *     strategy leaves out (not now) is planned only when staff's setting
 *     names it. Without a strategy, those the client published on in the last
 *     90 days; with none, its primary platforms;
 *   * each platform's rate, the first that exists: its own posts over the
 *     last 8 full weeks, its own posts over 90 days, the strategy's cadence,
 *     the median of its tracked competitors, the median of every company the
 *     app tracks. A platform the strategy launches (new) takes the
 *     strategy's cadence first;
 *   * a platform no source has a rate for is left out, and when no platform
 *     resolves at all, every platform with a median across tracked companies
 *     is planned (but those the strategy leaves out), so a plan always has
 *     platforms;
 *   * each rate is spread over the weeks so they average it, a weekly habit
 *     posting at least once every week (postsInWeek);
 *   * usual days and hour from the client's own posts, else its competitors';
 *   * staff's setting overrides per platform (0 removes one).
 */
/**
 * The platforms with posts this week. A week where every platform's spread
 * comes to 0 still gets one post, on the platform it posts on most: a planned
 * week is never empty. A platform staff set to 0 stays out.
 */
function atLeastOne(lines: RhythmLine[]): RhythmLine[] {
  const posting = lines.filter((l) => l.perWeek > 0);
  if (posting.length || !lines.length) return posting;
  const top = [...lines].sort((a, b) => b.average - a.average || a.platform.localeCompare(b.platform))[0];
  return [{ ...top, perWeek: 1 }];
}

export function resolveRhythm(input: RhythmInput): ResolvedRhythm {
  const tz = input.timeZone;
  const today = zoned(input.now.toISOString(), tz).date || input.now.toISOString().slice(0, 10);
  const last8 = rhythmWindow(input.now, tz);
  const own8 = timing(input.own, tz, last8.from, last8.before);
  const own90 = timing(input.own, tz, addDay(today, -OWN_DAYS), today);
  const competitorRates = medianRates([input.competitors]);
  const competitorTiming = timing(input.competitors.posts, tz, "0000-01-01", "9999-12-31");
  const timingOf = (platform: string) => own90.get(platform) ?? own8.get(platform) ?? competitorTiming.get(platform);
  const line = (platform: string, rate: number, source: RhythmSource, t: Timing | undefined): RhythmLine =>
    ({ platform, perWeek: postsInWeek(rate, input.monday), days: t?.days ?? [], time: t?.time ?? null, average: rate, source });

  const primary = [...new Set((Array.isArray(input.primaryPlatforms) ? input.primaryPlatforms : []).map(platformName).filter(Boolean))];
  // The strategy decides the platforms once it plans any: posting and new are planned, every other state is left out.
  const stated = new Map<string, StrategyPlatformPlan>();
  for (const p of input.strategy ?? []) {
    const name = platformName(p?.platform);
    if (name && !stated.has(name)) stated.set(name, p);
  }
  const plans = (name: string) => ["posting", "new"].includes(String(stated.get(name)?.state ?? ""));
  const leftOut = new Set([...stated.keys()].filter((name) => !plans(name)));
  const byStrategy = [...stated.keys()].some(plans);
  let from: RhythmSources["platforms"] = byStrategy ? "strategy" : own90.size ? "published_90d" : "primary_platforms";
  const platforms = byStrategy
    ? [...[...stated.keys()].filter(plans), ...[...own90.keys()].filter((name) => !stated.has(name))]
    : own90.size ? [...own90.keys()] : primary;
  const planned = (name: string) => {
    const n = Number(stated.get(name)?.perWeek);
    return plans(name) && Number.isFinite(n) && n > 0 ? round2(Math.min(7, n)) : 0;
  };

  const learned: RhythmLine[] = [];
  const unrated: string[] = [];
  let needsAllTracked = false;
  for (const platform of platforms) {
    // A platform the strategy launches (new) is planned at the strategy's pace.
    // Any other at the client's own pace: its last 8 weeks when that is a
    // weekly habit; otherwise the faster of its 8-week and 90-day pace, so a
    // quiet month (Pay The Pyper: 0.25 a week lately, 0.78 over 90 days) does
    // not shrink its calendar below what it has kept up over the quarter. A
    // strategy platform with no posts of its own in 90 days takes the
    // strategy's pace before the fallbacks.
    const r8 = round2((own8.get(platform)?.posts ?? 0) / RHYTHM_WEEKS);
    const r90 = round2(((own90.get(platform)?.posts ?? 0) * 7) / OWN_DAYS);
    const strategyRate = planned(platform);
    if (strategyRate > 0 && stated.get(platform)?.state === "new") learned.push(line(platform, strategyRate, "strategy", timingOf(platform)));
    else if (r8 >= WEEKLY_RATE || (r8 > 0 && r8 >= r90)) learned.push(line(platform, r8, "published_8w", own8.get(platform)));
    else if (r90 > 0) learned.push(line(platform, r90, "published_90d", own90.get(platform)));
    else if (strategyRate > 0) learned.push(line(platform, strategyRate, "strategy", timingOf(platform)));
    else if ((competitorRates[platform] ?? 0) > 0) learned.push(line(platform, competitorRates[platform], "competitors", competitorTiming.get(platform)));
    else if (input.allTracked === null) needsAllTracked = true;
    else if ((input.allTracked[platform] ?? 0) > 0) learned.push(line(platform, input.allTracked[platform], "all_tracked", timingOf(platform)));
    else unrated.push(platform);
  }
  if (!learned.length) {
    if (input.allTracked === null) needsAllTracked = true;
    else {
      from = "all_tracked";
      for (const [platform, rate] of Object.entries(input.allTracked)) {
        if (rate > 0 && !leftOut.has(platformName(platform))) learned.push(line(platform, rate, "all_tracked", timingOf(platform)));
      }
    }
  }
  sortLines(learned);
  return {
    learned,
    applied: atLeastOne(applyRhythmSetting(learned, input.setting, timingOf)),
    needsAllTracked,
    sources: {
      platforms: from,
      competitor_weeks: round1(input.competitors.weeks),
      competitor_companies: new Set(input.competitors.posts.map((p) => p.company)).size,
      unrated,
    },
  };
}

/** The client's best recent posts per platform, as examples of its real voice. */
export function bestExamples(top: Scored<OwnPost>[], perPlatform = 3): Record<string, Array<{ text: string; date: string; link: string | null; format: string }>> {
  const out: Record<string, Array<{ text: string; date: string; link: string | null; format: string }>> = {};
  for (const s of top) {
    if (String(s.post.text || "").trim().length < 20) continue;
    const list = (out[s.post.platform] ??= []);
    if (list.length < perPlatform) list.push({ text: excerpt(s.post.text, 600), date: day(s.post.publishedAt), link: s.post.link, format: s.post.format });
  }
  return out;
}

// ── Trends: the newest finished week's themes ───────────────────────────────

/** A kept post that shows one of the week's themes, as the planner reads it before scoring. */
export interface TrendEvidenceInput {
  theme: string;
  theme_id: string;
  platform: TrendPlatform;
  format: TrendFormat;
  author: string;
  text: string;
  link: string;
  /** The day it was posted, or null where the source gives none (Pinterest). */
  date: string | null;
  /** How well it fits the brand, 0 to 100 (set by Claude's filter). */
  fit: number;
  /** The weighted engagement the trends filter ranks by (trend_posts.engagement). The team's own: it ranks items and is never stored with them. */
  engagement: number;
  /** Likes, comments and shares: what anyone can count on the post, and the value a calendar post stores. */
  measured: number;
  /** The median engagement of every kept post on this platform that week, the baseline the score measures against. Without it the items' own median stands in. */
  platform_median?: number;
  /** What the post teaches, in the team's words (trend_posts.lesson); "" when it has none. */
  lesson: string;
  /** Its theme's why it matters and angle for the client (trend_themes); "" when the theme has none. */
  matters: string;
  angle: string;
}

export const TREND_POSTS_PER_THEME = 2;
export const TREND_ITEMS = 8;
/** The newest finished week is planned from only while it started at most this many days before the planner's clock. */
export const TREND_WEEK_MAX_AGE_DAYS = 21;
/** Fit counts a little more than engagement: every kept post already beat the filter, so fit says how well it suits this client. */
const TREND_FIT_WEIGHT = 0.6;
/** Engagement counts up to three times the platform's median, so one viral outlier cannot outrank a better fit. */
const TREND_LIFT_CAP = 3;

/**
 * The trends the week is planned from: the client's newest finished weekly
 * Trends run (status done or partial, by its Monday), the themes staff did not
 * dismiss, and for each the two kept posts that fit the brand best. A kept
 * post the tripwire flagged is left out. No finished week, a newest finished
 * week that started more than 21 days before `now` (UTC dates), or nothing
 * left in it, means no trend evidence, never an older week's: the plan goes
 * on without trends. Each post carries its platform's median engagement over
 * every kept post of the week the tripwire did not flag.
 */
export async function latestTrendEvidence(db: Db, clientId: string, now: Date): Promise<TrendEvidenceInput[]> {
  const { data: week, error: weekError } = await db.from("trend_weeks").select("id, week_start").eq("client_id", clientId)
    .in("status", ["done", "partial"]).order("week_start", { ascending: false }).limit(1).maybeSingle();
  if (weekError) throw new Error(`Could not read the latest trends: ${weekError.message}`);
  if (!week) return [];
  // Stale trends are no trends: a client whose weekly runs stopped is planned from its own and competitor evidence only.
  const oldest = new Date(now.getTime() - TREND_WEEK_MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (String(week.week_start).slice(0, 10) < oldest) return [];
  const { data: themes, error: themeError } = await db.from("trend_themes").select("id, title, post_ids, why_it_matters, angle").eq("week_id", week.id)
    .is("dismissed_at", null).order("position", { ascending: true });
  if (themeError) throw new Error(`Could not read the latest trends: ${themeError.message}`);
  if (!themes?.length) return [];
  // A kept post the tripwire flagged (a junk phrase got past the filter) is never cited, and never counts toward a median.
  const { data: posts, error: postError } = await db.from("trend_posts")
    .select("id, platform, url, author, text, lesson, posted_at, format, fit, engagement, likes, comments, shares").eq("week_id", week.id).eq("kept", true).eq("tripwire", false);
  if (postError) throw new Error(`Could not read the latest trends: ${postError.message}`);

  // deno-lint-ignore no-explicit-any
  const kept: any[] = posts ?? [];
  const byPlatform = new Map<string, number[]>();
  for (const p of kept) byPlatform.set(p.platform, [...(byPlatform.get(p.platform) ?? []), Number(p.engagement) || 0]);
  const platformMedian = new Map([...byPlatform].map(([k, v]) => [k, median(v) ?? 0]));
  const byId = new Map(kept.map((p) => [String(p.id), p]));

  const out: TrendEvidenceInput[] = [];
  // deno-lint-ignore no-explicit-any
  for (const t of themes as any[]) {
    const shown = [...new Set<string>((Array.isArray(t.post_ids) ? t.post_ids : []).map(String))]
      .map((id) => byId.get(id))
      // A kept post always has a link and a format; one without can't be told in words, so it can't be cited.
      .filter((p) => p && p.url && p.format)
      .sort((a, b) => (Number(b.fit) || 0) - (Number(a.fit) || 0) || (Number(b.engagement) || 0) - (Number(a.engagement) || 0))
      .slice(0, TREND_POSTS_PER_THEME);
    for (const p of shown) {
      out.push({
        theme: String(t.title), theme_id: String(t.id), platform: p.platform as TrendPlatform, format: p.format as TrendFormat, author: String(p.author ?? ""),
        text: String(p.text ?? ""), link: String(p.url), date: validDay(p.posted_at) ? day(p.posted_at) : null, fit: Number(p.fit) || 0,
        engagement: Number(p.engagement) || 0, measured: (Number(p.likes) || 0) + (Number(p.comments) || 0) + (Number(p.shares) || 0),
        platform_median: platformMedian.get(p.platform) ?? 0,
        lesson: String(p.lesson ?? "").trim(), matters: String(t.why_it_matters ?? "").trim(), angle: String(t.angle ?? "").trim(),
      });
    }
  }
  return out;
}

/**
 * The trend items the planner cites, best first, at most eight with no quota
 * per platform or theme. A post's score is its fit and its engagement
 * against its platform's kept median (fit 60%, engagement 40%, engagement
 * counted up to three times the median). A post two themes cite is shown
 * once, under the theme it scored best for. The author is kept in company.
 * The item's value is the measured engagement (likes, comments and shares):
 * it is stored on calendar posts, which client members read, so the weighted
 * engagement the score uses never leaves this function. Each item carries
 * what the planner reads of it: the post's lesson and its theme's why and
 * angle, where they exist.
 */
export function scoreTrendItems(items: TrendEvidenceInput[]): EvidenceItem[] {
  const own = new Map<string, number[]>();
  for (const t of items) own.set(t.platform, [...(own.get(t.platform) ?? []), t.engagement]);
  const ranked = items.map((t, order) => {
    const usual = t.platform_median ?? median(own.get(t.platform) ?? []) ?? 0;
    const lift = Math.min(ratio(t.engagement, usual), TREND_LIFT_CAP) / TREND_LIFT_CAP;
    const fit = Math.min(Math.max(t.fit, 0), 100) / 100;
    return { t, order, score: TREND_FIT_WEIGHT * fit + (1 - TREND_FIT_WEIGHT) * lift };
  }).sort((a, b) => b.score - a.score || b.t.fit - a.t.fit || a.order - b.order);

  const seen = new Set<string>();
  const out: EvidenceItem[] = [];
  for (const { t } of ranked) {
    if (seen.has(t.link)) continue;
    seen.add(t.link);
    out.push({
      id: `N${out.length + 1}`, kind: "trend", text: excerpt(t.text), theme: t.theme, ...(t.author ? { company: t.author } : {}), platform: platformName(t.platform),
      format: t.format, ...(t.date ? { date: t.date } : {}), link: t.link, metric: "engagement", value: t.measured,
      ...(t.lesson ? { lesson: t.lesson } : {}), ...(t.matters ? { matters: t.matters } : {}), ...(t.angle ? { angle: t.angle } : {}),
    });
    if (out.length === TREND_ITEMS) break;
  }
  return out;
}

export interface EvidenceInput {
  ownTop: Scored<OwnPost>[];
  competitors: Scored<CompetitorPost>[];
  topics: Array<{ topic: string; summary?: string | null; companies?: unknown; post_urls?: unknown }>;
  /** The scored trends (scoreTrendItems); numbered here with the rest. */
  trends: EvidenceItem[];
  findings: string[];
}

/** Numbered evidence the planner cites by id; the numbers on a post's reason come from here, never from the model. */
export function numberEvidence(input: EvidenceInput): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  input.ownTop.forEach((s, i) => items.push({
    id: `P${i + 1}`, kind: "own", text: excerpt(s.post.text), platform: s.post.platform, format: s.post.format, date: day(s.post.publishedAt),
    link: s.post.link, metric: s.metric, value: s.value, median: s.median, multiple: s.multiple, sample: s.sample, thin: s.thin,
  }));
  // A competitor post's subject, as the planner reads it: the topic (the team's own summary) that lists the post.
  const subjectOf = (link: string | null) => {
    if (!link) return "";
    const topic = input.topics.find((t) => Array.isArray(t.post_urls) && (t.post_urls as unknown[]).map(String).includes(link));
    return String(topic?.topic ?? "").replace(/\s+/g, " ").trim();
  };
  input.competitors.forEach((s, i) => {
    const subject = subjectOf(s.post.link);
    items.push({
      id: `C${i + 1}`, kind: "competitor", text: excerpt(s.post.text), company: s.post.company, platform: s.post.platform, format: s.post.format,
      date: day(s.post.publishedAt), link: s.post.link, metric: s.metric, value: s.value, median: s.median, multiple: s.multiple, sample: s.sample, thin: s.thin,
      ...(subject ? { subject } : {}),
    });
  });
  input.topics.slice(0, 8).forEach((t, i) => {
    const companies = Array.isArray(t.companies) ? t.companies.length : undefined;
    const urls = Array.isArray(t.post_urls) ? (t.post_urls as unknown[]).map(String) : [];
    items.push({ id: `T${i + 1}`, kind: "topic", text: excerpt(`${t.topic}${t.summary ? `: ${t.summary}` : ""}`, 260), companies, link: urls[0] ?? null });
  });
  input.trends.slice(0, TREND_ITEMS).forEach((t, i) => items.push({ ...t, id: `N${i + 1}`, kind: "trend" }));
  input.findings.slice(0, 10).forEach((f, i) => items.push({ id: `R${i + 1}`, kind: "report", text: excerpt(f, 260) }));
  return items;
}

/** An outside post behind a piece of evidence: who posted it and its whole caption. */
export interface OutsideSource { id: string; kind: "trend" | "competitor"; author: string; text: string }

/**
 * The full captions of the outside posts in the evidence, for the copy check
 * only (copyChecks.ts). Never stored, never in a prompt. A trend item's is
 * the input with the same link; a competitor item "C<n>" is the nth scored
 * competitor post.
 */
export function outsideSources(evidence: EvidenceItem[], trends: TrendEvidenceInput[], competitors: Array<{ post: CompetitorPost }>): OutsideSource[] {
  const out: OutsideSource[] = [];
  for (const e of evidence) {
    if (e.kind === "trend") {
      const t = trends.find((x) => x.link === e.link);
      if (t) out.push({ id: e.id, kind: "trend", author: t.author, text: t.text });
    } else if (e.kind === "competitor") {
      const n = /^C(\d+)$/.exec(e.id);
      const c = n ? competitors[Number(n[1]) - 1] : undefined;
      if (c) out.push({ id: e.id, kind: "competitor", author: c.post.company, text: c.post.text });
    }
  }
  return out;
}
