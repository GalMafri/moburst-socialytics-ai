// supabase/functions/deck-jobs/decks/strategy.ts
//
// A client's strategy as a deck (specs: docs/superpowers/specs/2026-11-03-strategy-v2-design.md, section 4, and
// 2026-12-29-slides-claude-context-lookback-design.md). People's versions of sections win, as on the page.

import { rankedChart, mixChart, type RankedRow } from "../deck/charts.ts";
import { deckBuilder, lines, paras, type Card, type Measure } from "../deck/builder.ts";
import type { DeckPlan } from "../deck/fill.ts";
import type { DeckSource } from "../deck/job.ts";
import { publicWindowLine, type PlatformFigures } from "../../_shared/strategy/basis.ts";
import { avoidSourceWords, dayWords, editShown, goalPace, targetLine, type Goal } from "../../_shared/strategy/sections.ts";
import { notNowKeys, pillarSectionKey, platformSectionKey, teamNotNow, withoutNotNow, withTeamNotNow, type Cadence } from "../../_shared/strategy/platforms.ts";
import type { CompanyFigures } from "../../_shared/strategy/publicRead.ts";
import { counted } from "./words.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

/** The stored strategy and people's versions, as the deck reads them. */
export interface DeckInput {
  client: string;
  written_at: string;
  sections: Record<string, unknown>;
  edits: Array<{ section_key: string; text: string; value?: unknown }>;
  platforms: Array<{ platform: string; state: string; cadence?: Cadence | null; figures?: PlatformFigures | null; competitors?: CompanyFigures[] }>;
  pillars: Array<{ name: string; share: number | null }>;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const items = (v: unknown): Any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const DAY = 86_400_000;

/** The deck's name in Drive: "Acme | Social Strategy | Nov 2026". */
export function deckName(client: string, writtenAt: string): string {
  const d = new Date(writtenAt);
  return `${client} | Social Strategy | ${d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
}

/** A section as the deck shows it: a person's version where there is one, else the product's. */
function shownOf(input: DeckInput) {
  const mine = new Map(input.edits.map((e) => [e.section_key, editShown(e.section_key, e, input.sections[e.section_key])]));
  return (key: string): unknown => {
    const v = mine.get(key);
    return v !== null && v !== undefined && v !== "" ? v : input.sections[key];
  };
}

const cadenceWords = (c: Cadence | null | undefined) => {
  if (!c || !(c.per_week > 0)) return "";
  const n = Math.round(c.per_week * 10) / 10;
  if (n >= 1) return `${counted(n, "post")} a week`;
  const every = Math.round(1 / c.per_week);
  return every <= 1 ? "1 post a week" : `1 post every ${every} weeks`;
};

/** A week's step without its own "Week 1:", which the card's title says. */
const withoutWeek = (step: string) => {
  const t = step.replace(/^week\s*\d+\s*[:.,-]\s*/i, "").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : step;
};

/** The brand against its competitors on the platform with the most to compare. */
function startRows(input: DeckInput): { platform: string; posts: RankedRow[]; engagement: RankedRow[] } | null {
  const candidates = input.platforms.filter((p) => p.state !== "not_now" && p.figures && p.figures.basis !== "none" && (p.competitors ?? []).length);
  const best = candidates.sort((a, b) => (b.competitors!.length - a.competitors!.length) || (b.figures!.posts - a.figures!.posts))[0];
  if (!best) return null;
  const f = best.figures!;
  const posts: RankedRow[] = [{ name: input.client, value: f.posts_per_week, brand: true }, ...best.competitors!.map((c) => ({ name: c.company, value: c.posts_per_week, brand: false }))];
  const engagement: RankedRow[] = f.median_engagement === null ? [] : [
    { name: input.client, value: f.median_engagement, brand: true },
    ...best.competitors!.filter((c) => c.median_engagement !== null).map((c) => ({ name: c.company, value: c.median_engagement as number, brand: false })),
  ];
  return { platform: best.platform, posts, engagement };
}

/** A platform's starting figures, one on a line. */
function figureLines(p: DeckInput["platforms"][number]): string {
  const f = p.figures;
  if (!f) return "No figures yet";
  if (f.basis === "none") return "No posts yet";
  const parts = [`${counted(Math.round(f.posts_per_week * 10) / 10, "post")} a week`];
  if (f.median_engagement !== null && f.basis !== "thin") parts.push(`${counted(f.median_engagement, "engagement")} per post`);
  if (f.rate !== null && f.rate_kind) parts.push(`${Math.round(f.rate * 1000) / 10}% per ${f.rate_kind}`);
  if (f.followers !== null) parts.push(counted(f.followers, "follower"));
  return parts.join("\n");
}

/** Every slide of the deck, in order, with its text and charts. */
export function planDeck(stored: DeckInput, measure: Measure): DeckPlan {
  // The team's not now list wins over the written states, as on the page (strategy/platforms.ts withTeamNotNow).
  const input: DeckInput = { ...stored, platforms: withTeamNotNow<DeckInput["platforms"][number]>(stored.platforms, teamNotNow(stored.edits, stored.sections)) };
  const notNow = notNowKeys(input.platforms);
  // Goals on a not now platform, and a not now platform in the audience's where, are left out (platforms.ts withoutNotNow).
  const shownAsStored = shownOf(input);
  const shown = (key: string) => withoutNotNow(key, shownAsStored(key), notNow);
  const deck = deckBuilder("strategy", measure);
  const from = input.written_at.slice(0, 10);
  const to = new Date(Date.parse(`${from}T00:00:00Z`) + 90 * DAY).toISOString().slice(0, 10);
  const asCards = (v: unknown, label: string, make: () => Card[]): Card[] => (typeof v === "string" ? (v ? [{ label, body: v }] : []) : make());

  deck.cover(input.client, "Social Strategy", `Our plan for ${dayWords(from)} to ${dayWords(to)}`);
  deck.section(`Our social strategy for ${input.client}`);

  const goals = shown("goals");
  deck.cards("Strategy | The Plan", `What we commit to by ${dayWords(to)}`, asCards(goals, "Our Goals", () => items((goals as Any)?.items).map((g: Goal) => ({
    label: str(g.title), body: paras([g.metric ? targetLine(g, goalPace(g, input.platforms)) : "", str(g.why) ? `Why: ${str(g.why)}` : ""]),
  }))), { max: 4 });

  const live = input.platforms.filter((p) => p.state !== "not_now");
  const measures = shown("measures");
  const basis = publicWindowLine(live.map((p) => p.figures ?? { basis: "none" as const }), { start: new Date(Date.parse(input.written_at) - 90 * DAY).toISOString().slice(0, 10), end: from });
  deck.cards("Strategy | Where We Start", basis || "Our starting point on each platform", [
    ...live.map((p) => ({ label: p.platform, body: figureLines(p) })),
    ...(typeof measures === "string" && measures ? [{ label: "How We Measure", body: measures }] : []),
  ]);
  const start = startRows(input);
  if (start) {
    deck.chart("Strategy | Against Competitors", basis || "Our starting point against the brands we follow", "start", rankedChart("strategy", [
      { title: `${start.platform}: posts a week`, rows: start.posts }, { title: `${start.platform}: engagement per post`, rows: start.engagement },
    ], measure));
  }

  const audience = shown("audience");
  const positioning = shown("positioning");
  deck.cards("Strategy | Audience", "Who we write for", asCards(audience, "Who We Write For", () => [
    { label: "Who We Write For", body: str((audience as Any)?.who) },
    { label: "What They Want", body: lines(strs((audience as Any)?.wants)) },
    { label: "Where We Reach Them", body: lines(strs((audience as Any)?.where)) },
  ].filter((c) => c.body)), { max: 3 });
  deck.cards("Strategy | Positioning", "The angle we own", asCards(positioning, "Our Position", () => [
    { label: "Our Position", body: str((positioning as Any)?.statement) },
    ...items((positioning as Any)?.points).map((p) => ({ label: str(p.vs) ? `Against ${str(p.vs)}` : "Against the Field", body: str(p.point) })),
  ].filter((c) => c.body)), { max: 4 });

  const pillarCards: Card[] = [];
  const mix: Array<{ name: string; current: number | null; planned: number }> = [];
  for (const p of input.pillars) {
    const v = shown(pillarSectionKey(p.name));
    if (typeof v === "string") { if (v) pillarCards.push({ label: p.name, body: v }); continue; }
    if (!v || typeof v !== "object") continue;
    const planned = Number((v as Any).planned_share);
    if (Number.isFinite(planned)) mix.push({ name: p.name, current: p.share ?? null, planned });
    pillarCards.push({ label: p.name, body: paras([str((v as Any).purpose), strs((v as Any).formats).length ? `Formats: ${strs((v as Any).formats).join(", ")}` : "", Number.isFinite(planned) ? `Planned share: ${planned}%` : ""]) });
  }
  deck.cards("Strategy | Content Pillars", "What we talk about for the next 90 days", pillarCards);
  deck.chart("Strategy | Content Mix", "Each pillar's share of our posts", "mix", mixChart("strategy", mix, measure));

  // One set of cards per platform posting now or new, and the first four weeks of a new one.
  const goalItems = items((goals as Any)?.items) as Goal[];
  for (const p of live) {
    const state = p.state === "posting" ? "posting" : "new";
    const v = shown(platformSectionKey(p.platform, state));
    const goal = goalItems.find((g) => g.platform === p.platform && g.metric);
    const cards = asCards(v, "Our Plan", () => [
      { label: "Our Role", body: paras([str((v as Any)?.role), cadenceWords(p.cadence) ? `Cadence: ${cadenceWords(p.cadence)}` : "", goal ? `Measure: ${targetLine(goal, goalPace(goal, input.platforms))}` : ""]) },
      { label: "What We Post", body: lines(strs((v as Any)?.post)) },
      { label: "How We Check", body: paras([str((v as Any)?.checks?.day_30) ? `At 30 days: ${str((v as Any).checks.day_30)}` : "", str((v as Any)?.checks?.day_90) ? `At 90 days: ${str((v as Any).checks.day_90)}` : ""]) },
    ].filter((c) => c.body));
    deck.cards(`Platforms | ${p.platform}`, state === "posting" ? `What we post on ${p.platform} and how we check it` : `How we start on ${p.platform}`, cards, { max: 3 });
    const weeks = state === "new" && v && typeof v === "object" ? strs((v as Any).first_30) : [];
    if (weeks.length === 4) deck.cards("Platforms | First 30 Days", `How we launch ${p.platform}, week by week`, weeks.map((body, i) => ({ label: `Week ${i + 1}`, body: withoutWeek(body) })), { max: 4 });
  }

  const avoid = shown("avoid");
  deck.cards("Strategy | What We Avoid", "Patterns we stop", asCards(avoid, "What We Avoid", () => items((avoid as Any)?.items).map((a) => ({ label: avoidSourceWords(str(a.source)), body: str(a.pattern) }))));
  deck.close();
  return deck.plan();
}

export const strategySource: DeckSource = {
  table: "content_strategy_exports",
  async plan(db, row, measure) {
    const [{ data: s, error: sErr }, { data: edits, error: eErr }, { data: client, error: cErr }] = await Promise.all([
      db.from("content_strategies").select("sections, platforms, pillars, written_at").eq("client_id", row.client_id).maybeSingle(),
      db.from("content_strategy_edits").select("section_key, text, value").eq("client_id", row.client_id),
      db.from("clients").select("name").eq("id", row.client_id).maybeSingle(),
    ]);
    if (sErr || eErr || cErr) throw new Error(`Could not read the strategy: ${(sErr ?? eErr ?? cErr).message}`);
    if (!s?.written_at || !client) return null;
    return {
      name: deckName(String(client.name), String(s.written_at)),
      plan: planDeck({
        client: String(client.name), written_at: String(s.written_at), sections: s.sections ?? {}, edits: edits ?? [],
        platforms: Array.isArray(s.platforms) ? s.platforms : [], pillars: Array.isArray(s.pillars) ? s.pillars : [],
      }, measure),
    };
  },
};
