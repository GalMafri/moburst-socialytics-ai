// K1-03: the feed built from the public reads leaves a post's engagementTotal null when the network hides it
// (Instagram's hidden likes; publicFeed.ts:93 "readers treat a missing total as no figure"). aggregatePosts
// (competitiveChanges.ts:113-125) reads it with num() as 0 and still counts the post, so the feed's
// "Since last week" (CompetitiveFeed.tsx:223-229) reports an engagement drop that is only missing figures.
import { expect, it } from 'vitest';
import { aggregatePosts, diffCompanies } from '@/lib/competitiveChanges';

const post = (n: number, engagementTotal: number | null) => ({
  postId: `instagram:p${n}`, companyId: 'r1', companyName: 'Reyes Law Group', channel: 'Instagram', type: 'photo', engagementTotal,
});

it('posts with no engagement figure do not pull the average engagement per post down', () => {
  const lastWeek = aggregatePosts([post(1, 100), post(2, 100), post(3, 100), post(4, 100)], 7);
  const thisWeek = aggregatePosts([post(5, 100), post(6, 100), post(7, null), post(8, null)], 7);
  // Expected: 100 per post over the two posts that carry a figure. Actual: 50 (200 / 4).
  expect(thisWeek[0].engagement_avg).toBe(100);
  // Actual card: "Reyes Law Group's engagement per post fell 50%".
  expect(diffCompanies(lastWeek, thisWeek).filter((c) => c.kind === 'engagement')).toEqual([]);
});
