// supabase/functions/_shared/strategy/prompt.ts
//
// The client's content strategy as the weekly calendar planner reads it
// (spec: docs/superpowers/specs/2026-11-02-content-strategy-tab-design.md,
// "The calendar planner"): goals, audience, positioning, pillars, the
// platforms the client posts on now and what to avoid, with people's versions
// wherever they edited a section. New platforms are left out, since their
// posts need a live account first; measures and the not now list are for the
// team. A client with no strategy gets "", so its prompts stay as they were.
// A version 2 strategy (fields, 3 Nov) reads as the same plain lines the
// writer and people's versions use (sections.ts), under the same cap.

import { clip } from "../trends/text.ts";
import { pillarSectionKey, plannedPlatforms, platformSectionKey, teamNotNow, withTeamNotNow } from "./platforms.ts";
import type { StrategyPlatformPlan } from "../calendar/evidence.ts";
import { editShown, sectionLines } from "./sections.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const STRATEGY_BLOCK_CHARS = 4000;

export interface StoredStrategy {
  /** Null while the row holds only a write under way: no strategy yet. */
  written_at?: string | null;
  /** Text per section (2 Nov) or fields per section (3 Nov). */
  sections: Record<string, unknown> | null;
  platforms: Array<{ platform: string; state: string; cadence?: { per_week?: unknown; source?: unknown } | null }> | null;
  pillars: Array<{ name: string }> | null;
}

/** At most n characters, cut at the last line that fits when one ends in the last quarter. */
function capped(text: string, n: number): string {
  if (text.length <= n) return text;
  const cut = clip(text, n);
  const at = cut.lastIndexOf("\n");
  return (at > n * 0.75 ? cut.slice(0, at) : cut).trimEnd();
}

/** The block from a stored strategy and people's versions of its sections. */
export function strategyBlock(s: StoredStrategy, edits: Array<{ section_key: string; text: string; value?: unknown }>): string {
  // The team's not now list wins over the written states (platforms.ts withTeamNotNow).
  const platforms = withTeamNotNow<NonNullable<StoredStrategy["platforms"]>[number]>(s.platforms, teamNotNow(edits, s.sections));
  // A posts-a-week goal states its platform's planned pace, as on the page and in the deck (sections.ts goalPace).
  const lines = (key: string, value: unknown) => sectionLines(key, value, { platforms });
  const mine = new Map(edits.map((e) => [e.section_key, lines(e.section_key, editShown(e.section_key, e, s.sections?.[e.section_key]))] as const).filter(([, l]) => l));
  const text = (key: string) => mine.get(key) ?? lines(key, s.sections?.[key]);
  const oneLine = (t: string) => t.replace(/\s*\n+\s*/g, " ");
  const part = (title: string, body: string) => (body ? `${title}:\n${body}` : "");
  const pillars = (s.pillars ?? []).map((p) => ({ name: p.name, text: text(pillarSectionKey(p.name)) })).filter((p) => p.text);
  const posting = platforms.filter((p) => p.state === "posting").map((p) => ({ name: p.platform, text: text(platformSectionKey(p.platform, "posting")) })).filter((p) => p.text);
  const block = [
    "The client's content strategy, as the team keeps it:",
    part("Goals", text("goals")),
    part("Audience", text("audience")),
    part("Positioning", text("positioning")),
    part("Pillars", pillars.map((p) => `- ${p.name}: ${oneLine(p.text)}`).join("\n")),
    part("Platforms it posts on now", posting.map((p) => `- ${p.name}: ${oneLine(p.text)}`).join("\n")),
    part("What to avoid", text("avoid")),
  ].filter(Boolean).join("\n");
  return capped(block, STRATEGY_BLOCK_CHARS);
}

/** The client's strategy for the planner's prompts; "" when it has none. */
export async function strategyPromptBlock(db: Db, clientId: string): Promise<string> {
  const { data: s, error } = await db.from("content_strategies").select("sections, platforms, pillars, written_at").eq("client_id", clientId).maybeSingle();
  if (error) throw new Error(`Could not read the content strategy: ${error.message}`);
  if (!s?.written_at) return "";
  const { data: edits, error: editsError } = await db.from("content_strategy_edits").select("section_key, text, value").eq("client_id", clientId);
  if (editsError) throw new Error(`Could not read the team's versions of the strategy: ${editsError.message}`);
  return strategyBlock(s, edits ?? []);
}

/**
 * The platforms the client's written strategy plans, with the team's not now
 * list applied (platforms.ts plannedPlatforms), for the weekly plan's rhythm
 * (evidence.ts resolveRhythm). Null when the client has no written strategy
 * or it names no platform, so the rhythm is worked out as before.
 */
export async function strategyPlatforms(db: Db, clientId: string): Promise<StrategyPlatformPlan[] | null> {
  const { data: s, error } = await db.from("content_strategies").select("sections, platforms, written_at").eq("client_id", clientId).maybeSingle();
  if (error) throw new Error(`Could not read the content strategy: ${error.message}`);
  if (!s?.written_at || !Array.isArray(s.platforms) || !s.platforms.length) return null;
  const { data: edits, error: editsError } = await db.from("content_strategy_edits").select("section_key, text, value").eq("client_id", clientId).eq("section_key", "not_now");
  if (editsError) throw new Error(`Could not read the team's versions of the strategy: ${editsError.message}`);
  const planned = plannedPlatforms(s.platforms, teamNotNow(edits, s.sections));
  return planned.length ? planned : null;
}

export const DESIGN_STRATEGY_CHARS = 1500;
const DESIGN_SECTIONS = ["audience", "positioning", "avoid"];

/**
 * The part of the strategy a design is planned against (Social AI sync, 18 Nov
 * 2026: the strategy as a lasting reference for designs): audience,
 * positioning and what to avoid, with people's versions where they edited
 * them. "" when the client has no strategy or it cannot be read, so a design
 * is never held up by it.
 */
export async function designStrategyBlock(db: Db, clientId: string): Promise<string> {
  try {
    const { data: s, error } = await db.from("content_strategies").select("sections, written_at").eq("client_id", clientId).maybeSingle();
    if (error || !s?.written_at) return "";
    const { data: edits } = await db.from("content_strategy_edits").select("section_key, text, value").eq("client_id", clientId).in("section_key", DESIGN_SECTIONS);
    const sections = Object.fromEntries(DESIGN_SECTIONS.map((k) => [k, s.sections?.[k]]).filter(([, v]) => v !== undefined));
    const block = strategyBlock({ sections, platforms: [], pillars: [] }, edits ?? []);
    // The heading alone: none of the three sections has words.
    return block.includes("\n") ? capped(block, DESIGN_STRATEGY_CHARS) : "";
  } catch (e) {
    console.warn("[design] the strategy could not be read; the design is planned without it", e);
    return "";
  }
}
