// QA 2 Dec 2026, new platform pace (owner decision, 2 Dec): a platform the strategy marks new is planned by the
// weekly plan at its strategy pace, so its posts-a-week goal states that pace as its target and "Planned a week"
// counts it. Moburst's YouTube is new with the category's usual pace as its cadence (1.19 a week, source
// all_tracked) and the goal "0 posts a week today. Raise it above 0 by Feb 23, 2027". The goal now reads "Reach
// 1 a week" on the page, in the deck and in the planner's strategy block (one wording, sections.ts goalPace and
// goalTargetPosts): a target is whole posts, the pace rounded to the nearest whole number and never below 1
// (owner, 6 Dec 2026). The planner's pace and "Planned a week" keep their decimals. On a platform the strategy does not launch, the usual pace
// of other brands stays a guess about the category: no target and not counted as planned.
import { describe, expect, it } from 'vitest';
import { goalFigure, plannedPerWeek, plannedRate, plannedTotal, usualPace, type PagePlatform } from '@/lib/strategyView';
import { goalPace, goalTargetPosts, sectionLines, targetLine, type Goal } from '../../supabase/functions/_shared/strategy/sections';

const goal: Goal = { title: 'Launch a steady YouTube rhythm', why: 'Our webinars fit there.', platform: 'YouTube', metric: 'posts_per_week', direction: 'above', baseline: 0, by: '2027-02-23' };
const youTube: PagePlatform = { platform: 'YouTube', key: 'youtube', state: 'new', handle: null, reason: null, cadence: { per_week: 1.19, source: 'all_tracked' } };
const platforms: PagePlatform[] = [
  { platform: 'LinkedIn', key: 'linkedin', state: 'posting', handle: 'moburst', reason: null, cadence: { per_week: 2.75, source: 'published_8w' } },
  { platform: 'Facebook', key: 'facebook', state: 'posting', handle: 'moburst', reason: null, cadence: { per_week: 1, source: 'published_8w' } },
  { platform: 'Instagram', key: 'instagram', state: 'posting', handle: 'moburst', reason: null, cadence: { per_week: 1, source: 'published_8w' } },
  youTube,
  { platform: 'TikTok', key: 'tiktok', state: 'not_now', handle: null, reason: 'Later', cadence: { per_week: 4, source: 'all_tracked' } },
];

describe('a posts-a-week goal on a platform the strategy launches', () => {
  it('states the category pace as its target on the page', () => {
    const pace = goalPace(goal, platforms);
    expect(pace).toBe(1.19);
    expect(goalFigure(goal, pace).target).toBe('Reach 1 a week by Feb 23, 2027');
  });

  it('states whole posts as the target, rounded to the nearest whole number and never below 1', () => {
    expect(goalTargetPosts(1.19)).toBe(1);
    expect(goalTargetPosts(2.6)).toBe(3);
    expect(goalTargetPosts(2.5)).toBe(3);
    expect(goalTargetPosts(0.4)).toBe(1);
    expect(goalFigure(goal, 2.6).target).toBe('Reach 3 a week by Feb 23, 2027');
    expect(goalFigure(goal, 0.4).target).toBe('Reach 1 a week by Feb 23, 2027');
    expect(targetLine(goal, 2.6)).toBe('YouTube posts a week: 0 today, 3 a week by Feb 23, 2027');
  });

  it('reads the same in the deck and the planner', () => {
    expect(targetLine(goal, goalPace(goal, platforms))).toBe('YouTube posts a week: 0 today, 1 a week by Feb 23, 2027');
    expect(sectionLines('goals', { items: [goal] }, { platforms })).toContain('(YouTube posts a week: 0 today, 1 a week by Feb 23, 2027)');
  });

  it('gives no target from the usual pace on a platform the strategy does not launch', () => {
    const posting = [{ ...youTube, state: 'posting' as const }];
    expect(goalPace(goal, posting)).toBe(0);
    expect(goalPace(goal, [{ ...youTube, state: 'not_now' as const }])).toBe(0);
  });
});

describe('"Planned a week" on the strategy page', () => {
  it('counts a new platform the calendar plans with its decimals, and its card shows the same rate', () => {
    expect(plannedRate(youTube.cadence, youTube.state)).toBe(1.19);
    expect(plannedPerWeek(youTube.cadence, youTube.state)).toBe('1.2');
    // Its cadence is now its plan, so it is not shown a second time as the usual pace.
    expect(usualPace(youTube.cadence, youTube.state)).toBe('');
    // 2.75 + 1 + 1 + 1.19; TikTok is not now.
    expect(plannedTotal(platforms)).toBe(5.9);
  });

  it('leaves the usual pace out of the plan on any other platform', () => {
    expect(plannedRate(youTube.cadence, 'posting')).toBe(0);
    expect(plannedRate(youTube.cadence)).toBe(0);
    expect(usualPace(youTube.cadence, 'posting')).toBe('1.2');
  });
});
