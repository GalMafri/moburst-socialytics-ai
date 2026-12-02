// K1-02: diffCompanies (competitiveChanges.ts:228-237) turns a move from 0 posts a week into a relative change
// of 1 (rel = b > 0 ? 1 : 0 when a = 0) and words it with pctText: "posts 100% more often". From zero there is
// no percentage; any b > 0 reads as exactly +100%. Shown on the report's "Since the last report" and the
// feed's "Since last week" change cards.
import { expect, it } from 'vitest';
import { diffCompanies, type CompanyStats } from '@/lib/competitiveChanges';

const stats = (post_count: number, cadence_per_week: number): CompanyStats => ({
  name: 'Reyes Law Group', is_client: false, post_count, cadence_per_week, engagement_avg: 0,
  engagement_rate_avg: null, channel_mix: [], media_type_mix: [],
});

it('a company that went from no posts to 2.5 a week is not said to post "100% more often"', () => {
  const [change] = diffCompanies([stats(0, 0)], [stats(10, 2.5)]);
  expect(change?.kind).toBe('cadence');
  // It was "Reyes Law Group posts 100% more often" (detail: "2.5 posts a week, up from 0.0").
  expect(change.headline).not.toMatch(/100% more often/);
});
