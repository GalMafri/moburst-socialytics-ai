// Stored report text that quotes a figure the report no longer shows.
//
// A report's text is written once, by a model, from the figures of the day.
// When a figure's definition changes (the engagement rate per impression on
// 19 Oct 2026, the client's figures from Sprout and one count of engagements
// on 20 Oct), the page shows the new figures while the text keeps quoting
// the old ones: Bader Law's competitive report said "Engagement rate per post
// at 28.6% is inflated by small-follower TikTok", LegaBot's said 153.39%.
//
// staleReportText finds the sentences that quote such a figure, by comparing
// every number the text quotes as a rate, a share or a count with two lists
// of figures, worked out by the same harvest:
//   stored  what the report held when it was written (and what the model saw)
//   shown   what the report shows now: a competitive report through the
//           screens' normalization (Sprout's comparable figures for the
//           client, RivalIQ's for competitors); a monthly report its own
//           Sprout figures as stored, with the competitive report beside it
// A number is stale when it is one of the stored figures of its kind and
// none of the shown ones, at the precision the text wrote it; in a sentence
// about one company (or platform), of that company's figures only. A target ("aim
// for 0.8%+") is never a quoted figure. Only those sentences are sent to the
// model (correctionPrompt), which may change only their numbers and the
// claims that rest on them; checkCorrection refuses an answer that adds a
// number the report does not show, and applyCorrections puts the sentences
// back in place, every other word of the report untouched.

import { normalizedCompetitiveMetrics } from "../competitive/reportMetrics.ts";
import { sourceCompetitiveSummary, withCompetitiveEvidenceLimits } from "../competitive/reportEvidence.ts";
import { SPROUT_RATE_LABEL } from "./rateNames.ts";
import { sproutEngagementRate, sproutEngagements, sproutImpressions } from "./socialFigures.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export type ReportKind = "competitive" | "social";
/** "change": the count by which a figure changed, as a summary line writes it after the percent ("↓ 13817% (+829)"). */
export type FigureKind = "percent" | "per_thousand" | "posts" | "cadence" | "audience" | "engagement" | "impressions" | "change";
/** A rate also says whose it is and on which network ("all" for one across networks), so two set side by side can be told apart. */
/** trend: which way a change went (1 up, -1 down); a change is kept by its size, its direction beside it. */
export type Figure = { key: string; label: string; kind: FigureKind; value: number; company?: string; network?: string; client?: boolean; trend?: 1 | -1 };
type About = { company?: string; network?: string; client?: boolean; trend?: 1 | -1 };
const trendOf = (n: number | null) => (n == null || n === 0 ? undefined : n > 0 ? 1 as const : -1 as const);
/** The network a rate across networks stands for: the one network that feeds it, or "all". */
const acrossNetworks = (networks: unknown) => (Array.isArray(networks) && networks.length === 1 ? networkKey(networks[0]) : "all");
const networkKey = (n: unknown) => { const k = String(n ?? "").toLowerCase(); return k === "x" ? "twitter" : k; };

const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const PLATFORM: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn", twitter: "X", x: "X", all: "all platforms" };
const platformName = (key: string) => PLATFORM[String(key).toLowerCase()] || String(key);

// ── Figures ──────────────────────────────────────────────────────────────

class Harvest {
  figures: Figure[] = [];
  add(key: string, label: string, kind: FigureKind, value: unknown, scale = 1, about?: About) {
    if (!valid(value)) return;
    this.figures.push({ key, label, kind, value: value * scale, ...about });
  }
  both(key: string, label: string, kind: FigureKind, v: Any, scale = 1) {
    this.add(`${key}|current`, label, kind, v?.current, scale);
    this.add(`${key}|previous`, `${label}, previous period`, kind, v?.previous, scale);
  }
}

const RATE = 100; // rates are fractions; the text writes them as percentages

/** "5.2 per 1,000 followers" (or views; "engagements per post" may come between): a followers-basis rate. */
const PER_THOUSAND_AFTER = /^\s?(?:engagements?\s+)?(?:a\s+post\s+|per\s+post\s+)?per\s+1,?000\s+(?:followers|views)\b/i;

/**
 * The figures of a competitive report. "stored" reads the report as it was
 * written, including the provider figures the model was given; "shown" reads
 * it through the normalization every screen uses.
 */
export function competitiveFigures(reportData: Any, mode: "stored" | "shown", prefix = ""): Figure[] {
  const h = new Harvest();
  const rd = mode === "shown" ? normalizedCompetitiveMetrics(reportData || {}) : (reportData || {});
  const companies: Any[] = Array.isArray(rd?.aggregates?.companies) ? rd.aggregates.companies : [];
  // A followers-basis report writes its rate per 1,000 followers (rateFormat.ts), never as a percent.
  const followers = rd?.aggregates?.metric_basis === "followers";
  const RK: FigureKind = followers ? "per_thousand" : "percent";
  const RS = followers ? 1000 : RATE;
  const total = companies.reduce((n, c) => n + (valid(c?.post_count) ? c.post_count : 0), 0);
  // QA 10 Dec 2026: monthly reports written before the fix were handed this rate as a bare fraction and wrote it as
  // a percent (47.8 per 1,000 followers as "4.8%"). As written, the rate also stands for that misreading, which no
  // screen shows, so a sentence quoting it is found and reworded to the rate per 1,000 followers.
  const clients = new Set(companies.filter((c) => c?.is_client).map((c) => String(c?.name || "")));
  const rate = (key: string, label: string, value: unknown, about: About) => {
    const who = { ...about, client: clients.has(about.company ?? "") };
    h.add(key, label, RK, value, RS, who);
    if (followers && mode === "stored") h.add(key, label, "percent", value, RATE, who);
  };
  const rates = (key: string, label: string, v: Any, about: About) => {
    rate(`${key}|current`, label, v?.current, about);
    rate(`${key}|previous`, `${label}, previous period`, v?.previous, about);
  };
  const post = (company: string, channel: string, p: Any, i: number) => {
    const id = `${prefix}${company}|${channel}|post:${p?.url || i}`;
    const label = `${prefix ? "Competitive report: " : ""}${company}, a top ${platformName(p?.channel || channel)} post`;
    h.add(`${id}|engagements`, `${label}, engagements`, "engagement", p?.engagement);
    rate(`${id}|engagement_rate`, `${label}, compared engagement rate`, p?.engagement_rate, { company, network: networkKey(p?.channel || channel) });
    h.add(`${id}|views`, `${label}, views`, "impressions", p?.views);
    h.add(`${id}|impressions`, `${label}, impressions`, "impressions", p?.actual_impressions ?? p?.est_impressions);
  };
  const bucket = (company: string, channel: string, b: Any) => {
    const key = `${prefix}${company}|${channel}`;
    const label = `${prefix ? "Competitive report: " : ""}${company}, ${platformName(channel)}`;
    h.add(`${key}|posts|current`, `${label}, posts`, "posts", b?.post_count);
    h.add(`${key}|observed_posts`, `${label}, posts in the sample`, "posts", b?.observed_post_count);
    h.add(`${key}|cadence`, `${label}, posts a week`, "cadence", b?.cadence_per_week);
    const fed = channel === "all" ? Object.entries(b?.by_channel || {}).filter(([, x]) => valid((x as Any)?.engagement_rate_avg)).map(([k]) => k) : [channel];
    rate(`${key}|engagement_rate|current`, `${label}, compared engagement rate`, b?.engagement_rate_avg, { company, network: acrossNetworks(fed) });
    h.add(`${key}|engagements_per_post`, `${label}, engagements per post`, "engagement", b?.engagement_avg);
    h.add(`${key}|impressions_per_post`, `${label}, impressions per post`, "impressions", b?.impressions_avg);
    h.add(`${key}|impressions|current`, `${label}, impressions`, "impressions", b?.impressions_total);
    h.add(`${key}|views`, `${label}, video views`, "impressions", b?.views_total);
    (Array.isArray(b?.top_posts) ? b.top_posts : []).forEach((p: Any, i: number) => post(company, channel, p, i));
  };
  // Period figures of a company or a network, from the comparison or a provider.
  const metrics = (company: string, channel: string, m: Any) => {
    if (!m || typeof m !== "object") return;
    const key = `${prefix}${company}|${channel}`;
    const label = `${prefix ? "Competitive report: " : ""}${company}, ${platformName(channel)}`;
    h.both(`${key}|posts`, `${label}, posts`, "posts", m.posts);
    h.both(`${key}|engagements`, `${label}, engagements`, "engagement", m.engagement);
    h.both(`${key}|followers`, `${label}, followers`, "audience", channel === "all" ? m.audience : m.followers);
    h.both(`${key}|impressions`, `${label}, impressions`, "impressions", channel === "all" ? (m.impressions ?? m.estimated_impressions) : m.impressions);
    if (channel === "all" && m.impressions && m.estimated_impressions) h.both(`${key}|estimated_impressions`, `${label}, estimated impressions`, "impressions", m.estimated_impressions);
    h.both(`${key}|views`, `${label}, views`, "impressions", m.views);
    const fed = channel === "all"
      ? (Array.isArray(m.engagement_rate_networks) ? m.engagement_rate_networks : Object.entries(m.by_network || {}).filter(([, x]) => valid((x as Any)?.engagement_rate?.current)).map(([k]) => k))
      : [channel];
    const about = { company, network: acrossNetworks(fed) };
    rates(`${key}|engagement_rate`, `${label}, compared engagement rate`, m.engagement_rate, about);
    // Rates stored by older workflows (per follower, averaged per post): the text may quote them.
    if (mode === "stored") {
      rates(`${key}|engagement_rate`, `${label}, compared engagement rate`, m.rate, about);
      rates(`${key}|engagement_rate`, `${label}, compared engagement rate`, m.engagement_rate_per_post, about);
    }
    for (const [network, n] of Object.entries(m.by_network || {})) metrics(company, network, n);
  };
  for (const c of companies) {
    const company = String(c?.name || "");
    bucket(company, "all", c);
    for (const [channel, b] of Object.entries(c?.by_channel || {})) bucket(company, channel === "x" ? "twitter" : channel, b);
    metrics(company, "all", c?.comparison_metrics);
    if (mode === "stored") {
      metrics(company, "all", c?.rivaliq_metrics);
      metrics(company, "all", c?.owned_metrics);
      if (c?.linkedin_metrics) h.add(`${prefix}${company}|linkedin|posts|current`, `${company}, LinkedIn, posts`, "posts", c.linkedin_metrics.posts);
    }
    if (total > 0 && valid(c?.post_count)) h.add(`${prefix}${company}|all|share_of_voice`, `${prefix ? "Competitive report: " : ""}${company}, share of voice`, "percent", c.post_count / total, RATE);
  }
  for (const d of (Array.isArray(rd?.ai_analysis?.benchmark_scorecard?.dimensions) ? rd.ai_analysis.benchmark_scorecard.dimensions : [])) {
    const kind: FigureKind | null = /audience/i.test(d?.dimension) ? "audience" : /cadence/i.test(d?.dimension) ? "cadence" : /engagement/i.test(d?.dimension) ? "engagement" : /impression/i.test(d?.dimension) ? "impressions" : null;
    if (!kind) continue;
    h.add(`${prefix}dimension|${d.dimension}|client`, `${prefix ? "Competitive report: " : ""}client ${String(d.dimension).toLowerCase()}`, kind, d.client);
    h.add(`${prefix}dimension|${d.dimension}|competitor_avg`, `${prefix ? "Competitive report: " : ""}competitor average ${String(d.dimension).toLowerCase()}`, kind, d.competitor_avg);
  }
  return h.figures;
}

/**
 * The figures of a monthly report: the client's Sprout figures as Sprout
 * reports them (socialFigures.ts), which the report shows as stored. Its own
 * figures never change under it, so a monthly report's text goes stale only
 * where it quotes the competitive report shown beside it.
 */
export function socialFigures(reportData: Any): Figure[] {
  const h = new Harvest();
  const rd = (Array.isArray(reportData) ? reportData[0] : reportData) || {};
  const sp = rd?.sprout_performance || {};
  const set = (key: string, label: string, m: Any, network = "all") => {
    if (!m || typeof m !== "object") return;
    h.add(`${key}|engagements`, `${label}, engagements`, "engagement", sproutEngagements(m));
    h.add(`${key}|impressions`, `${label}, impressions`, "impressions", sproutImpressions(m));
    h.add(`${key}|views`, `${label}, video views`, "impressions", num(m.video_views));
    h.add(`${key}|engagement_rate`, `${label}, ${SPROUT_RATE_LABEL}`, "percent", sproutEngagementRate(m), RATE, { company: "the client (Sprout)", network: networkKey(network), client: true });
  };
  const changes = (key: string, label: string, ch: Any) => {
    // Text writes a fall as "down 28%": a change is matched by its size.
    // Its count is matched the same way: "(+829)" or "(-12)".
    for (const [metric, v] of Object.entries(ch || {}) as [string, Any][]) {
      const pct = num(v?.percent);
      const count = num(v?.absolute);
      h.add(`${key}|${metric}_change`, `${label}, ${metric.replace(/_/g, " ")} change`, "percent", pct == null ? null : Math.abs(pct), 1, { trend: trendOf(pct) ?? trendOf(count) });
      h.add(`${key}|${metric}_change_count`, `${label}, ${metric.replace(/_/g, " ")} change in count`, "change", count == null ? null : Math.abs(count), 1, { trend: trendOf(count) ?? trendOf(pct) });
    }
  };
  for (const p of Array.isArray(sp.platform_breakdown) ? sp.platform_breakdown : []) {
    const net = String(p?.network || "");
    set(`${net}|current`, platformName(net), p?.current, net);
    set(`${net}|previous`, `${platformName(net)}, previous period`, p?.previous, net);
    h.add(`${net}|posts`, `${platformName(net)}, posts`, "posts", num(p?.post_count));
    h.add(`${net}|posts_previous`, `${platformName(net)}, posts, previous period`, "posts", num(p?.previous_post_count));
    changes(net, platformName(net), p?.changes);
  }
  for (const [net, m] of Object.entries(sp.platform_metrics || {}) as [string, Any][]) {
    set(`${net}|current`, platformName(net), m, net);
    h.add(`${net}|posts`, `${platformName(net)}, posts`, "posts", num(m?.post_count));
  }
  set("all|current", "All platforms", sp.overall_totals || sp.month_comparison?.current_month);
  set("all|previous", "All platforms, previous period", sp.month_comparison?.previous_month);
  changes("all", "All platforms", sp.month_comparison?.changes);
  const posts: Any[] = [...(Array.isArray(sp.top_posts) ? sp.top_posts : []), ...Object.values(sp.top_posts_by_platform || {}).flat() as Any[]];
  posts.forEach((p, i) => set(`post:${p?.url || p?.permalink || i}`, `A top ${platformName(String(p?.platform_display || p?.platform || "").toLowerCase())} post`, p, String(p?.platform_display || p?.platform || "all")));
  return h.figures;
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : Number(v);
  return Number.isFinite(n) ? n : null;
}

// ── Numbers in text ──────────────────────────────────────────────────────

export type Claim = { text: string; value: number; tolerance: number; kind: FigureKind; start: number; end: number; trend?: 1 | -1 };

// QA 10 Dec 2026: which way a sentence says a change went. "rose 12.9%", "were down 12.9%", "(-426)". A level is
// not a change ("rose to 2.3%", "from 15 to 11"), and a word that belongs to an earlier number is not this one's.
const UP_WORD = /\b(?:rose|rising|grew|growing|climbed|climbing|jumped|gained|increased|increasing|up|lifted|surged)\b/gi;
const DOWN_WORD = /\b(?:fell|falling|dropped|dropping|declined|declining|decreased|decreasing|slipped|slid|lost|down|shrank|dipped)\b/gi;
function claimTrend(text: string, start: number, kind: FigureKind): 1 | -1 | undefined {
  if (kind === "change") {
    const sign = text.slice(Math.max(0, start - 1), start);
    return sign === "+" ? 1 : sign === "-" || sign === "\u2212" ? -1 : undefined;
  }
  if (kind !== "percent") return undefined;
  const before = text.slice(Math.max(0, start - 50), start);
  const word = (trend: 1 | -1) => (m: RegExpMatchArray): { at: number; end: number; trend: 1 | -1 } => ({ at: m.index!, end: m.index! + m[0].length, trend });
  const words = [...before.matchAll(UP_WORD)].map(word(1)).concat([...before.matchAll(DOWN_WORD)].map(word(-1)))
    .sort((a, b) => b.at - a.at);
  const last = words[0];
  if (!last) return undefined;
  const gap = before.slice(last.end);
  if (/\d/.test(gap) || /\b(?:to|from|than|at)\b/i.test(gap) || gap.trim().split(/\s+/).filter(Boolean).length > 4) return undefined;
  return last.trend;
}
/** A figure the claim may be: a change with a direction is only a change that went the same way. */
const agrees = (claim: { trend?: 1 | -1 }, f: Figure) => !claim.trend || f.trend === claim.trend;
/** A figure the claim's value could be read as: a change with a direction is only ever a change. */
const sameSort = (claim: { trend?: 1 | -1 }, f: Figure) => !claim.trend || f.trend !== undefined;

/** Every number in a text, with the tolerance its written precision allows. */
export function numbersIn(text: string): Array<{ text: string; value: number; tolerance: number; start: number; end: number; percent: boolean }> {
  const out: Array<{ text: string; value: number; tolerance: number; start: number; end: number; percent: boolean }> = [];
  const re = /(?<![\w.$/:])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\s?[KkMmBb](?![a-zA-Z]))?(\s?%|\s?percent\b)?/g;
  for (const m of text.matchAll(re)) {
    const digits = m[1].replace(/,/g, "");
    const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
    const unit = (m[2] || "").trim().toLowerCase();
    const scale = unit === "k" ? 1e3 : unit === "m" ? 1e6 : unit === "b" ? 1e9 : 1;
    const value = Number(digits) * scale;
    if (!Number.isFinite(value)) continue;
    out.push({ text: m[0], value, tolerance: 0.5 * Math.pow(10, -decimals) * scale + 1e-9, start: m.index!, end: m.index! + m[0].length, percent: !!m[3] });
  }
  return out;
}

const UNIT_AFTER: Array<[FigureKind, RegExp]> = [
  ["cadence", /^[\s-]*(?:[A-Za-z]+\s*){0,2}(?:\/\s?(?:wk|week)\b|(?:a|per|each|every)\s+week\b|weekly\b)/i],
  ["posts", /^[\s-]*(?:[A-Za-z]+\s+)?(?:posts?|uploads?|videos?|reels|shorts|tiktoks)\b/i],
  ["audience", /^[\s-]*(?:[A-Za-z]+\s+)?(?:followers?|subscribers?|fans)\b/i],
  ["engagement", /^[\s-]*(?:[A-Za-z]+\s+)?(?:engagements?|interactions)\b/i],
  ["impressions", /^[\s-]*(?:[A-Za-z]+\s+)?(?:impressions?|views?)\b/i],
];
const TARGET_BEFORE = /\b(?:target(?:ing)?|aim(?:ing)?(?:\s+for)?|goal|get\s+to|toward|towards|hit|reach\s+for|at\s+least)\s*(?:of\s+|an?\s+|the\s+)?(?:[a-z]+\s+){0,3}$/i;

/** A signed count in brackets right after a percent: the count of a change ("↓ 13817% (+829)"). */
const CHANGE_COUNT_BEFORE = /%\s*\(\s*[+\-\u2212]$/;

/**
 * The numbers a text quotes as a figure: a percentage (a rate, a share or a
 * change), the count of a change written after its percent, or a count of
 * posts, followers, engagements or impressions and views, or posts a week. A
 * target is not a quoted figure.
 */
export function quotedFigures(text: string): Claim[] {
  const claims: Claim[] = [];
  for (const n of numbersIn(text)) {
    const after = text.slice(n.end, n.end + 40);
    if (/^\s?\+/.test(after)) continue;
    if (TARGET_BEFORE.test(text.slice(Math.max(0, n.start - 40), n.start))) continue;
    // The "1,000" of "per 1,000 followers" is the rate's unit, not a figure.
    if (n.value === 1000 && /\bper\s+$/i.test(text.slice(Math.max(0, n.start - 10), n.start))) continue;
    const changeCount = !n.percent && CHANGE_COUNT_BEFORE.test(text.slice(Math.max(0, n.start - 12), n.start)) && /^\s*\)/.test(after);
    const kind: FigureKind | undefined = n.percent ? "percent" : PER_THOUSAND_AFTER.test(text.slice(n.end, n.end + 70)) ? "per_thousand" : changeCount ? "change" : UNIT_AFTER.find(([, re]) => re.test(after))?.[0];
    if (!kind) continue;
    claims.push({ text: n.text, value: n.value, tolerance: n.tolerance, kind, start: n.start, end: n.end, trend: claimTrend(text, n.start, kind) });
  }
  return claims;
}

const matches = (claim: { value: number; tolerance: number }, f: Figure) => Math.abs(f.value - claim.value) <= claim.tolerance;

/** "48 per 1,000" (followers, views, or the unit left unsaid): a followers-basis rate. */
const PER_THOUSAND_UNIT = /^\s?(?:engagements?\s+)?(?:a\s+post\s+|per\s+post\s+)?per\s+1,?000\b(?!\s+impressions)/i;

/** A move written as a percent ("rose 8.8%", "down 12%", "by 5%"): a change, never a rate. */
const CHANGE_BEFORE = /\b(?:rose|rising|fell|falling|grew|growing|dropped|dropping|declined|increased|decreased|climbed|jumped|slipped|slid|gained|lost|up|down|by|plus|minus)\s+(?:only\s+|just\s+|about\s+|nearly\s+|almost\s+)?$/i;
/** A percent is a rate only where the sentence calls it one, close by, and it is not a change. */
function percentIsRate(text: string, start: number, end: number): boolean {
  if (CHANGE_BEFORE.test(text.slice(Math.max(0, start - 30), start))) return false;
  return /\brates?\b/i.test(text.slice(Math.max(0, start - 50), Math.min(text.length, end + 30)));
}

export type MixedRates = { texts: [string, string]; a: Figure; b: Figure };
export const describeMixed = (m: MixedRates) => `${m.a.company} on ${platformName(m.a.network!)} against ${m.b.company} on ${platformName(m.b.network!)}`;

/**
 * Two companies' rates from different networks set side by side in one
 * sentence ("48 per 1,000 against Wysa's 1.0 per 1,000", Instagram against
 * LinkedIn), or null. A rate is placed by the figures it matches on one
 * network; one that could be either company's, or on a shared network, is
 * never counted as mixed.
 */
export function mixedNetworks(text: string, figures: Figure[]): MixedRates | null {
  // A number is a rate of a company the sentence names, or of the client (often "the firm", "this page").
  const named = [...new Set(figures.map((f) => f.company).filter((c): c is string => !!c && !figures.some((g) => g.company === c && g.client)))]
    .filter((c) => c.length >= 3 && text.toLowerCase().includes(c.toLowerCase()));
  const whose = (f: Figure) => !named.length || f.client || named.includes(f.company!);
  const claims: Array<{ text: string; hits: Figure[] }> = [];
  for (const n of numbersIn(text)) {
    if (n.value === 1000 && /\bper\s+$/i.test(text.slice(Math.max(0, n.start - 10), n.start))) continue;
    const perThousand = PER_THOUSAND_UNIT.test(text.slice(n.end, n.end + 60));
    if (!perThousand && !(n.percent && percentIsRate(text, n.start, n.end))) continue;
    const kind: FigureKind = perThousand ? "per_thousand" : "percent";
    const hits = figures.filter((f) => f.kind === kind && f.company && f.network && whose(f) && matches(n, f));
    if (hits.length) claims.push({ text: n.text, hits });
  }
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const [a, b] = [claims[i], claims[j]];
      if (b.hits.some((f) => a.hits.some((g) => g.company === f.company))) continue;
      if (b.hits.some((f) => a.hits.some((g) => g.network === f.network))) continue;
      return { texts: [a.text, b.text], a: a.hits[0], b: b.hits[0] };
    }
  }
  return null;
}
/** Whose figure it is: the company (or, in a monthly report, the platform or post) a figure belongs to. */
const subjectOf = (key: string) => (key.startsWith("competitive|") ? key.split("|").slice(0, 2).join("|") : key.split("|")[0]);

// ── Stale sentences ──────────────────────────────────────────────────────

export type StaleNumber = { text: string; kind: FigureKind; was: Figure[]; now: Figure[] };
/** `mixes`: the sentence sets two companies' rates from different networks side by side (describeMixed). */
export type StaleSentence = { id: string; path: Array<string | number>; field: string; sentence: string; numbers: StaleNumber[]; mixes?: string };

/**
 * The sentences of a text, each an exact substring of it. A decimal point
 * ("0.5%") or an abbreviation ("e.g.") does not end a sentence.
 */
export function sentences(text: string): Array<{ text: string; start: number }> {
  const out: Array<{ text: string; start: number }> = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?](?=\s+["\u201c'(#@]?[A-Z0-9])|\n+/g)) {
    const end = m.index! + m[0].length;
    if (/\b(?:e\.g|i\.e|vs|approx|incl|etc)\.$/i.test(text.slice(Math.max(0, end - 7), end))) continue;
    if (text.slice(start, end).trim()) out.push({ text: text.slice(start, end), start });
    start = end;
  }
  if (text.slice(start).trim()) out.push({ text: text.slice(start), start });
  return out;
}

/** The text fields of a report's analysis a reader sees, with their paths. */
function textFields(ai: Any, skip: (path: Array<string | number>) => boolean): Array<{ path: Array<string | number>; text: string }> {
  const out: Array<{ path: Array<string | number>; text: string }> = [];
  const walk = (v: Any, path: Array<string | number>) => {
    if (skip(path)) return;
    if (typeof v === "string") {
      if (/\d/.test(v) && !/^https?:\/\//.test(v)) out.push({ path, text: v });
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, [...path, i]));
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
  };
  walk(ai, []);
  return out;
}

const NOT_PROSE = new Set(["url", "urls", "example_post_urls", "platform", "competitor", "name", "is_client", "post_url", "permalink", "link", "image", "content_calendar", "posts", "hashtags"]);

const nameKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "").replace(/com$/, "");

/**
 * The company (or, in a monthly report, the platform) a text field is about:
 * the first item on its path whose name, competitor or platform is one the
 * figures belong to ("Reyes Law" is reyeslaw.com). Null when none is.
 */
function subjectAt(ai: Any, path: Array<string | number>, subjects: string[]): string | null {
  const keys = subjects.map((s) => ({ s, k: nameKey(s.replace(/^competitive\|/, "")) })).filter((x) => x.k.length >= 3);
  let node = ai;
  for (const step of path) {
    node = node?.[step];
    if (typeof step !== "number" || !node || typeof node !== "object") continue;
    for (const name of [node.name, node.competitor, node.platform]) {
      const k = nameKey(name);
      if (k.length < 3) continue;
      const hit = keys.find((x) => x.k === k) || keys.find((x) => x.k.startsWith(k) || k.startsWith(x.k));
      if (hit) return hit.s;
    }
  }
  return null;
}

/** A readable name for where a sentence sits, for the model and the audit record. */
function fieldName(ai: Any, path: Array<string | number>): string {
  const parts: string[] = [];
  let node = ai;
  for (const step of path) {
    if (typeof step === "number") {
      const item = node?.[step];
      const who = item?.name || item?.competitor || item?.platform || item?.gap;
      if (who) parts.push(String(who));
    } else parts.push(step.replace(/_/g, " "));
    node = node?.[step];
  }
  return parts.join(" / ");
}

/**
 * The sentences of a report's text that quote a figure the report no longer
 * shows. `stored` and `shown` are the report's figures as written and as
 * shown now (competitiveFigures or socialFigures, plus those of the
 * competitive report a monthly report shows beside it). A report's
 * competitive executive summary is written from the shown figures whenever
 * the report is read (reportEvidence.ts), so it is never one of them.
 */
export function staleReportText(kind: ReportKind, reportData: Any, stored: Figure[], shown: Figure[]): StaleSentence[] {
  const raw = Array.isArray(reportData) ? reportData[0] : reportData;
  const ai = raw?.ai_analysis;
  if (!ai || typeof ai !== "object") return [];
  const regenerated = kind === "competitive" && !!sourceCompetitiveSummary(withCompetitiveEvidenceLimits(normalizedCompetitiveMetrics(raw)));
  const skip = (path: Array<string | number>) => path.some((p) => typeof p === "string" && NOT_PROSE.has(p))
    || (regenerated && path[0] === "executive_summary");
  const out: StaleSentence[] = [];
  const subjects = [...new Set([...stored, ...shown].map((f) => subjectOf(f.key)))];
  for (const field of textFields(ai, skip)) {
    const subject = subjectAt(ai, field.path, subjects);
    for (const s of sentences(field.text)) {
      const numbers: StaleNumber[] = [];
      for (const claim of quotedFigures(s.text)) {
        // A sentence about one company (or platform) quotes that company's figures; otherwise any.
        const own = (f: Figure) => !subject || subjectOf(f.key) === subject;
        const was = stored.filter((f) => f.kind === claim.kind && own(f) && sameSort(claim, f) && matches(claim, f));
        // A change written the wrong way round is stale whatever the text was written from: after a repair its
        // figure is not one of those (Bader Law, 10 Dec 2026: "rose 12.9%" where the repaired figure fell 12.9%).
        const flipped = claim.trend ? shown.filter((f) => f.kind === claim.kind && own(f) && sameSort(claim, f) && !agrees(claim, f) && matches(claim, f)) : [];
        if (!was.length && !flipped.length) continue;
        if (shown.some((f) => f.kind === claim.kind && own(f) && sameSort(claim, f) && agrees(claim, f) && matches(claim, f))) continue;
        const keys = new Set([...was, ...flipped].map((f) => f.key));
        numbers.push({ text: claim.text, kind: claim.kind, was, now: shown.filter((f) => keys.has(f.key)) });
      }
      // Rates from different networks set side by side: right numbers, a comparison that does not hold.
      const mixed = mixedNetworks(s.text, [...stored, ...shown]);
      if (mixed) {
        for (const text of mixed.texts) {
          if (numbers.some((n) => n.text === text)) continue;
          const claim = numbersIn(text)[0];
          const hits = [...stored, ...shown].filter((f) => (f.kind === "per_thousand" || f.kind === "percent") && f.network && matches(claim, f));
          numbers.push({ text, kind: hits[0].kind, was: hits.filter((f) => stored.includes(f)), now: hits.filter((f) => shown.includes(f)) });
        }
      }
      if (numbers.length) out.push({ id: `s${out.length + 1}`, path: field.path, field: fieldName(ai, field.path), sentence: s.text.trim(), numbers, ...(mixed ? { mixes: describeMixed(mixed) } : {}) });
    }
  }
  return out;
}

// ── The model's correction ───────────────────────────────────────────────

const display = (f: Figure) => {
  // A whole number is written whole ("0%", not "0.00%", which the model copies).
  // A change says which way it went ("fell 12.9%"); trailing zeros are dropped ("7.3%", not "7.30%", which the model copies).
  if (f.kind === "percent") return `${f.trend ? (f.trend > 0 ? "rose " : "fell ") : ""}${Number.isInteger(f.value) ? f.value : f.value < 10 ? +f.value.toFixed(2) : f.value < 100 ? +f.value.toFixed(1) : Math.round(f.value)}%`;
  if (f.kind === "change" && f.trend) return `${f.trend > 0 ? "+" : "-"}${Math.round(f.value).toLocaleString("en-US")}`;
  if (f.kind === "per_thousand") return `${f.value < 10 ? f.value.toFixed(1) : Math.round(f.value)} per 1,000`;
  if (f.kind === "cadence") return `${Math.round(f.value * 10) / 10} a week`;
  return Math.round(f.value).toLocaleString("en-US");
};

/** The figures the report shows that a correction may use: those of the flagged numbers, then the period figures. */
const listLine = (f: Figure) => `${f.label}: ${display(f)}`;

/**
 * The figures a correction may use, each with the id the model names it by
 * ("f3"): those of the flagged numbers first, then the period figures. The
 * same list is built for the prompt and for the check of the answer.
 */
export function figureIds(stale: StaleSentence[], shown: Figure[]): Array<{ id: string; figure: Figure }> {
  const seen = new Set<string>();
  const out: Array<{ id: string; figure: Figure }> = [];
  const add = (f: Figure) => {
    const line = listLine(f);
    if (!seen.has(line)) { seen.add(line); out.push({ id: `f${out.length + 1}`, figure: f }); }
  };
  for (const s of stale) for (const n of s.numbers ?? []) n.now.forEach(add);
  // A sentence that sets rates from different networks side by side gets both companies' rates on every network,
  // so it can be written on one network (Twos, 10 Dec 2026: its LinkedIn rate fell past the end of the list).
  for (const s of stale) {
    if (!s.mixes) continue;
    const companies = new Set((s.numbers ?? []).flatMap((n) => [...n.now, ...n.was]).map((f) => f.company).filter(Boolean));
    shown.filter((f) => (f.kind === "per_thousand" || f.kind === "percent") && f.network && companies.has(f.company)).forEach(add);
  }
  // A change is listed when a flagged number is one (above); otherwise the period's levels.
  const period = shown.filter((f) => !f.key.includes("|post:") && !f.key.includes("previous") && !f.key.endsWith("_change"));
  period.filter((f) => f.key.includes("|all|") || f.key.startsWith("all|") || f.key.startsWith("dimension|")).forEach(add);
  period.forEach(add);
  return out.slice(0, 140);
}

export const CORRECTION_SYSTEM = [
  "You correct the numbers in sentences of a social media report.",
  "The report's figures were counted again under the product's current definitions, and these sentences still quote the old figures.",
  "For each sentence: change the numbers that quote the report's figures to the figures the report shows now, and change only the words whose claim depends on those numbers (for example \"inflated by\", \"higher than\", \"the highest\", \"up\", \"down\").",
  "Keep every other word, the word order and the punctuation exactly as written. Keep a number that is a target or a recommendation.",
  "Where a sentence names how a rate was worked out (\"per post\", \"per follower\"), name it as the figure list does instead.",
  "Use only the figures listed. Do not add a number, a comparison, a cause or any claim that is not already in the sentence or the list.",
  "If a claim no longer holds and the list has no figure for it, drop just that clause and keep the rest of the sentence.",
  "Compare rates only on the same network: where a sentence sets one company's figure on one network against another's on a different network, drop that comparison.",
  "Write numbers the way the sentence already does (1.08%, 12.6 a week, 683K). American English. Never add an em dash or an en dash.",
  'Return only JSON: {"sentences":[{"id":"s1","text":"...","figures":[{"number":"12.9%","figure":"f3"}]}]} with one entry for every sentence id you were given.',
  'In "figures", name every number you write that quotes a figure, with the id of that figure in the list. A number you keep exactly as the sentence wrote it, and that was not flagged, needs no id.',
].join("\n");

/** The one message the model gets for a report. */
export function correctionPrompt(context: { client: string; kind: ReportKind; period?: string | null; refused?: string | null }, stale: StaleSentence[], shown: Figure[]): string {
  const ids = figureIds(stale, shown);
  const idOf = (f: Figure) => ids.find((x) => listLine(x.figure) === listLine(f))?.id;
  const lines = [
    `Report: ${context.kind === "competitive" ? "competitive analysis" : "monthly social report"} for ${context.client}${context.period ? `, ${context.period}` : ""}.`,
    `Comparisons with competitors count the same actions for every company: likes, comments and shares (not on Instagram or YouTube), divided by impressions, with views on TikTok and YouTube. That is the engagement rate compared on likes, comments and shares. The client's comparison figures come from its Sprout posts with ads left out; competitors' from their public posts. The client's own monthly figures are the organic figures of the posts it published in the period, ads left out, and the ${SPROUT_RATE_LABEL.toLowerCase()} is Sprout's engagements over Sprout's impressions.`,
    "",
    "Figures the report shows now:",
    ...ids.map(({ id, figure }) => `- ${id} ${listLine(figure)}`),
    "",
    "Sentences to correct:",
  ];
  for (const s of stale) {
    lines.push(`${s.id} (${s.field}): ${s.sentence}`);
    for (const n of s.numbers) {
      const was = [...new Set((n.was.length ? n.was : n.now).map((f) => f.label))].slice(0, 3).join("; ");
      const now = n.now.length ? [...new Set(n.now.map((f) => `${idOf(f) ?? ""} ${f.label} ${display(f)}`.trim()))].slice(0, 3).join("; ") : "no figure for this now: drop the clause that quotes it";
      lines.push(`  "${n.text}" was ${was}. Now: ${now}.`);
    }
    if (s.mixes) lines.push(`  It sets ${s.mixes}: rates on different networks cannot be compared. Drop that comparison and keep the rest of the sentence.`);
  }
  // A retry says why the last answer was refused (checkCorrection), so the same answer is not given again.
  if (context.refused) lines.push("", `Your last answer was refused: ${context.refused} Answer again without that.`);
  return lines.join("\n");
}

/** A number of a corrected sentence and the id of the figure it quotes (figureIds). */
export type Cite = { number: string; figure: string };
/** The model's sentences by id, with the figures each one's numbers quote. */
export type Answer = Map<string, string> & { cites?: Map<string, Cite[]> };

/** The model's sentences by id, or null when the answer cannot be read. */
export function parseCorrection(text: string): Answer | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(parsed?.sentences)) return null;
    const out: Answer = Object.assign(new Map<string, string>(), { cites: new Map<string, Cite[]>() });
    for (const s of parsed.sentences) {
      if (typeof s?.id !== "string" || typeof s?.text !== "string") continue;
      out.set(s.id, s.text.trim());
      const cites = (Array.isArray(s.figures) ? s.figures : []).filter((c: Any) => typeof c?.number === "string" && typeof c?.figure === "string");
      out.cites!.set(s.id, cites.map((c: Any) => ({ number: c.number, figure: c.figure })));
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * British spellings, by word family and ending: -our words with their
 * suffixes ("behaviour", "behavioural"), -ise/-yse verbs with theirs
 * ("organisation", "organisational", "recognisable", "analysed"), -re words
 * and the few spelled differently. Text the reports write is American English.
 * Plain endings such as "rise", "promise" or "exercise" are not matched, and
 * neither is "analyses", the plural of "analysis".
 */
const OUR_ROOTS = "behaviour|colour|favour|flavour|honour|humour|labour|neighbour|rumour|harbour|endeavour|vapour|savour|armour|odour|rigour|vigour|splendour|parlour|saviour".split("|");
const OUR_ENDINGS = "s|ed|ing|ful|fully|less|ist|ists|al|ally|ite|ites|able|ably|er|ers|hood|hoods".split("|");
/** Prefixes the -our, -ise and -yse families take ("unfavourable", "reorganise", "misbehaviour", "underutilised"). */
const PREFIXES = "un|re|dis|mis|de|over|under".split("|");
const ISE_ROOTS = "conceptualis|galvanis|publicis|scrutinis|humanis|dramatis|sympathis|empathis|hypothesis|patronis|amortis|vandalis|colonis|hypnotis|marginalis|ostracis|plagiaris|pressuris|scandalis|sterilis|stigmatis|symbolis|terroris|theoris|tokenis|trivialis|urbanis|organis|optimis|personalis|prioritis|recognis|realis|specialis|maximis|minimis|summaris|customis|utilis|emphasis|localis|categoris|standardis|capitalis|finalis|visualis|normalis|generalis|authoris|digitis|mobilis|synchronis|criticis|apologis|monetis|harmonis|familiaris|memoris|socialis|stabilis|sensitis|popularis|commercialis|modernis|centralis|itemis|characteris|materialis|formalis|legalis|civilis|globalis|industrialis|internationalis|revolutionis|rationalis|neutralis|randomis|incentivis|operationalis|contextualis|sanitis|fertilis|hospitalis|victimis|jeopardis|energis|subsidis".split("|");
const ISE_ENDINGS = "e|es|ed|ing|ation|ations|ational|able|ably|ability|er|ers".split("|");
const YSE_ROOTS = "analys|paralys|catalys|dialys|hydrolys".split("|");
const YSE_ENDINGS = "e|ed|ing|er|ers".split("|");
// Words that double the l before a suffix only in British spelling: "fuelled",
// "totalling", "modeller" (American "fueled", "totaling", "modeler"). Only
// roots whose American inflected form keeps one l belong here. "install",
// "enroll" and "fulfill" double the l in American English too ("installed"),
// so only their bare British forms are matched (WORDS below). "cancelled" is
// accepted American spelling and is not matched.
const LL_ROOTS = "fuel|level|channel|counsel|total|travel|model|label|signal|equal|dial|pencil|marvel|quarrel|tunnel|duel|jewel".split("|");
const LL_ENDINGS = "ed|ing|er|ers".split("|");
/** Single British words and their American spelling. */
const WORDS: Record<string, string> = {
  centre: "center", centres: "centers", centred: "centered", centring: "centering",
  theatre: "theater", theatres: "theaters", metre: "meter", metres: "meters", litre: "liter", litres: "liters",
  fibre: "fiber", fibres: "fibers", calibre: "caliber", lustre: "luster", sombre: "somber",
  programme: "program", programmes: "programs", judgement: "judgment", whilst: "while", amongst: "among", learnt: "learned",
  licence: "license", licences: "licenses", defence: "defense", offence: "offense", pretence: "pretense",
  cheque: "check", cheques: "checks", cosy: "cozy", tyre: "tire", tyres: "tires", mould: "mold", plough: "plow", aluminium: "aluminum",
  artefact: "artifact", artefacts: "artifacts", enquiry: "inquiry", enquiries: "inquiries", counsellor: "counselor", counsellors: "counselors",
  ageing: "aging", jewellery: "jewelry",
  practise: "practice", practises: "practices", practised: "practiced", practising: "practicing",
  sceptic: "skeptic", sceptics: "skeptics", sceptical: "skeptical", sceptically: "skeptically", scepticism: "skepticism",
  manoeuvre: "maneuver", manoeuvres: "maneuvers", manoeuvred: "maneuvered", manoeuvring: "maneuvering",
  // British forms of words American English spells with -ll.
  instal: "install", instals: "installs", instalment: "installment", instalments: "installments",
  enrol: "enroll", enrols: "enrolls", enrolment: "enrollment", enrolments: "enrollments",
  fulfil: "fulfill", fulfils: "fulfills", fulfilment: "fulfillment", fulfilments: "fulfillments",
};

/** The word families the check matches, for tests that walk every form. */
export const SPELLING_FAMILIES = {
  our: { roots: OUR_ROOTS, endings: OUR_ENDINGS },
  ise: { roots: ISE_ROOTS, endings: ISE_ENDINGS },
  yse: { roots: YSE_ROOTS, endings: YSE_ENDINGS },
  ll: { roots: LL_ROOTS, endings: LL_ENDINGS },
  words: Object.keys(WORDS),
} as const;

const alt = (xs: readonly string[]) => [...xs].sort((a, b) => b.length - a.length).join("|");
const PREFIX = `(?:${alt(PREFIXES)})?`;
const BRITISH_SOURCE = "\\b(?:"
  + `${PREFIX}(?:${alt(OUR_ROOTS)})(?:${alt(OUR_ENDINGS)})?`
  + `|${PREFIX}(?:${alt(ISE_ROOTS)})(?:${alt(ISE_ENDINGS)})`
  + `|${PREFIX}(?:${alt(YSE_ROOTS)})(?:${alt(YSE_ENDINGS)})`
  + `|(?:${alt(LL_ROOTS)})l(?:${alt(LL_ENDINGS)})`
  + `|${alt(Object.keys(WORDS))}`
  + ")\\b";
const BRITISH_SPELLING = new RegExp(BRITISH_SOURCE, "i");

/** The American spelling of one word the check matches (a prefix kept as written), in the word's own case. */
function toAmerican(word: string): string {
  const own = toAmericanBare(word);
  if (own !== word) return own;
  const prefix = PREFIXES.find((p) => word.toLowerCase().startsWith(p) && toAmericanBare(word.slice(p.length)) !== word.slice(p.length));
  return prefix ? word.slice(0, prefix.length) + toAmericanBare(word.slice(prefix.length)) : word;
}

function toAmericanBare(word: string): string {
  const w = word.toLowerCase();
  const strip = (roots: readonly string[], endings: readonly string[], optional = false) => {
    for (const r of [...roots].sort((a, b) => b.length - a.length)) {
      if (!w.startsWith(r)) continue;
      const e = w.slice(r.length);
      if (endings.includes(e) || (optional && e === "")) return { r, e };
    }
    return null;
  };
  let out = WORDS[w];
  if (!out) {
    const ll = LL_ROOTS.find((r) => w.startsWith(`${r}l`) && LL_ENDINGS.includes(w.slice(r.length + 1)));
    const our = strip(OUR_ROOTS, OUR_ENDINGS, true);
    const ise = strip(ISE_ROOTS, ISE_ENDINGS) ?? strip(YSE_ROOTS, YSE_ENDINGS);
    if (ll) out = ll + w.slice(ll.length + 1);
    else if (our) out = our.r.replace(/our$/, "or") + our.e;
    else if (ise) out = `${ise.r.slice(0, -1)}z${ise.e}`;
    else return word;
  }
  if (word.length > 1 && word === word.toUpperCase()) return out.toUpperCase();
  return /^\p{Lu}/u.test(word) ? out[0].toUpperCase() + out.slice(1) : out;
}

/** Text inside double or single quotation marks (a post or a client term quoted as written). An apostrophe inside a word does not open a quote. */
const QUOTED = /"[^"]*"|\u201c[^\u201d]*\u201d|(?<![\p{L}\p{N}])'[^'\n]*'(?![\p{L}\p{N}])|\u2018[^\u2019\n]*\u2019(?![\p{L}\p{N}])/gu;

/** A pattern for the names of companies, which may hold any word; null when there are none. */
export function namesPattern(names: Array<string | null | undefined>): RegExp | null {
  const list = [...new Set(names.map((n) => String(n ?? "").trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  return list.length ? new RegExp(list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi") : null;
}

/**
 * What a text may spell the British way without it being the model's
 * spelling: the names of companies (any words), and the phrases of the text
 * the analysis read that hold a British word (a client's own pillar "Human
 * Behaviour Insights", a trend caption "Colour Your Accessory Box"). A phrase
 * is kept by its words, lowercased, with each run of spaces as one space.
 */
export interface Exemption { names: RegExp | null; phrases: Set<string> }
/** What the spelling check is given to leave out: an Exemption, or a names pattern alone. */
export type SpellingExempt = Exemption | RegExp | null;

/** A word as the check reads it: letters and digits, joined by an apostrophe or a hyphen ("Armour's", "colour-coded"). */
const TOKEN = /[\p{L}\p{N}]+(?:['\u2019-][\p{L}\p{N}]+)*/gu;
type Token = { at: number; end: number; word: string };
const tokensOf = (t: string): Token[] => [...t.matchAll(TOKEN)].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, word: m[0] }));
const phraseKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
/** The longest phrase kept: the British word with two neighbors on each side. */
const PHRASE_TOKENS = 5;

/**
 * What an analysis may spell the British way: the names, and the phrases of
 * the text the analysis read that hold a British word. A phrase is the word
 * with up to two neighbors on each side, or the whole text when it is that
 * one word. The same word on its own in the model's text is still its
 * spelling. Null when there is nothing to leave out.
 */
export function exemptPattern(names: Array<string | null | undefined>, sources: string[]): Exemption | null {
  const own = new Set<string>();
  const only = new RegExp(`^(?:${BRITISH_SPELLING.source})$`, "i");
  // A token's own word: "Armour's" is "Armour", "colour-coded" is "colour" and "coded".
  const base = (word: string) => word.replace(/['\u2019]s$/i, "");
  const british = (word: string) => base(word).split("-").some((part) => only.test(part));
  for (const t of sources) {
    const tokens = tokensOf(t);
    if (tokens.length === 1 && british(tokens[0].word)) own.add(phraseKey(tokens[0].word));
    tokens.forEach((tok, i) => {
      if (!british(tok.word)) return;
      for (let from = Math.max(0, i - 2); from <= i; from++) {
        for (let to = i; to <= Math.min(tokens.length - 1, i + 2); to++) {
          if (to <= from) continue;
          own.add(phraseKey(t.slice(tokens[from].at, tokens[to].end)));
          // The phrase that ends on the word without its possessive ("Under Armour" from "Under Armour's").
          if (to === i) own.add(phraseKey(t.slice(tokens[from].at, tokens[to].at + base(tokens[to].word).length)));
        }
      }
    });
  }
  const nameList = [...new Set(names.map((n) => String(n ?? "").trim()).filter(Boolean))].sort((x, y) => y.length - x.length);
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const namesRe = nameList.length ? new RegExp(nameList.map(esc).join("|"), "giu") : null;
  return namesRe || own.size ? { names: namesRe, phrases: own } : null;
}

/** Where a phrase may start and end inside a token: at its edges, and at each apostrophe or hyphen in it ("colour" in "colour-coded", "Armour" in "Armour's"). */
function cuts(text: string, tok: Token): { starts: number[]; ends: number[] } {
  const starts = [tok.at];
  const ends = [tok.end];
  for (let k = tok.at; k < tok.end; k++) {
    if (/['\u2019-]/.test(text[k])) { ends.push(k); starts.push(k + 1); }
  }
  return { starts, ends };
}

/**
 * Whether the British word at `at` sits in one of the input's own phrases.
 * Each word is looked up by the phrases around it (at most five words), so
 * the cost grows with the text, not with the number of phrases.
 */
function inOwnPhrase(text: string, tokens: Token[], at: number, end: number, phrases: Set<string>): boolean {
  // The token that holds the word, by binary search over the tokens in text order.
  let lo = 0;
  let hi = tokens.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tokens[mid].at <= at) lo = mid; else hi = mid - 1;
  }
  const i = tokens[lo] && tokens[lo].at <= at && end <= tokens[lo].end ? lo : -1;
  if (i < 0) return false;
  for (let from = Math.max(0, i - (PHRASE_TOKENS - 1)); from <= i; from++) {
    for (let to = i; to <= Math.min(tokens.length - 1, from + PHRASE_TOKENS - 1); to++) {
      for (const s of cuts(text, tokens[from]).starts) {
        if (s > at) continue;
        for (const e of cuts(text, tokens[to]).ends) {
          if (e < end) continue;
          if (phrases.has(phraseKey(text.slice(s, e)))) return true;
        }
      }
    }
  }
  return false;
}

/**
 * The first British spelling in a text, or null when it is all American.
 * Company names and text inside quotation marks (a post quoted as it was
 * written) are left out.
 */
export function britishSpelling(text: string, names: SpellingExempt = null): string | null {
  return britishMatches(text, names)[0]?.word ?? null;
}

/** "Theatre" and "Centre" written as part of a name ("Majestic Theatre", "Rogers Centre") keep their own spelling. */
const NAME_WORDS = new Set(["centre", "centres", "theatre", "theatres"]);
/** Words that start a phrase without naming anything ("The Theatre"). */
const NOT_A_NAME = new Set(["the", "a", "an", "this", "that", "these", "those", "our", "your", "their", "its", "his", "her", "my", "in", "at", "on", "for", "of", "and", "or", "to", "by", "with"]);
function partOfName(text: string, at: number, word: string): boolean {
  if (!NAME_WORDS.has(word.toLowerCase()) || !/^\p{Lu}/u.test(word)) return false;
  const before = /([\p{L}\p{N}'\u2019&.-]+)\s+$/u.exec(text.slice(0, at))?.[1];
  return !!before && /^\p{Lu}/u.test(before) && !/[.!?:;]$/.test(before) && !NOT_A_NAME.has(before.toLowerCase());
}

/** Links, @handles and #hashtags: an address or a tag is written as it is, whatever its words. */
const LINKS = /\bhttps?:\/\/\S+|\bwww\.\S+|(?<![\p{L}\p{N}_])[@#][\p{L}\p{N}_]+/gu;

/** Every British spelling in a text with where it sits: quoted text, links, handles, hashtags and names left out, and the input's own phrases and a name's own Theatre or Centre. */
function britishMatches(text: string, exempt: SpellingExempt): Array<{ at: number; word: string }> {
  const blank = (m: string) => " ".repeat(m.length);
  let masked = text.replace(QUOTED, blank).replace(LINKS, blank);
  const names = exempt instanceof RegExp ? exempt : exempt?.names ?? null;
  if (names) masked = masked.replace(new RegExp(names.source, names.flags.includes("g") ? names.flags : `${names.flags}g`), blank);
  const phrases = exempt instanceof RegExp ? null : exempt?.phrases;
  let tokens: Token[] | null = null;
  const out: Array<{ at: number; word: string }> = [];
  for (const m of masked.matchAll(new RegExp(BRITISH_SOURCE, "gi"))) {
    const at = m.index ?? 0;
    if (partOfName(text, at, m[0])) continue;
    if (phrases?.size && inOwnPhrase(text, tokens ??= tokensOf(text), at, at + m[0].length, phrases)) continue;
    out.push({ at, word: m[0] });
  }
  return out;
}

/**
 * The text with every British spelling the check above flags written the
 * American way, by the word map (no model). Quoted text, names and the
 * input's own phrases (`exempt`, as for britishSpelling) stay as written, and
 * so does every other character.
 */
export function americanSpelling(text: string, exempt: SpellingExempt = null): string {
  let out = "";
  let at = 0;
  for (const m of britishMatches(text, exempt)) {
    out += text.slice(at, m.at) + toAmerican(m.word);
    at = m.at + m.word.length;
  }
  return out + text.slice(at);
}

/**
 * Why a corrected sentence cannot be used, or null when it can: it must
 * answer every sentence, stay a sentence of about the same length, add no
 * dash or British spelling, and every number in it must be one the sentence already had or one
 * the report shows now (nothing invented).
 */
export function checkCorrection(stale: StaleSentence[], answer: Answer | null, shown: Figure[]): string | null {
  if (!answer) return "The answer could not be read.";
  const byId = new Map(figureIds(stale, shown).map((x) => [x.id, x.figure]));
  for (const s of stale) {
    const text = answer.get(s.id);
    if (!text) return `No sentence came back for ${s.id}.`;
    if (text.length > s.sentence.length * 2 + 80) return `${s.id} came back much longer than it was.`;
    if (/\n/.test(text) && !/\n/.test(s.sentence)) return `${s.id} came back as more than one line.`;
    const dashes = (t: string) => (t.match(/[\u2013\u2014]/g) || []).length;
    if (dashes(text) > dashes(s.sentence)) return `${s.id} came back with a dash.`;
    const british = britishSpelling(text);
    if (british && !britishSpelling(s.sentence)) return `${s.id} came back with the British spelling "${british}".`;
    // QA 10 Dec 2026 (rebuild): a number is checked against the figure the model says it quotes, never guessed
    // from its value. One the sentence already had, and that was not flagged, is kept as it was.
    const before = numbersIn(s.sentence);
    const flagged = numbersIn((s.numbers ?? []).map((x) => x.text).join(" "));
    const claims = new Map(quotedFigures(text).map((c) => [c.start, c]));
    const cites = answer.cites?.get(s.id) ?? [];
    const cited: Array<{ text: string; figure: Figure }> = [];
    for (const n of numbersIn(text)) {
      // "per 1,000 followers": the 1,000 is the rate's unit (rateFormat.ts), not a figure.
      if (/\bper\s+$/i.test(text.slice(0, n.start)) && n.value === 1000) continue;
      const same = (b: { value: number; tolerance: number }) => Math.abs(b.value - n.value) <= Math.max(b.tolerance, n.tolerance);
      if (before.some(same) && !flagged.some(same)) continue;
      const cite = cites.find((c) => numbersIn(c.number).some(same));
      if (!cite) return `${s.id} came back with ${n.text} without the figure it quotes.`;
      const f = byId.get(cite.figure);
      if (!f) return `${s.id} names ${cite.figure} for ${n.text}, a figure the list does not have.`;
      if (!matches(n, f)) return `${s.id} came back with ${n.text} for ${f.label}, which is ${display(f)}.`;
      const claim = claims.get(n.start);
      if (claim && claim.kind !== f.kind) return `${s.id} came back with ${n.text} for ${f.label}, a figure of another kind (${display(f)}).`;
      if (claim?.trend && f.trend && claim.trend !== f.trend) return `${s.id} has ${n.text} going the wrong way: ${f.label} ${display(f)}.`;
      cited.push({ text: n.text, figure: f });
    }
    // Two companies' rates the answer quotes, on different networks.
    const rates = cited.filter((c) => (c.figure.kind === "percent" || c.figure.kind === "per_thousand") && c.figure.company && c.figure.network);
    for (const a of rates) for (const b of rates) {
      if (a.figure.company !== b.figure.company && a.figure.network !== b.figure.network) {
        return `${s.id} still sets ${describeMixed({ texts: [a.text, b.text], a: a.figure, b: b.figure })}: rates from different networks.`;
      }
    }
  }
  return null;
}

const getAt = (root: Any, path: Array<string | number>) => path.reduce((node, step) => node?.[step], root);

/**
 * The analysis with the corrected sentences in place, and what changed.
 * Null when a sentence is no longer where it was (the text changed since it
 * was read): nothing is written then.
 */
export function applyCorrections(ai: Any, stale: StaleSentence[], answer: Map<string, string>): { ai: Any; changed: Array<{ path: Array<string | number>; before: string; after: string }> } | null {
  const next = structuredClone(ai);
  const changed: Array<{ path: Array<string | number>; before: string; after: string }> = [];
  const byPath = new Map<string, StaleSentence[]>();
  for (const s of stale) byPath.set(JSON.stringify(s.path), [...(byPath.get(JSON.stringify(s.path)) || []), s]);
  for (const [key, list] of byPath) {
    const path = JSON.parse(key) as Array<string | number>;
    const before = getAt(next, path);
    if (typeof before !== "string") return null;
    let after = before;
    for (const s of list) {
      const at = after.indexOf(s.sentence);
      if (at < 0) return null;
      after = after.slice(0, at) + (answer.get(s.id) as string) + after.slice(at + s.sentence.length);
    }
    if (after === before) continue;
    const parent = getAt(next, path.slice(0, -1));
    parent[path[path.length - 1]] = after;
    changed.push({ path, before, after });
  }
  return { ai: next, changed };
}
