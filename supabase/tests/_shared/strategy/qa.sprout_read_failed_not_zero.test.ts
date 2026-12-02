// @vitest-environment node
// QA 2 Dec 2026, S1-04: when the Sprout read fails, the calendar's ownPosts reports it (sources.sprout "failed")
// and hands back no posts. A strategy written from that would measure the client's Sprout platforms from zero
// posts (basis "none", 0 posts a week: "No posts yet" in Where we start, goals reading "0 posts a week today")
// and plan a platform the client posts on every week as a new one. The write waits for a read that works
// instead: no platform whose read failed is ever written as 0.
import { describe, expect, it } from 'vitest';
import { SproutReadFailed, strategyEvidence } from '../../../functions/_shared/strategy/write';
import { fakeDb } from '../../support/lifecycleFakeDb';

const NOW = new Date('2026-11-25T10:00:00.000Z');

describe('a strategy written while the Sprout read failed', () => {
  it('does not record a measured platform as 0 posts a week', async () => {
    const db = fakeDb({
      trend_profiles: [{ client_id: 'c1', audience: 'A', fit_rubric: 'F', platforms: [], written_at: '2026-11-01T00:00:00Z' }],
      sprout_profiles: [{ client_id: 'c1', network_type: 'linkedin_company', native_name: 'moburst', is_active: true }],
      clients: [{ id: 'c1' }], calendar_posts: [], content_strategy_edits: [],
    });
    const client = { id: 'c1', name: 'Moburst', content_pillars: [], primary_platforms: ['LinkedIn'], field_sources: { primary_platforms: { by: 'person' } }, posting_rhythm: null };
    const io = {
      // What gatherEvidence hands back when collectOwnedCompetitive throws: no own posts, sources.sprout "failed".
      gather: async () => ({ own: [], learnedRhythm: [], evidence: [], avoid: [], thin: [], examples: {}, fallbackRates: { competitors: { LinkedIn: 2 }, allTracked: {} }, sources: { sprout: 'failed' } } as never),
      trackedRates: async () => ({}), voiceBlock: async () => '', competitiveBrief: async () => '', competitorSet: async () => [], siteText: async () => '', feedSnapshots: async () => [],
      ownedFollowers: async () => ({}),
    } as never;
    await expect(strategyEvidence(db, client, NOW, io)).rejects.toBeInstanceOf(SproutReadFailed);
  });

  it('writes as before for a client with no Sprout account, whatever the Sprout read says', async () => {
    const db = fakeDb({
      trend_profiles: [{ client_id: 'c1', audience: 'A', fit_rubric: 'F', platforms: [], written_at: '2026-11-01T00:00:00Z' }],
      sprout_profiles: [], clients: [{ id: 'c1' }], calendar_posts: [], content_strategy_edits: [],
    });
    const client = { id: 'c1', name: 'Moburst', content_pillars: [], primary_platforms: ['LinkedIn'], field_sources: { primary_platforms: { by: 'person' } }, posting_rhythm: null };
    const e = await strategyEvidence(db, client, NOW, {
      gather: async () => ({ own: [], learnedRhythm: [], evidence: [], avoid: [], thin: [], examples: {}, fallbackRates: { competitors: { LinkedIn: 2 }, allTracked: {} }, sources: { sprout: 'failed' } } as never),
      trackedRates: async () => ({}), voiceBlock: async () => '', competitiveBrief: async () => '', competitorSet: async () => [], siteText: async () => '', feedSnapshots: async () => [],
    } as never);
    expect(e!.platforms.find((p) => p.platform === 'LinkedIn')).toBeTruthy();
  });
});
