/**
 * The Dashboard's one-screen status for a client (Lital, 13 Oct: "an overview
 * of the client's status on all accounts, kind of like a snapshot of their
 * performance, competitors, etc, very high-level, not another duplicated
 * analytics view, with action items if there are any relevant").
 *
 * Pure functions over rows the Dashboard already reads: the latest monthly
 * report, the latest competitive context, the coming week's calendar posts
 * and their media. Every line is a fact from those rows; nothing is invented.
 */

import { inWeek, type WeekWindow } from "@/lib/weekWindow";
import { mondayOf, weekCountLabel } from "@/lib/calendarPosts";
import { canAct, type Viewer, type Work } from "@/lib/whoActs";

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export interface HeadlineMetric { key: string; label: string; current: number; percent: number | null }

const METRIC_ORDER: Array<[string, string]> = [
  ["impressions", "Impressions"],
  ["reactions", "Reactions"],
  ["engagements", "Engagements"],
  ["link_clicks", "Link clicks"],
  ["video_views", "Video views"],
  ["comments", "Comments"],
  ["shares", "Shares"],
];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The report's own month-over-month figures: up to three headline metrics, and how many of all measures that have a previous value rose. */
export function reportHeadline(reportData: unknown): { metrics: HeadlineMetric[]; rose: number; total: number } | null {
  type Change = { current?: unknown; previous?: unknown; percent?: unknown };
  const rd = (Array.isArray(reportData) ? reportData[0] : reportData) as { sprout_performance?: { month_comparison?: { changes?: Record<string, Change> } } } | null;
  const changes = rd?.sprout_performance?.month_comparison?.changes;
  if (!changes || typeof changes !== "object") return null;
  const metrics: HeadlineMetric[] = [];
  for (const [key, label] of METRIC_ORDER) {
    const c = changes[key];
    if (!c || !finite(c.current)) continue;
    metrics.push({ key, label, current: c.current as number, percent: finite(c.percent) ? c.percent : null });
    if (metrics.length === 3) break;
  }
  // Every measure with a current and a previous value counts, one that rose from zero too (it has no percent).
  const compared = Object.values(changes).filter((c): c is Change & { current: number; previous: number } => !!c && finite(c.current) && finite(c.previous));
  if (!metrics.length) return null;
  return { metrics, rose: compared.filter((c) => c.current > c.previous).length, total: compared.length };
}

export interface Standing { shareOfVoice: number | null; competitors: string[]; ahead: string[]; behind: string[] }

/**
 * How a dimension reads in "Ahead on … / Behind on …". The scorecard's
 * "Engagement" is the period's total engagements (factualDimensions); the
 * reports lead with the engagement rate, so the total is named as a total
 * (QA, 19 Nov 2026: Bader Law read "Behind on engagement" beside a report
 * whose rate led its peers).
 */
const dimensionWords = (dimension: string) => (dimension === "Engagement" ? "total engagement" : dimension.toLowerCase());

/**
 * Where the client stands against its competitors, from the competitive
 * context (buildCompetitiveContext). The engagement rate is compared too,
 * against the average of the competitors that have one, as the report's rate
 * tile does (CompetitiveSnapshot).
 */
export function competitiveStanding(ctx: {
  share_of_voice_pct?: number | null;
  /** How many competitors posted in the period. With none, their cadence and engagement are zeros and say nothing about the client. */
  competitors_posted?: number;
  competitors?: Array<{ name: string; engagement_rate_avg?: number | null }>;
  client?: { engagement_rate_avg?: number | null } | null;
  benchmark_dimensions?: Array<{ dimension: string; client: number; competitor_avg: number }>;
} | null): Standing | null {
  if (!ctx) return null;
  const dims = (ctx.benchmark_dimensions || [])
    .filter((d) => finite(d.client) && finite(d.competitor_avg) && (ctx.competitors_posted !== 0 || d.dimension === "Audience"))
    .map((d) => ({ name: dimensionWords(d.dimension), client: d.client, competitor_avg: d.competitor_avg }));
  const rates = (ctx.competitors || []).map((c) => c.engagement_rate_avg).filter(finite);
  const own = ctx.client?.engagement_rate_avg;
  if (finite(own) && rates.length) dims.unshift({ name: "engagement rate", client: own, competitor_avg: rates.reduce((a, b) => a + b, 0) / rates.length });
  return {
    shareOfVoice: finite(ctx.share_of_voice_pct) ? ctx.share_of_voice_pct : null,
    competitors: (ctx.competitors || []).map((c) => c.name).filter(Boolean),
    ahead: dims.filter((d) => d.client > d.competitor_avg).map((d) => d.name),
    behind: dims.filter((d) => d.client < d.competitor_avg).map((d) => d.name),
  };
}

export interface WeekPost { id: string; post_key: string; post_date: string; platform: string; source: string; copy: string; format?: string | null; also_on?: string | null }
export interface PostMedia { calendar_post_key: string | null; is_selected: boolean | null; is_approved: boolean | null; media_urls: string[] | null }

export interface ContentWeek {
  /** Posts this week, Monday to Sunday: the number the calendar shows as "N posts this week". */
  planned: number;
  /** The same count in the week band's words, Stories apart: "13 posts and 7 Stories this week". */
  plannedLabel: string;
  designed: number;
  approved: number;
  /** Posts from today to Sunday with copy and no chosen design, soonest first. */
  withoutDesign: WeekPost[];
  /** Posts in the next three days that nobody has approved and that are not in Sprout yet. */
  unapprovedSoon: WeekPost[];
}

/**
 * This week of the calendar (Monday to Sunday in the client's time zone), matched to its media by post key in code.
 * `sentToSprout` says whether a post is already a draft in Sprout, as the calendar reads it (scheduledFor).
 */
export function contentWeek(posts: WeekPost[], media: PostMedia[], week: WeekWindow, sentToSprout: (p: WeekPost) => boolean = () => false): ContentWeek {
  const soon = addDays(week.today, 2);
  const sorted = [...posts].sort((a, b) => a.post_date.localeCompare(b.post_date));
  const thisWeek = sorted.filter((p) => inWeek(p.post_date, week));
  // A post with no copy yet isn't ready to design or approve.
  const upcoming = sorted.filter((p) => p.post_date >= week.today && p.copy.trim());
  const byKey = new Map<string, PostMedia[]>();
  for (const m of media) {
    if (!m.calendar_post_key) continue;
    byKey.set(m.calendar_post_key, [...(byKey.get(m.calendar_post_key) || []), m]);
  }
  const designed = (p: WeekPost) => (byKey.get(p.post_key) || []).some((m) => m.is_selected && (m.media_urls?.length ?? 0) > 0);
  const approved = (p: WeekPost) => (byKey.get(p.post_key) || []).some((m) => m.is_approved);
  return {
    planned: thisWeek.length,
    plannedLabel: weekCountLabel(thisWeek, true),
    designed: thisWeek.filter(designed).length,
    approved: thisWeek.filter(approved).length,
    withoutDesign: upcoming.filter((p) => p.post_date <= week.end && !designed(p)),
    // QA 2 Dec 2026, F2-09: a post sent to Sprout is past approval here, as on the calendar, where "Draft in
    // Sprout" comes before "Approved" (resolvePostStatus). Sending never marks it approved, so it was asked for
    // approval on the Dashboard for good, with nothing on the calendar to press.
    unapprovedSoon: upcoming.filter((p) => p.post_date <= soon && !approved(p) && !sentToSprout(p)),
  };
}

export interface ActionItem {
  key: Work;
  text: string;
  tone: "attention" | "info";
  /** Whether the person looking can do this (canAct). One who cannot reads it as a status line, with no link. */
  canAct: boolean;
  /** Where it is done, for one who can do it. */
  href?: string;
}

const s = (n: number) => (n === 1 ? "" : "s");

/**
 * What needs doing, most urgent first: posts to approve or design, the
 * competitor topics and the endorsed tests. Work the product runs on its own
 * (reports, tracking, the first analysis) is never an item: it runs without
 * anyone, so there is nothing to ask. A scheduled report that does not finish
 * runs again on its own (run-scheduled-jobs/dispatch.ts).
 *
 * QA 2 Dec 2026, F2-02: each item says who can act on it, by the rule the
 * calendar shows its controls with (canAct, whoActs.ts). The person who can
 * gets the to-do, linked to where it is done; one who cannot (a client, or
 * staff previewing as one) gets the fact as a calm status line. A client was
 * asked to approve posts on a calendar that gives them nothing to press.
 */
export function actionItems(args: {
  clientId: string;
  viewer: Viewer;
  week: WeekWindow;
  content: ContentWeek;
  openTopics: number;
  endorsedTests: number;
  /** The client's design setup is confirmed, so designs are made and chosen on request (design_brand_settings). */
  designsReady?: boolean;
}): ActionItem[] {
  const { clientId, viewer, content } = args;
  const can = (work: Work) => canAct(work, viewer, { designsReady: args.designsReady });
  const week = `/clients/${clientId}/calendar?week=${args.week.start}`;
  const items: ActionItem[] = [];
  if (content.unapprovedSoon.length) {
    const n = content.unapprovedSoon.length;
    // QA 22 Nov 2026: on a Saturday or Sunday the next three days reach into
    // next week, so the item opens the week of the soonest post it counts
    // (unapprovedSoon is soonest first), where that post is.
    const at = `/clients/${clientId}/calendar?week=${mondayOf(content.unapprovedSoon[0].post_date)}`;
    items.push(can("approve")
      ? { key: "approve", canAct: true, tone: "attention", href: at, text: `${n} post${s(n)} going out in the next three days ${n === 1 ? "is" : "are"} not approved yet.` }
      : { key: "approve", canAct: false, tone: "info", text: `${n} post${s(n)} go${n === 1 ? "es" : ""} out in the next three days; Moburst is finishing ${n === 1 ? "its" : "their"} approval.` });
  }
  if (content.withoutDesign.length) {
    const n = content.withoutDesign.length;
    // QA 2 Dec 2026, F2-01: the item counts today to Sunday, so it says "still to go this week"; it stands
    // beside the This week tile, which counts Monday to Sunday, and "this week" alone read as the same week.
    items.push(can("design")
      ? { key: "design", canAct: true, tone: "attention", href: week, text: `${n} post${s(n)} still to go this week ${n === 1 ? "has" : "have"} no design chosen yet.` }
      : { key: "design", canAct: false, tone: "info", text: `Moburst is finishing the design${s(n)} for ${n} post${s(n)} still to go this week.` });
  }
  if (args.openTopics > 0) {
    const n = args.openTopics;
    items.push(can("topics")
      ? { key: "topics", canAct: true, tone: "info", href: `/clients/${clientId}/competitive/feed`, text: `${n} topic${s(n)} competitors are posting about, ready for a take.` }
      : { key: "topics", canAct: false, tone: "info", text: `Moburst is reviewing ${n} topic${s(n)} competitors are posting about.` });
  }
  if (args.endorsedTests > 0) {
    const n = args.endorsedTests;
    items.push(can("tests")
      ? { key: "tests", canAct: true, tone: "info", href: `/clients/${clientId}/competitive/reports`, text: `${n} suggested test${s(n)} from the competitive analysis ${n === 1 ? "is" : "are"} in the content plan.` }
      : { key: "tests", canAct: false, tone: "info", text: `Moburst has added ${n} suggested test${s(n)} from the competitive analysis to the content plan.` });
  }
  return items;
}
