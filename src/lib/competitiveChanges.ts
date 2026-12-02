// Change detection over the RivalIQ history (Milestone 4). Two aggregates of the
// same landscape go in (two monthly reports, or two weekly feed pulls); the
// movements worth a sentence come out, the client's first, biggest move first.
// Cadence is per week so periods of different lengths compare fairly.

import { basisOf, formatRate } from "../../supabase/functions/_shared/competitive/rateFormat";
import { competitiveReportQuality } from "../../supabase/functions/_shared/competitive/reportEvidence";
import type { MetricBasis } from "../../supabase/functions/_shared/competitive/reportMetrics";
import { normalizePlatform, platformLabel } from "@/lib/platform";
import { displayCompanyName } from "@/lib/companyName";
import { engagementRate, isPublishedReportPost, normalizedCompetitiveMetrics, postReach } from "@/lib/competitiveMetrics";

export type MixEntry = { key: string; count: number };
export type CompanyStats = {
  name: string;
  is_client: boolean;
  post_count: number;
  cadence_per_week: number;
  engagement_avg: number;
  /** Engagements divided by impressions (views on video networks), or per post per follower on a report made from the public profile reads (rate_basis); null when there is no such figure. */
  engagement_rate_avg: number | null;
  /** What engagement_rate_avg is divided by (rateFormat.ts); absent means impressions. */
  rate_basis?: MetricBasis;
  channel_mix: MixEntry[];
  media_type_mix: MixEntry[];
};
export type Period = { start: string; end: string };
export type Change = {
  company: string;
  is_client: boolean;
  kind: "cadence" | "engagement" | "engagement_rate" | "channel_new" | "channel_dropped" | "format" | "quiet" | "new_company";
  headline: string;
  detail: string;
  /** Relative size of the move, used for ordering. */
  magnitude: number;
  direction: "up" | "down" | "flat";
  /** How the move reads for the client: its own gains and losses are coloured, competitor moves stay neutral. */
  tone: "good" | "bad" | "neutral";
};

const DAY = 86400000;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pctText = (v: number) => `${Math.round(Math.abs(v) * 100)}%`;
const rateText = (v: number) => `${(v * 100).toFixed(2)}%`;
const perPost = (v: number) => Math.round(v).toLocaleString();
const FORMAT_LABEL: Record<string, string> = { reel: "Reels", video: "video", photo: "photos", image: "images", carousel: "carousels", story: "Stories", link: "link posts", text: "text posts" };
const lower = (s: string) => s.toLowerCase().trim();

/** Fraction of the shorter period that the two periods share: 0 when disjoint, 1 when nested. */
export function periodOverlap(a: Period, b: Period): number {
  const as = Date.parse(a.start), ae = Date.parse(a.end), bs = Date.parse(b.start), be = Date.parse(b.end);
  if ([as, ae, bs, be].some((t) => Number.isNaN(t))) return 1;
  const overlap = Math.min(ae, be) - Math.max(as, bs) + DAY;
  const shorter = Math.min(ae - as, be - bs) + DAY;
  return shorter <= 0 ? 1 : Math.max(0, overlap) / shorter;
}

/** True when `prev` starts before `curr` and they share at most a quarter of the shorter period. */
export function comparablePeriods(prev: Period | null | undefined, curr: Period | null | undefined): boolean {
  if (!prev?.start || !prev?.end || !curr?.start || !curr?.end) return false;
  return Date.parse(prev.start) < Date.parse(curr.start) && periodOverlap(prev, curr) <= 0.25;
}

/** A newly connected source must not masquerade as a publishing increase. */
export function sameSourceCoverage(a: any, b: any): boolean {
  const signature = (value: any) => {
    const companies = value?.aggregates?.companies;
    const sources = Array.isArray(companies)
      ? companies.map((c: any) => [String(c.company_id), c.linkedin_metrics?.provider || '', c.linkedin_metrics?.profile_url || ''].join('|'))
      : (value?.linkedin_sources || []).map((s: any) => [String(s.company_id), s.profile_url || ''].join('|'));
    return JSON.stringify([...new Set(sources)].sort());
  };
  return !a?.truncated && !b?.truncated && signature(a) === signature(b);
}

type FeedSnapshot = { landscape_id: string; payload: any };
export function pickComparableFeed<T extends FeedSnapshot>(current: T, candidates: T[]): T | null {
  return candidates.filter(c => c.landscape_id === current.landscape_id
    && comparablePeriods(c.payload?.window, current.payload?.window)
    && sameSourceCoverage(c.payload, current.payload))
    .sort((a, b) => Date.parse(b.payload.window.start) - Date.parse(a.payload.window.start))[0] || null;
}

type RawPost = { postId?: string; source?: string; companyId?: string | number; companyName?: string; channel?: string; type?: string; engagementTotal?: number | string; estimatedImpressions?: number | string | null; ownedImpressions?: number | string | null; views?: number | string | null; tiktokViews?: number | string | null; youtubeViews?: number | string | null };

/** Per-company stats from raw RivalIQ posts (the feed snapshots), on the same fields the report aggregates carry. */
/**
 * Whether two company names denote the same company.
 *
 * Punctuation, case and the legal suffixes RivalIQ carries ("Ltd", "P.A.",
 * "LLC") are noise; everything else has to match.
 */
const SUFFIXES = /\b(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh|pa|p\.a|llp|lp|group|the)\b/g;
function normalizeCompany(s: string): string {
  return lower(s).replace(/[^a-z0-9 ]+/g, " ").replace(SUFFIXES, " ").replace(/\s+/g, " ").trim();
}
export function sameCompany(a: string, b: string): boolean {
  const x = normalizeCompany(a);
  const y = normalizeCompany(b);
  return !!x && !!y && x === y;
}

export function aggregatePosts(posts: RawPost[], days: number, clientName?: string): CompanyStats[] {
  // The rate is the one definition: engagements over impressions, summed over
  // the posts that carry an impressions (or, on video, views) figure.
  // A post whose network hides its engagement (Instagram's hidden likes leave
  // engagementTotal null, publicFeed.ts) has no figure: it counts as a post but
  // not toward the average or the rate (QA 2 Dec 2026, K1-03: two hidden posts
  // of four read as "engagement per post fell 50%").
  type Acc = CompanyStats & { engSum: number; engCount: number; reachEng: number; reach: number; ch: Record<string, number>; mt: Record<string, number> };
  const by = new Map<string, Acc>();
  const needle = lower(clientName || "");
  for (const p of posts || []) {
    // Ads are not posts (an older feed stored Sprout's ad rows): the rule every report count follows.
    if (!isPublishedReportPost(p)) continue;
    const name = String(p.companyName || p.companyId || "Unknown");
    let c = by.get(name);
    if (!c) {
      // Compared whole, not by substring in both directions. "Reyes Law"
      // inside "Reyes Law Group", and any company whose name contains the
      // client's, used to come back as the client itself, which moves a
      // competitor's posts into the client's own row.
      const isClient = !!needle && sameCompany(name, needle);
      c = { name, is_client: isClient, post_count: 0, cadence_per_week: 0, engagement_avg: 0, engagement_rate_avg: null, channel_mix: [], media_type_mix: [], engSum: 0, engCount: 0, reachEng: 0, reach: 0, ch: {}, mt: {} };
      by.set(name, c);
    }
    c.post_count += 1;
    const optional = (v: unknown) => (v == null || v === "" ? null : num(v));
    const engagement = optional(p.engagementTotal);
    if (engagement !== null) {
      c.engSum += engagement;
      c.engCount += 1;
      const reach = postReach({ channel: p.channel, views: optional(p.views ?? p.tiktokViews ?? p.youtubeViews), actual_impressions: optional(p.ownedImpressions), est_impressions: optional(p.estimatedImpressions) });
      if (reach) { c.reach += reach.value; c.reachEng += engagement; }
    }
    const ch = lower(String(p.channel || "unknown"));
    c.ch[ch] = (c.ch[ch] || 0) + 1;
    const mt = lower(String(p.type || "unknown"));
    c.mt[mt] = (c.mt[mt] || 0) + 1;
  }
  const span = Math.max(1, days);
  const toMix = (o: Record<string, number>) => Object.entries(o).map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
  return Array.from(by.values()).map((c) => ({
    name: c.name,
    is_client: c.is_client,
    post_count: c.post_count,
    cadence_per_week: Math.round((c.post_count / span) * 7 * 10) / 10,
    engagement_avg: c.engCount ? c.engSum / c.engCount : 0,
    engagement_rate_avg: engagementRate(c.reachEng, c.reach),
    channel_mix: toMix(c.ch),
    media_type_mix: toMix(c.mt),
  }));
}

/** The companies of a competitive report, on the shared stats shape. */
export function companiesFromReport(rd: any): CompanyStats[] {
  rd = normalizedCompetitiveMetrics(rd || {});
  const rate_basis = basisOf(rd);
  const list: any[] = Array.isArray(rd?.aggregates?.companies) ? rd.aggregates.companies : [];
  return list.map((c) => ({
    name: String(c.name || c.company_id || "Unknown"),
    is_client: !!c.is_client,
    post_count: num(c.post_count),
    cadence_per_week: num(c.cadence_per_week),
    engagement_avg: num(c.engagement_avg),
    engagement_rate_avg: typeof c.engagement_rate_avg === "number" && Number.isFinite(c.engagement_rate_avg) ? c.engagement_rate_avg : null,
    channel_mix: Array.isArray(c.channel_mix) ? c.channel_mix : [],
    media_type_mix: Array.isArray(c.media_type_mix) ? c.media_type_mix : [],
    rate_basis,
  }));
}

type ReportLike = { report_data?: any; date_range_start?: string | null; date_range_end?: string | null };

export function reportPeriod(r: ReportLike | null | undefined): Period | null {
  const p = r?.report_data?.period;
  const start = p?.start || r?.date_range_start;
  const end = p?.end || r?.date_range_end;
  return start && end ? { start: String(start), end: String(end) } : null;
}

/** Days in a period, both ends counted. */
const periodDays = (p: Period) => Math.round((Date.parse(p.end) - Date.parse(p.start)) / DAY) + 1;

/**
 * The report on the same landscape whose period ends latest before this one, of a similar length (the shorter at
 * least three quarters of the longer). Ordered by period, not by creation date, so a month filled in later still
 * serves as the baseline for the month after it. QA 26 Nov 2026: ordered by start alone, Bader Law's October was
 * compared with a one-week test report (10 to 16 Sep) instead of September, and showed -99.5% impressions.
 */
export function pickComparableReport<T extends ReportLike>(current: T, candidates: T[]): T | null {
  const landscape = String(current?.report_data?.landscape?.id ?? "");
  const cur = reportPeriod(current);
  if (!cur) return null;
  const similar = (p: Period) => {
    const a = periodDays(p), b = periodDays(cur);
    return Math.min(a, b) / Math.max(a, b) >= 0.75;
  };
  const ordered = candidates
    .map((c) => ({ c, p: reportPeriod(c) }))
    .filter((x) => x.p && String(x.c?.report_data?.landscape?.id ?? "") === landscape
      && sameSourceCoverage(x.c.report_data, current.report_data)
      // A held report (its figures failed the checks) was never shared: it is
      // no baseline (QA 2 Dec 2026, K1-01: a held month of zeros made every
      // company "post 100% more often").
      && competitiveReportQuality(x.c.report_data).ready)
    .sort((a, b) => Date.parse(b.p!.end) - Date.parse(a.p!.end) || Date.parse(b.p!.start) - Date.parse(a.p!.start));
  for (const { c, p } of ordered) if (comparablePeriods(p, cur) && similar(p!)) return c;
  return null;
}

function mix(entries: MixEntry[] | undefined, norm: (k: string) => string = lower): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries || []) {
    const k = norm(String(e.key));
    if (!k) continue;
    out[k] = (out[k] || 0) + num(e.count);
  }
  return out;
}

/** The movements between two periods worth telling the reader about. */
export function diffCompanies(prev: CompanyStats[], curr: CompanyStats[], max = 9): Change[] {
  const prevBy = new Map(prev.map((c) => [lower(c.name), c]));
  const out: Change[] = [];
  for (const c of curr) {
    const p = prevBy.get(lower(c.name));
    // Matched by the stored name above; shown by the readable one.
    const who = displayCompanyName(c.name) || c.name;
    const mine = c.is_client;
    if (!p) {
      if (c.post_count > 0) {
        out.push({ company: who, is_client: mine, kind: "new_company", headline: `New posts observed from ${who}`, detail: `${c.post_count} post${c.post_count === 1 ? "" : "s"} in this snapshot; no posts from this company in the previous snapshot.`, magnitude: 0.5, direction: "flat", tone: "neutral" });
      }
      continue;
    }
    if (p.post_count >= 3 && c.post_count === 0) {
      out.push({ company: who, is_client: mine, kind: "quiet", headline: `${who} went quiet`, detail: `No posts this period after ${p.post_count} in the previous one.`, magnitude: 1, direction: "down", tone: mine ? "bad" : "neutral" });
      continue;
    }
    if (p.post_count + c.post_count >= 4) {
      const a = p.cadence_per_week, b = c.cadence_per_week;
      const rel = a > 0 ? (b - a) / a : b > 0 ? 1 : 0;
      if (Math.abs(b - a) >= 1 && Math.abs(rel) >= 0.3) {
        const up = b > a;
        // From no posts at all there is no percentage: any start would read "100% more often" (K1-02).
        const headline = a === 0 ? `${who} started posting`
          : up && b / a >= 1.5 ? `${who} posts ${(b / a).toFixed(1)}× as often` : `${who} posts ${pctText(rel)} ${up ? "more" : "less"} often`;
        const detail = a === 0 ? `${b.toFixed(1)} posts a week, after none in the previous period.` : `${b.toFixed(1)} posts a week, ${up ? "up" : "down"} from ${a.toFixed(1)} in the previous period.`;
        out.push({ company: who, is_client: mine, kind: "cadence", headline, detail, magnitude: Math.abs(rel), direction: up ? "up" : "down", tone: "neutral" });
      }
    }
    if (p.post_count >= 3 && c.post_count >= 3) {
      const a = p.engagement_rate_avg ?? 0, b = c.engagement_rate_avg ?? 0;
      const rated = p.engagement_rate_avg != null && c.engagement_rate_avg != null;
      const rel = rated && a > 0 ? (b - a) / a : 0;
      // A followers-basis rate is per follower, so its smallest change worth a note is ten times smaller.
      const followers = c.rate_basis === "followers";
      if (rated && Math.abs(rel) >= 0.3 && Math.abs(b - a) >= (followers ? 0.0003 : 0.003)) {
        const up = b > a;
        const shown = (v: number) => (followers ? formatRate(v, "followers") : rateText(v));
        out.push({ company: who, is_client: mine, kind: "engagement_rate", headline: followers ? `${who}'s engagements per post ${up ? "rose" : "fell"} to ${shown(b)}` : `${who}'s engagement rate on likes, comments and shares ${up ? "rose" : "fell"} to ${rateText(b)}`, detail: `From ${shown(a)} in the previous period, across ${c.post_count} posts.`, magnitude: Math.abs(rel), direction: up ? "up" : "down", tone: mine ? (up ? "good" : "bad") : "neutral" });
      } else {
        const ea = p.engagement_avg, eb = c.engagement_avg;
        const erel = ea > 0 ? (eb - ea) / ea : 0;
        if (Math.abs(erel) >= 0.4 && Math.abs(eb - ea) >= 5) {
          const up = eb > ea;
          out.push({ company: who, is_client: mine, kind: "engagement", headline: `${who}'s engagement per post ${up ? "rose" : "fell"} ${pctText(erel)}`, detail: `${perPost(eb)} per post, from ${perPost(ea)} in the previous period.`, magnitude: Math.abs(erel), direction: up ? "up" : "down", tone: mine ? (up ? "good" : "bad") : "neutral" });
        }
      }
    }
    const pc = mix(p.channel_mix, (k) => normalizePlatform(k) || lower(k));
    const cc = mix(c.channel_mix, (k) => normalizePlatform(k) || lower(k));
    if (p.post_count >= 3) {
      for (const [ch, n] of Object.entries(cc)) {
        if (n >= 2 && !pc[ch]) out.push({ company: who, is_client: mine, kind: "channel_new", headline: `${who} moved onto ${platformLabel(ch)}`, detail: `${n} posts there this period, none in the previous one.`, magnitude: 0.6 + Math.min(0.4, n / 20), direction: "up", tone: "neutral" });
      }
    }
    if (c.post_count >= 3) {
      for (const [ch, n] of Object.entries(pc)) {
        if (n >= 2 && !cc[ch]) out.push({ company: who, is_client: mine, kind: "channel_dropped", headline: `${who} left ${platformLabel(ch)}`, detail: `No posts there this period after ${n} in the previous one.`, magnitude: 0.6 + Math.min(0.4, n / 20), direction: "down", tone: "neutral" });
      }
    }
    if (p.post_count >= 5 && c.post_count >= 5) {
      const pm = mix(p.media_type_mix), cm = mix(c.media_type_mix);
      let best: { k: string; d: number; a: number; b: number } | null = null;
      for (const k of new Set([...Object.keys(pm), ...Object.keys(cm)])) {
        if (k === "unknown") continue;
        const a = (pm[k] || 0) / p.post_count, b = (cm[k] || 0) / c.post_count;
        if (Math.abs(b - a) >= 0.2 && (!best || Math.abs(b - a) > Math.abs(best.d))) best = { k, d: b - a, a, b };
      }
      if (best) {
        const label = FORMAT_LABEL[best.k] || best.k;
        const up = best.d > 0;
        out.push({ company: who, is_client: mine, kind: "format", headline: `${who} shifted ${up ? "toward" : "away from"} ${label}`, detail: `${label[0].toUpperCase()}${label.slice(1)} is ${Math.round(best.b * 100)}% of posts, ${up ? "up" : "down"} from ${Math.round(best.a * 100)}%.`, magnitude: Math.abs(best.d), direction: up ? "up" : "down", tone: "neutral" });
      }
    }
  }
  return out.sort((x, y) => Number(y.is_client) - Number(x.is_client) || y.magnitude - x.magnitude).slice(0, max);
}
