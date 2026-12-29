/**
 * 01 The plan (spec: docs/superpowers/specs/2026-11-03-strategy-v2-design.md,
 * section 1): three tiles (platforms, posts a week, pillars) and a card per
 * goal, its figure today with what it measures and the target with its date. One pencil edits the goals.
 */

import type { ReactNode } from "react";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { platformName } from "@/lib/display";
import { goalFigure, plannedTotal, postsWord, textLines, type PagePlatform } from "@/lib/strategyView";
import { goalPace, type Goal } from "../../../supabase/functions/_shared/strategy/sections";
import { withoutNotNow } from "../../../supabase/functions/_shared/strategy/platforms";
import { TextLines } from "./TextLines";
import { EditButton, EditedChip, useSectionEdit, type SectionProps } from "./StrategySection";
import { EditSheet } from "./EditSheet";

export function PlanTiles({ platforms, pillars }: { platforms: PagePlatform[]; pillars: number }) {
  const live = platforms.filter((p) => p.state !== "not_now");
  const perWeek = plannedTotal(platforms);
  return (
    <StatGrid min={180}>
      <StatCard label="Platforms" value={live.length} sub={`${live.filter((p) => p.state === "posting").length} posting now`} />
      <StatCard label="Planned a week" value={perWeek} sub={`${postsWord(perWeek)} across the platforms`} />
      <StatCard label="Pillars" value={pillars} />
    </StatGrid>
  );
}

function GoalCard({ goal, platforms, children }: { goal: Goal; platforms?: PagePlatform[]; children?: ReactNode }) {
  // A posts-a-week goal states its platform's planned pace, as the deck and the planner do (sections.ts goalPace).
  const f = goalFigure(goal, goalPace(goal, platforms));
  return (
    <article className="glass-accent p-card space-y-3 min-w-0 break-inside-avoid">
      <h3 className="t-h3">{goal.title}</h3>
      <p className="t-label">{platformName(goal.platform)}</p>
      <p className="flex flex-wrap items-baseline gap-x-2" data-testid="goal-today">
        {f.figure && <span className="t-stat tabular-nums">{f.figure}</span>}
        {f.figure && " "}
        <span className="t-read">{f.measure}</span>
      </p>
      <p className="t-read">{f.target}</p>
      {goal.why && <p className="t-read">Why: {goal.why}</p>}
      {children}
    </article>
  );
}

export function GoalCards(props: SectionProps & { platforms?: PagePlatform[] }) {
  const e = useSectionEdit(props);
  // A goal on a platform that is not now is not shown; the sheet keeps it as written.
  const shown = withoutNotNow("goals", e.shown, props.notNow);
  const goals = shown && typeof shown === "object" && Array.isArray((shown as { items?: unknown }).items) ? ((shown as { items: Goal[] }).items) : null;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="t-subhead">Goals for the next 90 days</p>
        <div className="flex items-center gap-2"><EditedChip e={e} /><EditButton e={e} label="the goals" /></div>
      </div>
      {goals ? (
        // Two or four goals pair up; three sit in one row where the width allows.
        <div className={`grid gap-inner lg:grid-cols-2 ${goals.length === 3 ? "xl:grid-cols-3" : ""}`} data-testid="strategy-goals">
          {goals.map((g, i) => <GoalCard key={i} goal={g} platforms={props.platforms} />)}
        </div>
      ) : (
        <article className="glass-accent p-card min-w-0" data-testid="strategy-goals">
          <TextLines lines={textLines(String(shown ?? ""))} />
        </article>
      )}
      <EditSheet e={e} title="Goals" />
    </div>
  );
}
