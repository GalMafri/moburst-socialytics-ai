// supabase/functions/_shared/reports/shownFields.ts
//
// What a report shows, read one way by every reader (design
// docs/superpowers/specs/2026-11-03-seasonal-insights-design.md, "Part 2 on
// today's main", point 3): the report screens, the snapshot, Analytics, the
// client overview, the social report's actions from competitors, the
// planner and ad-hoc posts (competitive/brief.ts), the monthly report's
// competitive context (payloads.ts), the weekly plan's findings and the
// Claude connector (socialytics-api).
//
// A report with an insights row (report_insights, its newest confirmed one)
// shows the insights' fields; one without shows its own, and so does any
// field the insights don't carry (the takeaways, a template's gaps). A
// competitive report is always read through withCompetitiveEvidenceLimits,
// insights included: a gap needs posts behind it on its platform, and a
// client with no posts gets the withheld summary and no gaps.
//
// Under each piece, what it rests on, built in code from the facts it
// cites ("Based on"). Fact ids never show; data vendors are named to staff
// only. The team's verdicts and edits apply after this, keyed by a gap's
// own words (insightKey), as on every other gap.
//
// Free of Deno and network imports: the screens import it too.

import { withCompetitiveEvidenceLimits } from "../competitive/reportEvidence.ts";
import { normalizedCompetitiveMetrics } from "../competitive/reportMetrics.ts";
import type { Fact, FactSource } from "./facts.ts";
import type { Cited, InsightFields } from "./insights.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Any = any;

export type ReportTable = "reports" | "competitive_reports";

/**
 * The columns a reader asks for: ones people may read (the migration's
 * column grant), never problems, the model or token counts, and never "*",
 * which a column grant refuses.
 */
export const SHOWN_INSIGHT_COLUMNS = "report_id, facts, fields, confirmed_at";

export interface ShownInsightsRow {
  report_id: string;
  facts: Fact[];
  fields: InsightFields;
  confirmed_at: string;
}

/** A piece of a report's text and what it rests on, in words ("" for a report's own text). */
export interface ShownText {
  text: string;
  basedOn: string;
}

/** A gap as the report shows it; `based_on` is what it rests on, for a gap from the insights. */
export interface ShownGap {
  gap: string;
  platform?: string;
  why_it_matters?: string;
  suggested_play?: string;
  based_on?: string;
  [key: string]: unknown;
}

/**
 * A report's shown insights: its newest confirmed row, or null when it has
 * none. It never fails its reader: insights that can't be read are warned
 * about and read as none, so the report's own fields show, and no report
 * dispatch, weekly plan, brief, API read or screen fails because of them.
 */
export async function readShownInsights(db: Db, table: ReportTable, reportId: string | null | undefined): Promise<ShownInsightsRow | null> {
  if (!reportId) return null;
  try {
    const { data, error } = await db.from("report_insights").select(SHOWN_INSIGHT_COLUMNS)
      .eq("report_table", table).eq("report_id", reportId)
      .order("confirmed_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    return (data ?? null) as ShownInsightsRow | null;
  } catch (e) {
    console.warn(`[report insights] could not read ${table} ${reportId}; its own fields show:`, e instanceof Error ? e.message : String(e));
    return null;
  }
}

// The competitor figures come from the companies' public profiles since Rival
// IQ left on 1 Dec 2026 (#73); the fact source keeps its stored key.
const SOURCE_NAMES: Record<FactSource, string> = { sprout: "Sprout", rivaliq: "public profiles" };

/**
 * The data vendors' names as a writer spells them: RivalIQ / "Rival IQ", Sprout and "Sprout Social".
 * RivalIQ and "Sprout Social" match in any case; the single word Sprout only as "Sprout" or "SPROUT",
 * so the ordinary word "sprout" in "ideas sprout" is left alone.
 */
export const DATA_VENDOR_PATTERN = /\b(?:[Rr][Ii][Vv][Aa][Ll] ?[Ii][Qq]|[Ss][Pp][Rr][Oo][Uu][Tt] [Ss][Oo][Cc][Ii][Aa][Ll]|Sprout|SPROUT)\b/g;
const NEUTRAL_SOURCE = "the data source";
/** Keys that hold a name, a link or a label rather than narrative: a company called "Sprout Social" stays called that. */
const NOT_NARRATIVE = new Set(["name", "competitor", "company", "url", "example_post_urls", "platform", "based_on", "handle"]);

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The pattern that finds a vendor's name, or a company name (in `keep`) that carries one, which is a name and stays. */
function vendorOrKeptName(keep: readonly string[]): RegExp {
  const kept = [...new Set(keep.filter((n) => typeof n === "string" && new RegExp(DATA_VENDOR_PATTERN.source).test(n)))].sort((x, y) => y.length - x.length);
  return kept.length ? new RegExp(`(${kept.map(escaped).join("|")})|${DATA_VENDOR_PATTERN.source}`, "g") : new RegExp(DATA_VENDOR_PATTERN.source, "g");
}

/**
 * A sentence with no data vendor named: each name becomes "the data source".
 * A company in `keep` (the report's own companies) is a name, not a source.
 */
export function withoutDataVendors(text: string, keep: readonly string[] = []): string {
  const pattern = vendorOrKeptName(keep);
  const hasKept = keep.length > 0 && pattern.source.startsWith("(");
  return text
    .replace(pattern, (...args: Array<string | number | undefined>) => {
      const m = String(args[0]);
      if (hasKept && args[1]) return m;
      const offset = Number(args[hasKept ? 2 : 1]);
      const whole = String(args[hasKept ? 3 : 2]);
      const before = whole.slice(0, offset);
      // "the RivalIQ totals" reads "the data source totals", never "the the data source".
      if (/\bthe\s+$/i.test(before)) return "data source";
      return offset === 0 || /[.!?:]\s+$/.test(before) ? "The data source" : NEUTRAL_SOURCE;
    })
    .replace(/\b(the data source)(?:,? and the data source)+/gi, "$1");
}

/** Every narrative string of an analysis through withoutDataVendors; what is not a string, and the keys above, are left as they are. */
export function withoutVendorsIn<T>(value: T, key = "", keep: readonly string[] = []): T {
  if (typeof value === "string") return (NOT_NARRATIVE.has(key) ? value : withoutDataVendors(value, keep)) as T;
  if (Array.isArray(value)) return value.map((v) => withoutVendorsIn(v, key, keep)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutVendorsIn(v, k, keep)])) as T;
  return value;
}

/**
 * Sentences that narrate the team's internal review of the competitive gaps:
 * which gaps were endorsed or suppressed, the "suggested plays", the account
 * team. The prompt uses those lists to steer the report, and a model sometimes
 * wrote about them ("No gaps were endorsed this period, so recommendations
 * address all three suggested plays"). Ordinary words stay: a creator's
 * endorsement, reach a platform suppressed.
 */
const PROCESS_NOTE: readonly RegExp[] = [
  /\baccount team\b/i,
  /\bsuggested plays?\b/i,
  /\b(?:endorsed|suppressed)_gaps\b/i,
  /\b(?:un)?(?:endorsed|suppressed)\s+(?:competitive\s+)?(?:gaps?|plays?|suggestions?|opportunit(?:y|ies)|ideas?)\b/i,
  // "endorsed" is the team's word; "suppressed" is also an ordinary one (an algorithm suppressing an opportunity), so it needs the team around it (QA 8 Dec 2026, G8-05).
  /\b(?:gaps?|plays?|suggestions?|opportunit(?:y|ies))\b[^.!?]{0,40}?\b(?:were|was|been|is|are|got)\s+(?:not\s+)?endorsed\b/i,
  /\b(?:gaps?|plays?|suggestions?|opportunit(?:y|ies))\b[^.!?]{0,40}?\b(?:were|was|been|is|are|got)\s+(?:not\s+)?suppressed\b\s*(?:by\s+(?:the|your|our)\s+team\b|(?:this|last)\s+(?:period|month|review)\b)/i,
  /\b(?:endorsed|suppressed|endorsement|suppression)\b[^.!?]{0,40}?\bby\s+(?:the|your|our)\s+team\b/i,
  /\bthe team(?:'s)?\s+(?:has\s+|had\s+)?(?:endorsed|suppressed|endorsements?|suppressions?|review(?:ed)?)\b/i,
];

/**
 * A client-facing text without the sentences that narrate the team's review
 * (PROCESS_NOTE); "" when every sentence did. QA 2 Dec 2026, L3.
 */
export function withoutProcessNotes(text: string): string {
  if (!PROCESS_NOTE.some((p) => p.test(text))) return text;
  // Sentences with the space after each, so paragraphs keep their breaks.
  const parts = text.split(/((?<=[.!?])\s+)/);
  let out = "";
  for (let i = 0; i < parts.length; i += 2) {
    if (!PROCESS_NOTE.some((p) => p.test(parts[i]))) out += parts[i] + (parts[i + 1] ?? "");
  }
  return out.trim();
}

/**
 * The names of the companies a monthly report is about, for shownSocial's `companyNames`: each source is a name, or
 * an object holding a client_name, a list of companies or competitors (or aggregates.companies) with their names.
 * A company called like a data source ("Sprout Social") keeps its name in the report's prose (QA 8 Dec 2026, G8-04).
 */
export function reportCompanyNames(...sources: unknown[]): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => { if (typeof v === "string" && v.trim()) out.add(v.trim()); };
  const list = (v: unknown) => { if (Array.isArray(v)) for (const c of v) add(typeof c === "string" ? c : (c as { name?: unknown } | null)?.name); };
  for (const src of sources) {
    if (typeof src === "string") add(src);
    else if (src && typeof src === "object") {
      const o = src as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      add(o.client_name); list(o.companies); list(o.competitors); list(o.aggregates?.companies); list(o.competitive_context?.companies); list(o.competitive_context?.competitors);
    }
  }
  return [...out];
}

/** A monthly report's text as any reader sees it: no data vendor named (a company in `keep`, the report's own companies, is a name and stays), no sentence about the team's review. */
export function clientText(text: string, keep: readonly string[] = []): string {
  return withoutProcessNotes(withoutDataVendors(text, keep));
}

/** Every narrative string through clientText; a string left empty leaves its list. */
function clientTextIn<T>(value: T, key = "", keep: readonly string[] = []): T {
  if (typeof value === "string") return (NOT_NARRATIVE.has(key) ? value : clientText(value, keep)) as T;
  if (Array.isArray(value)) {
    return value.map((v) => clientTextIn(v, key, keep)).filter((v, i) => !(typeof v === "string" && !v && value[i])) as T;
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clientTextIn(v, k, keep)])) as T;
  return value;
}

/**
 * The parts of a monthly report's analysis that are the model's prose about
 * the period. The post copy it drafts (the content calendar) is the client's
 * own voice and is left as written.
 */
const SOCIAL_PROSE = ["sprout_performance_analysis", "competitive_takeaways", "industry_trends_analysis", "tiktok_trends_analysis", "instagram_trends_analysis"];

/**
 * A monthly report's analysis as every reader shows it: its prose with no data
 * vendor named and no sentence about the team's review of gaps (QA 2 Dec 2026,
 * R1-06 and L3). Used by the report page for the parts it reads directly.
 */
export function clientSafeAnalysis<T>(aiAnalysis: T, keep: readonly string[] = []): T {
  if (!aiAnalysis || typeof aiAnalysis !== "object" || Array.isArray(aiAnalysis)) return aiAnalysis;
  const ai = aiAnalysis as Record<string, unknown>;
  return { ...ai, ...Object.fromEntries(SOCIAL_PROSE.filter((k) => k in ai).map((k) => [k, clientTextIn(ai[k], k, keep)])) } as T;
}

/**
 * What a piece of text rests on: the basis of each fact it cites, in the
 * order cited, skipping an id it doesn't know. Staff also see where each
 * fact's figures come from; a client never does.
 */
export function basedOn(facts: Fact[] | null | undefined, ids: string[] | null | undefined, staff = false): string {
  const byId = new Map((facts ?? []).map((f) => [f.id, f]));
  return (ids ?? []).map((id) => byId.get(id)).filter((f): f is Fact => !!f?.basis)
    .map((f) => (staff && f.sources?.length ? `${f.basis}, from ${[...new Set(f.sources)].map((s) => SOURCE_NAMES[s] ?? s).join(" and ")}` : f.basis))
    .join("; ");
}

/** A report's own list as text: a string as it is, an object (an older report's {claim, evidence}) as its string values. */
const strings = (x: unknown): string[] => (Array.isArray(x)
  ? x.map((v) => (typeof v === "string" ? v : v && typeof v === "object" ? Object.values(v as Record<string, unknown>).filter((t) => typeof t === "string").join(": ") : "")).filter((t) => !!t.trim())
  : []);
const own = (texts: string[]): ShownText[] => texts.map((text) => ({ text, basedOn: "" }));

export interface ShownSocial {
  /** The period's summary; null when neither the insights nor the report has one. */
  summary: ShownText | null;
  insights: ShownText[];
  recommendations: ShownText[];
  /** How the report answers the competitive picture: always the report's own (the insights carry none). */
  takeaways: string[];
  /** The report's analysis with the insights' fields in place, for a reader that passes it on whole. */
  analysis: Any | null;
}

/** A monthly report's summary, insights and recommendations as shown, from its analysis and its insights row. */
export function shownSocial(aiAnalysis: unknown, row: ShownInsightsRow | null | undefined, opts: { staff?: boolean; companyNames?: readonly string[] } = {}): ShownSocial {
  // QA 2 Dec 2026, R1-06 and L3: every reader gets the report's prose with no
  // data vendor named and no sentence about the team's review of gaps, as
  // shownCompetitive does for the competitive report: staff export the PDF
  // the client receives.
  // A company of the report (the client, a competitor) called like a data source stays called that, as shownCompetitive keeps its companies' names (QA 8 Dec 2026, G8-04).
  const keep = opts.companyNames ?? [];
  const ai: Any = aiAnalysis && typeof aiAnalysis === "object" ? clientSafeAnalysis(aiAnalysis, keep) : null;
  const perf: Any = ai?.sprout_performance_analysis ?? {};
  const fields = row?.fields?.kind === "social" ? row.fields : null;
  const word = (c: Cited): ShownText => ({ text: clientText(c.text, keep), basedOn: basedOn(row?.facts, c.facts, opts.staff) });
  const said = (t: ShownText) => !!t.text;
  const ownSummary = typeof perf.month_over_month_summary === "string" && perf.month_over_month_summary.trim() ? perf.month_over_month_summary : null;
  const fieldSummary = fields?.summary?.text ? word(fields.summary) : null;
  const summary = fieldSummary?.text ? fieldSummary : ownSummary ? { text: ownSummary, basedOn: "" } : null;
  const insights = fields?.insights?.length ? fields.insights.map(word).filter(said) : own(strings(perf.key_insights));
  // QA 22 Nov 2026 (P48-02): an answer with no recommendations ([] is truthy) leaves the report's own in place, as for insights.
  const recommendations = fields?.recommendations?.length ? fields.recommendations.map(word).filter(said) : own(strings(perf.pillar_alignment?.recommendations));
  const analysis = ai && fields
    ? {
      ...ai,
      sprout_performance_analysis: {
        ...perf,
        ...(fieldSummary?.text ? { month_over_month_summary: fieldSummary.text } : {}),
        ...(fields.insights?.length ? { key_insights: insights.map((i) => i.text) } : {}),
        ...(fields.recommendations?.length ? { pillar_alignment: { ...(perf.pillar_alignment ?? {}), recommendations: recommendations.map((r) => r.text) } } : {}),
      },
    }
    : ai;
  return { summary, insights, recommendations, takeaways: strings(ai?.competitive_takeaways), analysis };
}

export interface ShownCompetitive {
  /**
   * The report as every reader reads it: normalized, through the evidence
   * limits, with its summary and gaps the insights' where it has them.
   */
  report: Any;
  /** The summary as paragraphs, each with what it rests on; the report's own is one paragraph resting on nothing shown. */
  summary: ShownText[];
  /** The gaps shown (the report's ai_analysis.gaps_for_client), before the team's verdicts. */
  gaps: ShownGap[];
}

const PER_THOUSAND = " per 1,000 followers";

/**
 * Insights stored before 10 Dec 2026 write a followers-basis report's engagement rate as a percent ("11.2%") when it
 * is per 1,000 followers, as the report's own tiles say (QA 31 Dec 2026, 42 stored reports; facts.ts writes it right
 * since). The figure is right and only its unit is not, so the unit is read as what it is: in each rate fact, and in
 * the words wherever they write a rate fact's figure. A figure that is also a true percent of another fact stays.
 */
function withRateUnits(row: ShownInsightsRow | null | undefined, basis: unknown): ShownInsightsRow | null | undefined {
  const isRate = (f: Fact) => f.metric === "compared_rate" && f.unit === "percent";
  if (basis !== "followers" || row?.fields?.kind !== "competitive" || !Array.isArray(row.facts) || !row.facts.some(isRate)) return row;
  // A percent as facts.ts writes it: two decimals under 10, one from there.
  const written = (n: unknown): string[] => (typeof n === "number" && Number.isFinite(n) ? [String(Math.abs(n) < 10 ? Math.round(n * 100) / 100 : Math.round(n * 10) / 10)] : []);
  const rates = new Set(row.facts.filter(isRate).flatMap((f) => [f.value, f.leaderValue, f.median].flatMap(written)));
  for (const f of row.facts) {
    if (isRate(f)) continue;
    const percents = [f.percent == null ? null : Math.abs(f.percent), ...(f.unit === "percent" ? [f.value, f.leaderValue, f.median] : [])];
    for (const p of percents.flatMap(written)) rates.delete(p);
  }
  const words = (text: string) => String(text ?? "").replace(/(\d[\d,]*(?:\.\d+)?)%/g, (whole, n: string) => (rates.has(String(Number(n.replace(/,/g, "")))) ? `${n}${PER_THOUSAND}` : whole));
  const all = (text: string) => String(text ?? "").replace(/(\d)%/g, `$1${PER_THOUSAND}`);
  return {
    ...row,
    facts: row.facts.map((f) => (isRate(f) ? { ...f, unit: "per_thousand_followers" as const, sentence: all(f.sentence), basis: all(f.basis) } : f)),
    fields: {
      ...row.fields,
      summary: (row.fields.summary ?? []).map((c) => ({ ...c, text: words(c.text) })),
      gaps: row.fields.gaps ? row.fields.gaps.map((g) => ({ ...g, gap: words(g.gap), why_it_matters: words(g.why_it_matters), suggested_play: words(g.suggested_play) })) : null,
    },
  };
}

/** A competitive report as shown, from its stored data and its insights row. */
export function shownCompetitive(reportData: unknown, stored: ShownInsightsRow | null | undefined, opts: { staff?: boolean } = {}): ShownCompetitive {
  const normalized: Any = normalizedCompetitiveMetrics(reportData);
  const row = withRateUnits(stored, normalized?.aggregates?.metric_basis);
  const fields = row?.fields?.kind === "competitive" ? row.fields : null;
  const companyNames: string[] = (Array.isArray(normalized?.aggregates?.companies) ? normalized.aggregates.companies : []).map((c: Any) => c?.name).filter((n: unknown) => typeof n === "string");
  const paragraphs: ShownText[] = (fields?.summary ?? []).filter((c) => c?.text)
    .map((c) => ({ text: withoutDataVendors(c.text, companyNames), basedOn: basedOn(row?.facts, c.facts, opts.staff) }));
  const joined = paragraphs.map((p) => p.text).join("\n\n");
  const insightGaps: ShownGap[] | null = fields?.gaps
    ? fields.gaps.map((g) => ({ gap: g.gap, platform: g.platform, why_it_matters: g.why_it_matters, suggested_play: g.suggested_play, based_on: basedOn(row?.facts, g.facts, opts.staff) }))
    : null;
  const overlaid = fields && (joined || insightGaps)
    ? {
      ...normalized,
      ai_analysis: { ...(normalized.ai_analysis ?? {}), ...(joined ? { executive_summary: joined } : {}), ...(insightGaps ? { gaps_for_client: insightGaps } : {}) },
    }
    : normalized;
  // The insights' summary is worked out from the figures the report shows, so it
  // stands in place of the one the limits write from them; the limits still
  // withhold it when the client has no posts.
  const limited: Any = withCompetitiveEvidenceLimits(overlaid, { keepSummary: !!joined });
  // No narrative names a data vendor, for any reader: staff export the PDF the client receives.
  const report: Any = limited?.ai_analysis ? { ...limited, ai_analysis: withoutVendorsIn(limited.ai_analysis, "", companyNames) } : limited;
  const ai: Any = report?.ai_analysis ?? {};
  const shownSummary = typeof ai.executive_summary === "string" ? ai.executive_summary : "";
  const summary = joined && shownSummary === withoutDataVendors(joined, companyNames) ? paragraphs : shownSummary ? [{ text: shownSummary, basedOn: "" }] : [];
  const gaps: ShownGap[] = Array.isArray(ai.gaps_for_client) ? ai.gaps_for_client : [];
  return { report, summary, gaps };
}
