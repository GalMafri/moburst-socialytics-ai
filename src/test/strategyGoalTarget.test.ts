// QA 2 Dec 2026, S1-03: a posts-a-week goal states a target. A goal has no target number of its own (the writer
// never writes one), so its target used to repeat today's figure ("0 posts a week today. Raise it above 0").
// Where the plan sets a pace for the goal's platform above today's figure, that pace is the target, worded the
// same on the page, in the deck and in the planner's strategy block. Without such a pace the goal keeps its
// direction-only wording.
import { describe, expect, it } from 'vitest';
import { goalFigure, plannedRate } from '@/lib/strategyView';
import { goalPace, sectionLines, targetLine, type Goal } from '../../supabase/functions/_shared/strategy/sections';

const goal: Goal = { title: 'Show up every week on LinkedIn', why: 'Buyers look for us there.', platform: 'LinkedIn', metric: 'posts_per_week', direction: 'above', baseline: 0, by: '2027-02-23' };
// The same platform's card in the same strategy plans 3 posts a week.
const linkedInCadence = { per_week: 3, source: 'calendar' as const };
// TikTok's rate is the usual pace of other brands on a platform the strategy does not launch: no plan. (A new
// platform's usual pace is its plan: strategyNewPlatformPace.test.ts.)
const platforms = [{ platform: 'LinkedIn', state: 'new', cadence: linkedInCadence }, { platform: 'TikTok', state: 'posting', cadence: { per_week: 4, source: 'all_tracked' } }];

describe('a posts-a-week goal on a platform the plan sets a pace for', () => {
  it('states a target other than today\'s figure', () => {
    expect(plannedRate(linkedInCadence as never)).toBe(3);
    const pace = goalPace(goal, platforms);
    expect(pace).toBe(3);
    const f = goalFigure(goal, pace);
    expect(f.target).not.toBe(`Raise it above ${f.figure} by Feb 23, 2027`);
    expect(f.target).toBe('Reach 3 a week by Feb 23, 2027');
  });

  it('reads with a target in the deck and the planner too', () => {
    expect(targetLine(goal, goalPace(goal, platforms))).toBe('LinkedIn posts a week: 0 today, 3 a week by Feb 23, 2027');
    expect(sectionLines('goals', { items: [goal] }, { platforms })).toContain('3 a week by Feb 23, 2027');
  });

  it('keeps the direction when no pace is planned above today\'s figure', () => {
    // The usual pace of other brands is no plan; a pace at or under today's figure is no target.
    expect(goalPace({ ...goal, platform: 'TikTok' }, platforms)).toBe(0);
    expect(goalPace({ ...goal, baseline: 3 }, platforms)).toBe(0);
    expect(goalPace({ ...goal, metric: 'followers' }, platforms)).toBe(0);
    expect(goalPace(goal, [{ platform: 'LinkedIn', state: 'not_now', cadence: linkedInCadence }])).toBe(0);
    expect(goalFigure(goal, 0).target).toBe('Raise it above 0 by Feb 23, 2027');
    expect(targetLine(goal)).toBe('LinkedIn posts a week: 0 today, above it by Feb 23, 2027');
  });
});
