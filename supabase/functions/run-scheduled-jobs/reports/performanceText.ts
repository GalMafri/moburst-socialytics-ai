// A monthly report's performance text, written again from the figures its page
// shows.
//
// The organic recount (10 Dec 2026) changed the figures of reports whose text
// was already written. The report_text job rewords sentences that quote an old
// figure, but it knows impressions, engagements and rates only: Bader Law's
// November report went on saying "58 of the firm's 95 comments and 229
// shares" beside tiles that say 27 and 51, and headlines without a number
// ("Views fell steeply") stood over figures that rose.
//
// Here the summary, the key insights and the platform notes are written again
// in one call, and code checks the answer: every number must be one the page
// shows for that measure and that platform, and every rise or fall must go
// the way the figure went. The rest of the analysis is not touched.
// Pure: the job that reads, asks and saves is rewritePerformance.ts.

import { formatInstructions, parseAnswer, SOCIAL_MODEL } from "../../_shared/pipelines/social/analysis.ts";
import { roomFor } from "../../_shared/anthropicReply.ts";
import { britishSpelling, mixedNetworks, numbersIn, quotedFigures, type Figure } from "../../_shared/reports/reportText.ts";
import { DATA_VENDOR_PATTERN } from "../../_shared/reports/shownFields.ts";
import { sproutEngagements } from "../../_shared/reports/socialFigures.ts";
import { reportTopPosts } from "../../_shared/reports/topPosts.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export type Metric = "impressions" | "views" | "engagements" | "reactions" | "comments" | "shares" | "link_clicks" | "posts" | "followers" | "engagement_rate";

/** One figure a text may quote. `who`: a network, "all" for every platform together, or "rivals" for the competitive report's. */
export interface PerfFact {
  who: string;
  metric: Metric | "any";
  kind: "count" | "percent";
  value: number;
  /** A change's direction. Set on changes only. */
  trend?: 1 | -1;
  /** A top post's own figure, not the period's. */
  post?: boolean;
  /** The company a competitive figure belongs to. */
  company?: string;
}

const METRICS = ["impressions", "video_views", "engagements", "reactions", "comments", "shares", "link_clicks"] as const;
const metricOf = (key: string): Metric => (key === "video_views" ? "views" : key as Metric);
const LABEL: Record<Metric, string> = {
  impressions: "impressions", views: "video views", engagements: "engagements", reactions: "reactions", comments: "comments",
  shares: "shares", link_clicks: "link clicks", posts: "posts", followers: "followers", engagement_rate: "engagement rate",
};

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : Number(v);
  return Number.isFinite(n) ? n : null;
};
export const networkOf = (v: unknown): string => {
  const k = String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return k === "x" ? "twitter" : k === "fbinstagramaccount" ? "instagram" : k;
};
const NETWORK_WORDS: Array<[string, RegExp]> = [
  ["facebook", /\bfacebook\b/i], ["instagram", /\binstagram\b/i], ["linkedin", /\blinkedin\b/i], ["tiktok", /\btiktok\b/i],
  ["youtube", /\byoutube\b/i], ["twitter", /\btwitter\b|\bX\b/], ["threads", /\bThreads\b/], ["pinterest", /\bpinterest\b/i],
];
const value = (m: Any, key: string): number | null => (key === "engagements" ? sproutEngagements(m) : num(m?.[key]));
const platforms = (sp: Any): Any[] => (Array.isArray(sp?.platform_breakdown) ? sp.platform_breakdown : []);
const totals = (sp: Any) => ({ now: sp?.overall_totals || sp?.month_comparison?.current_month || {}, before: sp?.month_comparison?.previous_month || null });
const percentChange = (now: number, before: number): number | null => (before > 0 ? ((now - before) / before) * 100 : null);

/**
 * No engagement rate of the client's own is among them: the page shows none,
 * and a boosted post's engagements over impressions that leave ads out is no
 * rate at all (Bader Law, November: 49.9% on Facebook).
 *
 * Every figure the report's page shows for the period, its changes,
 * each platform's part of the whole, and its top posts.
 */
export function performanceFacts(reportData: Any, rivals: Figure[] = []): PerfFact[] {
  const sp = reportData?.sprout_performance || {};
  const out: PerfFact[] = [];
  const count = (who: string, metric: Metric, v: number | null, extra: Partial<PerfFact> = {}) => { if (v != null) out.push({ who, metric, kind: "count", value: v, ...extra }); };
  const percent = (who: string, metric: Metric, v: number | null, extra: Partial<PerfFact> = {}) => { if (v != null) out.push({ who, metric, kind: "percent", value: v, ...extra }); };
  const pair = (who: string, metric: Metric, now: number | null, before: number | null, stored?: number | null) => {
    count(who, metric, now);
    count(who, metric, before);
    if (now == null || before == null || now === before) return;
    const trend = now > before ? 1 as const : -1 as const;
    count(who, metric, Math.abs(now - before), { trend });
    for (const p of [percentChange(now, before), stored ?? null]) percent(who, metric, p == null ? null : Math.abs(p), { trend });
  };
  const nets = platforms(sp);
  const all = totals(sp);
  for (const key of METRICS) {
    const metric = metricOf(key);
    const total = value(all.now, key);
    pair("all", metric, total, all.before ? value(all.before, key) : null, num(sp?.month_comparison?.changes?.[key]?.percent));
    for (const p of nets) {
      const who = networkOf(p?.network);
      const now = value(p?.current, key);
      pair(who, metric, now, p?.previous ? value(p.previous, key) : null, num(p?.changes?.[key]?.percent));
      // "LinkedIn brought 99% of link clicks".
      if (nets.length > 1 && now != null && total) percent(who, metric, (now / total) * 100);
    }
  }
  const sum = (key: string) => { const v = nets.map((p) => num(p?.[key])).filter((n): n is number => n != null); return v.length === nets.length && v.length ? v.reduce((a, b) => a + b, 0) : null; };
  pair("all", "posts", sum("post_count"), sum("previous_post_count"));
  for (const p of nets) {
    const who = networkOf(p?.network);
    pair(who, "posts", num(p?.post_count), num(p?.previous_post_count));
    pair(who, "followers", num(p?.followers?.current), num(p?.followers?.previous));
  }
  for (const post of reportTopPosts(sp)) {
    const who = networkOf(post?.platform_display || post?.platform);
    for (const key of METRICS) count(who, metricOf(key), key === "reactions" ? num(post?.reactions) ?? num(post?.likes) : value(post, key), { post: true });
  }
  const RIVAL_METRIC: Record<Figure["kind"], Metric | "any"> = {
    percent: "any", per_thousand: "engagement_rate", posts: "posts", cadence: "posts", audience: "followers", engagement: "engagements", impressions: "impressions", change: "any",
  };
  for (const f of rivals) {
    if (f.key.includes("|post:")) continue;
    const parts = f.key.split("|");
    out.push({ who: "rivals", metric: RIVAL_METRIC[f.kind], kind: f.kind === "percent" ? "percent" : "count", value: f.value, company: f.client ? "" : parts[1] === "dimension" ? "" : parts[1] });
  }
  return out;
}

// ── Reading a text ───────────────────────────────────────────────────────

/** The measures as a sentence writes them, the longer names first. */
const METRIC_WORDS: Array<[Metric, string]> = [
  ["engagement_rate", "engagement rates?"],
  ["link_clicks", "(?:link |site |website )?clicks?"],
  ["views", "(?:video )?(?:views?|plays)"],
  ["impressions", "impressions?|reach"],
  ["engagements", "engagements?|interactions?"],
  ["reactions", "reactions?|likes"],
  ["comments", "comments?|replies"],
  // "repost" is left out: a text means the post itself ("the Thanksgiving repost drew 8").
  ["shares", "shares|share(?! of\\b)"],
  ["followers", "followers?|subscribers?"],
  ["posts", "post counts?|posts?|uploads?|output"],
];
const ANY_METRIC = METRIC_WORDS.map(([, w]) => w).join("|");
const metricNamed = (word: string): Metric | null => METRIC_WORDS.find(([, w]) => new RegExp(`^(?:${w})$`, "i").test(word))?.[0] ?? null;
const UP = "rose|rising|grew|growing|climbed|climbing|jumped|increased|increasing|surged|soared|doubled|tripled|up";
const DOWN = "fell|falling|dropped|dropping|declined|declining|decreased|decreasing|slipped|slid|shrank|dipped|halved|collapsed|down";
/** "Views fell", "Link clicks also fell"; never across another measure or into the next clause ("comments while impressions fell"). */
const MOVE = new RegExp(`\\b(${ANY_METRIC})\\s+(?:(?!(?:${ANY_METRIC}|per|while|as|and|or|but|when|though|that|than)\\b)[a-z-]+\\s+){0,2}?(${UP}|${DOWN})\\b`, "gi");
/** "16 comments", "16 new comments", "16 of the firm's 27 comments". */
const UNIT = new RegExp(`^[\\s-]*(?:(?:out )?of\\s+(?:[\\p{L}'\\u2019]+\\s+){0,3}[\\d,.]+[\\s-]*)?(?:(?!(?:and|or|to|from|on|in|with|while|than|for|at|per|against|versus)\\b)[\\p{L}'\\u2019-]+\\s+){0,2}?(${ANY_METRIC})\\b`, "iu");
/** "99% of link clicks", "59% of all the comments". */
const PART_OF = new RegExp(`^\\s+of\\s+(?:[\\p{L}'\\u2019]+\\s+){0,3}?(${ANY_METRIC})\\b`, "iu");
/** "a 70.7% drop in link clicks": the measure and the direction come after the percent. */
const FALL_NOUN = "drop|fall|decline|decrease|dip|slide|loss";
const RISE_NOUN = "rise|gain|increase|jump|growth|lift";
const CHANGE_IN = new RegExp(`^\\s+(${FALL_NOUN}|${RISE_NOUN})\\s+in\\s+(?:[\\p{L}'\\u2019]+\\s+){0,3}?(${ANY_METRIC})\\b`, "iu");
/**
 * One change ranked above the others ("reactions fell hardest", "the steepest drop"). Each figure can be right and the
 * ranking wrong, so a line says what its figure did. What a platform or a post earned may still be ranked ("the most link clicks").
 */
const RANKED_CHANGE = new RegExp(
  `\\b(?:steepest|sharpest|deepest|hardest|fastest|furthest)\\b`
  + `|\\b(?:biggest|largest|greatest|smallest)\\s+(?:[a-z-]+\\s+){0,2}(?:${FALL_NOUN}|${RISE_NOUN}|change|move|swing)s?\\b`
  + `|\\b(?:${UP}|${DOWN}|lost|gained|moved|improved)\\s+(?:the\\s+)?(?:most|least)\\b`, "i");
/** The measure a number with no unit belongs to: the last one named shortly before it ("Impressions rose 17.8% to 8,209"). */
const metricBefore = (before: string): Metric | null => {
  const clause = before.slice(-60).split(/[.:;]\s/).pop() ?? "";
  const named = [...clause.matchAll(new RegExp(`(?<!\\bper )\\b(${ANY_METRIC})\\b`, "gi"))].pop();
  return named ? metricNamed(named[1]) : null;
};
const literal = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether the posts say this number themselves, with the word after it where the line reads like a count ("the first 72 hours post"). */
const saidIn = (words: string, number: string, next: string) => new RegExp(`(?<![\\d.,])${literal(number)}${literal(next)}(?![\\d\\p{L}]|[.,]\\d)`, "iu").test(words);
const MONTH_BEFORE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+$/i;
/** Words that say a figure is the whole account's, in a text about one platform. */
const WHOLE_BEFORE = /\b(?:of|all|total|overall|combined)\b[^.;:]{0,24}$/i;
const WHOLE_AFTER = /^[^.;:]{0,40}\b(?:total|overall|in all|combined|across|every platform|all platforms|account-wide)\b/i;
/** "on every platform except YouTube": the platform the sentence is not about. */
const LEFT_OUT = /\b(?:except|besides|outside|other than|apart from|aside from)\s+(?:for\s+|on\s+|of\s+)?[\p{L}/]+/giu;
const RIVAL_AVERAGE = /\b(?:average|peers?|rivals?|competitors?|field|set)\b/i;

export interface TextScope {
  /** The platform the text is about; null for a text about the whole month. */
  network: string | null;
  /** The posts' own words and the client's pillars: a number inside them may be repeated. */
  words: string;
  /** The competitive report's figures as they came, to refuse rates set side by side across networks. */
  rivals?: Figure[];
  /** The client's name: its own figures in the competitive report need no company named. */
  client?: string;
}

/** Why one text cannot stand beside the page's figures, or null when it can. */
export function textProblem(text: string, facts: PerfFact[], scope: TextScope): string | null {
  const named = scope.network ? [scope.network] : NETWORK_WORDS.filter(([, re]) => re.test(text)).map(([n]) => n);
  const about = (who: string) => named.length === 0 || named.includes(who);
  const claims = new Map(quotedFigures(text).map((c) => [c.start, c]));
  if (/\bper\s+1,?000\b(?!\s+followers\b)/i.test(text)) return 'a rate is "per 1,000 followers": write the unit.';
  const ranked = RANKED_CHANGE.exec(text)?.[0];
  if (ranked) return `"${ranked}" ranks one change above the others: say what this figure did instead.`;
  for (const n of numbersIn(text)) {
    const before = text.slice(0, n.start), after = text.slice(n.end);
    if (n.value === 1000 && /\bper\s+$/i.test(before)) continue;
    if (!n.percent && /^20[2-3]\d$/.test(n.text.trim())) continue;
    if (!n.percent && n.value <= 31 && MONTH_BEFORE.test(before)) continue;
    const unit = n.percent ? null : UNIT.exec(after)?.[1];
    const partOf = n.percent ? PART_OF.exec(after)?.[1] : undefined;
    const changeIn = n.percent ? CHANGE_IN.exec(after) : null;
    const metric = /^\s+per\s+1,?000\b/i.test(after) ? "engagement_rate" as const : changeIn ? metricNamed(changeIn[2]) : unit ? metricNamed(unit) : partOf ? metricNamed(partOf) : metricBefore(before);
    // A number of the post's own ("the first 72 hours") is not a figure.
    if (!n.percent && saidIn(scope.words, n.text.trim(), unit ? /^[\s-]*\p{L}+/u.exec(after)?.[0] ?? "" : "")) continue;
    if (n.percent && n.value >= 1000) return `"${n.text}" is a change from almost nothing: write the two figures instead of the percent.`;
    const trend = changeIn ? (new RegExp(`^(?:${RISE_NOUN})$`, "i").test(changeIn[1]) ? 1 : -1) : claims.get(n.start)?.trend;
    const whole = !scope.network || WHOLE_BEFORE.test(before) || WHOLE_AFTER.test(after);
    const found = facts.some((f) => {
      if (f.kind !== (n.percent ? "percent" : "count") || Math.abs(f.value - n.value) > n.tolerance) return false;
      if (metric && f.metric !== "any" && f.metric !== metric) return false;
      if (trend && f.trend !== trend) return false;
      if (f.who === "rivals") return !scope.network && (!f.company || f.company === scope.client || text.toLowerCase().includes(f.company.toLowerCase()) || RIVAL_AVERAGE.test(text));
      return f.who === "all" ? whole : about(f.who);
    });
    if (!found) return `"${n.text}"${metric ? ` for ${LABEL[metric]}` : ""}${trend ? ` going ${trend > 0 ? "up" : "down"}` : ""} is not a figure the page shows${scope.network ? " for this platform" : ""}.`;
  }
  // A rise or fall said in words goes the way the figure went: the platform's its own sentence names, else the account's.
  for (const sentence of scope.network ? [text] : text.split(/(?<=[.!?])\s+/)) {
    const by = scope.network ? [scope.network] : NETWORK_WORDS.filter(([, re]) => re.test(sentence.replace(LEFT_OUT, ""))).map(([n]) => n);
    if (by.length > 1) continue;
    const who = by[0] ?? "all";
    for (const m of sentence.matchAll(MOVE)) {
      const metric = metricNamed(m[1]);
      if (!metric) continue;
      const said = new RegExp(`^(?:${UP})$`, "i").test(m[2]) ? 1 : -1;
      const change = facts.find((f) => f.who === who && f.metric === metric && f.kind === "count" && f.trend);
      const known = facts.some((f) => f.who === who && f.metric === metric && f.kind === "count" && !f.post);
      if (known && metric !== "engagement_rate" && change?.trend !== said) return `"${m[0]}" goes against the figures: ${LABEL[metric]} ${change ? (change.trend! > 0 ? "rose" : "fell") : "did not change"}.`;
    }
  }
  if (scope.rivals?.length && mixedNetworks(text, scope.rivals)) return "it sets engagement rates from different networks side by side.";
  return null;
}

// ── The request ──────────────────────────────────────────────────────────

const LIMITS = { summary: 300, key: 210, headline: 105, insight: 180 };
const str = { type: "string" };
const strs = { type: "array", items: str };

export interface PerfInput {
  client: string;
  period: string | null;
  reportData: Any;
  rivals: Figure[];
}

const analysisOf = (rd: Any): Any => rd?.ai_analysis?.sprout_performance_analysis;
/** Which of the three fields this report has: only those are written again. */
export function fieldsOf(rd: Any): { summary: boolean; key: boolean; platforms: string[] } {
  const a = analysisOf(rd) || {};
  const shown = new Set(platforms(rd?.sprout_performance).map((p) => networkOf(p?.network)));
  return {
    summary: typeof a.month_over_month_summary === "string" && !!a.month_over_month_summary.trim(),
    key: Array.isArray(a.key_insights) && a.key_insights.length > 0,
    platforms: (Array.isArray(a.platform_breakdown) ? a.platform_breakdown : []).map((b: Any) => String(b?.platform || "")).filter((p: string) => shown.has(networkOf(p))),
  };
}

const fmt = (n: number) => (Number.isInteger(n) ? n : Math.round(n * 10) / 10).toLocaleString("en-US");
/** One measure as the model reads it: now, before, and the change. A change from almost nothing gives no percent. */
function line(label: string, now: number | null, before: number | null): string | null {
  if (now == null) return null;
  if (before == null) return `${label} ${fmt(now)}`;
  if (now === before) return `${label} ${fmt(now)} (the same as before)`;
  const p = percentChange(now, before);
  const change = p == null || Math.abs(p) >= 1000 ? "" : `, ${p > 0 ? "up" : "down"} ${fmt(Math.abs(p))}%`;
  return `${label} ${fmt(now)} (${fmt(before)} before${change || (now > before ? ", up" : ", down")})`;
}

/** The figures, as the page shows them. */
export function figureSheet(input: PerfInput): string {
  const sp = input.reportData?.sprout_performance || {};
  const nets = platforms(sp);
  const all = totals(sp);
  const block = (name: string, now: Any, before: Any, more: Array<string | null>) =>
    `${name}: ${[...more, ...METRICS.map((k) => line(LABEL[metricOf(k)], value(now, k), before ? value(before, k) : null))].filter(Boolean).join("; ")}.`;
  const out = [block("All platforms", all.now, all.before, [])];
  for (const p of nets) {
    const parts = METRICS.map((k) => { const now = value(p?.current, k), t = value(all.now, k); return nets.length > 1 && now && t ? `${LABEL[metricOf(k)]} ${fmt((now / t) * 100)}%` : null; }).filter(Boolean);
    out.push(block(String(p?.network), p?.current, p?.previous, [line("posts", num(p?.post_count), num(p?.previous_post_count))])
      + (parts.length ? ` Its part of all platforms: ${parts.join(", ")}.` : ""));
  }
  return out.join("\n");
}

/** The top posts, their own words cut short. */
function postSheet(sp: Any): string {
  const seen: Record<string, number> = {};
  const out: string[] = [];
  for (const p of reportTopPosts(sp)) {
    const net = String(p?.platform_display || p?.platform || "");
    if ((seen[net] = (seen[net] || 0) + 1) > 6) continue;
    const figures = METRICS.map((k) => { const v = k === "reactions" ? num(p?.reactions) ?? num(p?.likes) : value(p, k); return v ? `${fmt(v)} ${LABEL[metricOf(k)]}` : null; }).filter(Boolean).join(", ");
    out.push(`- ${net} ${String(p?.media_type || p?.content_category || "post").toLowerCase()}${p?.boosted ? " (boosted with ads)" : ""}: ${figures || "no response"}. "${String(p?.content || p?.text || "").replace(/\s+/g, " ").trim().slice(0, 220)}"`);
  }
  return out.join("\n");
}

function rivalSheet(rivals: Figure[]): string {
  const lines = rivals.filter((f) => !f.key.includes("|post:") && !f.key.includes("previous") && (f.key.includes("|all|") || f.key.includes("dimension|")));
  const show = (f: Figure) => (f.kind === "per_thousand" ? `${fmt(f.value)} per 1,000 followers` : f.kind === "percent" ? `${fmt(f.value)}%` : f.kind === "cadence" ? `${fmt(f.value)} a week` : fmt(f.value));
  return [...new Set(lines.map((f) => `- ${f.label.replace(/^Competitive report: /, "")}: ${show(f)}`))].slice(0, 60).join("\n");
}

function schemaFor(rd: Any) {
  const has = fieldsOf(rd);
  const properties: Any = {};
  if (has.summary) properties.month_over_month_summary = str;
  if (has.key) properties.key_insights = strs;
  if (has.platforms.length) properties.platform_breakdown = { type: "array", items: { type: "object", required: ["platform", "headline", "insights"], properties: { platform: { type: "string", enum: has.platforms }, headline: str, insights: strs } } };
  return { type: "object", required: Object.keys(properties), properties };
}

export const PERFORMANCE_SYSTEM = [
  "You are a social media strategist writing the performance section of a client's monthly report.",
  "The page beside your words already shows the figures: tiles with their changes, a card for each platform, the top posts. Write what they mean.",
  "",
  "- Use only the figures you are given, exactly as they are. Never add figures up, work out a new one, or count posts of one kind yourself.",
  "- Write every count in digits, with its measure (\"16 comments\"), so it can be checked. A figure in a platform's text is that platform's own; when you set it against the whole account, say so (\"16 of the account's 27 comments\").",
  "- Say a figure rose or fell only when it did. A change from almost nothing is written with its two figures, never as a percent.",
  "- Never rank changes against each other (\"fell hardest\", \"grew fastest\", \"the largest drop\"). Say what each figure did.",
  "- Use a number only when it is the point of the sentence, and at most two in one sentence.",
  "- A top post's figures are its own from the day it went out, ads included, so they can be larger than the platform's figures for the period, which leave ads out. Never set one against the other.",
  "- When a boosted post made most of a platform's engagements, say that; never say its audience became more engaged. Never give an engagement rate of the client's own.",
  "- Write every insight as a claim of at most 12 words, then a colon, then the evidence in one sentence. The claim must stand alone and agree with the evidence.",
  "- The section as it reads now shows what the team chose to talk about. Keep a point whose evidence still holds. Where the figures say something else, write what they say now. Never mention that anything was corrected or counted again.",
  "- Set companies' engagement rates against each other only where both are across all platforms.",
  "- Plain American English, in the brand's tone. No em dash or en dash. Never name a data tool.",
  "",
  `Limits, in characters: month_over_month_summary two sentences, 260 in all, leading with what matters most to the client; key_insights 3 to 5, 180 each; platform headline 90; platform insights 2 or 3, 150 each.`,
].join("\n");

/** The request for one report's section. */
export function performanceRequest(input: PerfInput): Record<string, unknown> {
  const rd = input.reportData;
  const ctx = rd?.context || {};
  const a = analysisOf(rd) || {};
  const has = fieldsOf(rd);
  const now: Any = {};
  if (has.summary) now.month_over_month_summary = a.month_over_month_summary;
  if (has.key) now.key_insights = a.key_insights;
  if (has.platforms.length) now.platform_breakdown = a.platform_breakdown.filter((b: Any) => has.platforms.includes(String(b?.platform || "")));
  const pillars = Array.isArray(ctx.content_pillars) ? ctx.content_pillars.map((p: Any) => (typeof p === "string" ? p : p?.name)).filter(Boolean) : [];
  const rivals = rivalSheet(input.rivals);
  const message = [
    `Client: ${input.client}.${input.period ? ` Period: ${input.period}, compared with the period before it.` : ""}`,
    ctx.brand_voice ? `Brand voice: ${ctx.brand_voice}` : null,
    pillars.length ? `Content pillars: ${pillars.join("; ")}.` : null,
    `\nThe figures the page shows (posts published in the period, ads left out):\n${figureSheet(input)}`,
    `\nTop posts:\n${postSheet(rd?.sprout_performance || {}) || "None."}`,
    rivals ? `\nThe competitive report beside it:\n${rivals}` : null,
    `\nThe section as it reads now:\n${JSON.stringify(now, null, 1)}`,
    `\n${formatInstructions(schemaFor(rd))}`,
  ].filter(Boolean).join("\n");
  return { model: SOCIAL_MODEL, max_tokens: roomFor(4000), system: PERFORMANCE_SYSTEM, messages: [{ role: "user", content: message }], output_config: { effort: "medium" } };
}

/** The same request, asked once more with the answer it got and what was wrong in it. */
export function repairPerformanceRequest(request: Record<string, unknown>, answer: string, problems: string[]): Record<string, unknown> {
  const first = (request.messages as Any[])[0];
  return {
    ...request,
    messages: [first, { role: "assistant", content: answer }, { role: "user", content: `These lines cannot be used:\n${problems.map((p) => `- ${p}`).join("\n")}\n\nWrite those again from the figures above and keep every other line as you wrote it. Return the whole JSON object.` }],
    output_config: { effort: "low" },
  };
}

// ── The answer ───────────────────────────────────────────────────────────

/** A line of the answer that cannot be used: where it sits, and why. */
export interface LineProblem { path: Array<string | number>; reason: string }

const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string" && !!x.trim());

/** The parsed answer, or why it is not the section asked for. */
export function readAnswer(text: string, rd: Any): { value: Any } | { error: string } {
  const parsed = parseAnswer(text);
  if ("error" in parsed) return parsed;
  const v = parsed.value;
  const has = fieldsOf(rd);
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "The answer is not an object." };
  if (has.summary && !(typeof v.month_over_month_summary === "string" && v.month_over_month_summary.trim())) return { error: "month_over_month_summary is missing." };
  if (has.key && !(isStrs(v.key_insights) && v.key_insights.length)) return { error: "key_insights must be a list of text." };
  if (has.platforms.length) {
    if (!Array.isArray(v.platform_breakdown)) return { error: "platform_breakdown must be a list." };
    for (const p of has.platforms) {
      const b = v.platform_breakdown.find((x: Any) => networkOf(x?.platform) === networkOf(p));
      if (!b || typeof b.headline !== "string" || !b.headline.trim() || !isStrs(b.insights) || !b.insights.length) return { error: `platform_breakdown has no headline and insights for ${p}.` };
    }
  }
  return { value: v };
}

/** Every line of an answer that does not stand beside the page's figures or reads wrong. */
export function answerProblems(v: Any, input: PerfInput): LineProblem[] {
  const rd = input.reportData;
  const facts = performanceFacts(rd, input.rivals);
  const has = fieldsOf(rd);
  const posts = reportTopPosts(rd?.sprout_performance || {});
  const pillars = JSON.stringify(rd?.context?.content_pillars ?? "");
  const wordsOf = (network: string | null) => [pillars, ...posts.filter((p) => !network || networkOf(p?.platform_display || p?.platform) === network).map((p) => String(p?.content || p?.text || ""))].join("\n");
  const names = new RegExp(literal(input.client), "gi");
  const out: LineProblem[] = [];
  const check = (path: Array<string | number>, text: string, network: string | null, limit: number, rivals: boolean) => {
    const british = britishSpelling(text, names);
    const vendor = text.replace(names, "").match(new RegExp(DATA_VENDOR_PATTERN.source));
    const reason = text.length > limit ? `it is ${text.length} characters long; the limit is ${limit}.`
      : /[\u2013\u2014]/.test(text) ? "it has a dash in it."
        : british ? `it spells "${british}" the British way.`
          : vendor ? `it names ${vendor[0]}, a data tool.`
            : /\b(?:recount(?:ed)?|recalculated|previously reported|corrected figures?|counted again)\b/i.test(text) ? "it mentions a correction."
              : textProblem(text, facts.filter((f) => rivals || f.who !== "rivals"), { network, words: wordsOf(network), rivals: rivals ? input.rivals : [], client: input.client });
    if (reason) out.push({ path, reason });
  };
  if (has.summary) check(["month_over_month_summary"], v.month_over_month_summary, null, LIMITS.summary, false);
  if (has.key) v.key_insights.forEach((t: string, i: number) => check(["key_insights", i], t, null, LIMITS.key, true));
  if (has.platforms.length) {
    v.platform_breakdown.forEach((b: Any, i: number) => {
      const network = networkOf(b?.platform);
      if (!has.platforms.some((p) => networkOf(p) === network)) return;
      check(["platform_breakdown", i, "headline"], b.headline, network, LIMITS.headline, false);
      b.insights.forEach((t: string, j: number) => check(["platform_breakdown", i, "insights", j], t, network, LIMITS.insight, false));
    });
  }
  return out;
}

/** The problems as the model reads them: the line, then why. */
export const describeProblems = (v: Any, problems: LineProblem[]): string[] =>
  problems.map((p) => `"${p.path.reduce((n: Any, k) => n?.[k], v)}": ${p.reason}`);

/** The fewest key insights a section may be left with. */
export const FEWEST_KEY_INSIGHTS = 3;

/**
 * An answer without its wrong lines, or null when too little is left: the
 * summary and every headline must stand, each platform keeps at least one
 * insight, and three key insights remain.
 */
export function keepSound(v: Any, problems: LineProblem[], fewestKey = FEWEST_KEY_INSIGHTS): Any | null {
  const bad = new Set(problems.map((p) => JSON.stringify(p.path)));
  const is = (...path: Array<string | number>) => bad.has(JSON.stringify(path));
  if (is("month_over_month_summary")) return null;
  const out = { ...v };
  if (Array.isArray(v.key_insights)) {
    out.key_insights = v.key_insights.filter((_: string, i: number) => !is("key_insights", i));
    if (out.key_insights.length < Math.min(fewestKey, v.key_insights.length)) return null;
  }
  if (Array.isArray(v.platform_breakdown)) {
    out.platform_breakdown = [];
    for (const [i, b] of v.platform_breakdown.entries()) {
      if (is("platform_breakdown", i, "headline")) return null;
      const insights = (Array.isArray(b?.insights) ? b.insights : []).filter((_: string, j: number) => !is("platform_breakdown", i, "insights", j));
      if (!insights.length) return null;
      out.platform_breakdown.push({ ...b, insights });
    }
  }
  return out;
}

/** The analysis with the section in place: the platforms in the order they had, every other field as it was. */
export function withPerformance(rd: Any, v: Any): Any {
  const has = fieldsOf(rd);
  const a = { ...analysisOf(rd) };
  if (has.summary) a.month_over_month_summary = v.month_over_month_summary.trim();
  if (has.key) a.key_insights = v.key_insights.slice(0, 5).map((t: string) => t.trim());
  if (has.platforms.length) {
    a.platform_breakdown = a.platform_breakdown.map((b: Any) => {
      const next = v.platform_breakdown.find((x: Any) => networkOf(x?.platform) === networkOf(b?.platform));
      return next && has.platforms.includes(String(b?.platform || "")) ? { ...b, headline: next.headline.trim(), insights: next.insights.slice(0, 3).map((t: string) => t.trim()) } : b;
    });
  }
  return { ...rd.ai_analysis, sprout_performance_analysis: a };
}
