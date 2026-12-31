import { describe, it, expect } from 'vitest';
import { compactNumber } from '@/lib/display';
import { actionItems, competitiveStanding, contentWeek, reportHeadline } from '@/lib/clientOverview';
import { thisWeek } from '@/lib/weekWindow';

describe('client overview', () => {
  it('takes three headline metrics from the report and counts what rose', () => {
    const rd = [{ sprout_performance: { month_comparison: { changes: {
      impressions: { current: 1200, previous: 1000, percent: 20 },
      reactions: { current: 50, previous: 60, percent: -16.7 },
      video_views: { current: 300, previous: 300, percent: 0 },
      shares: { current: 9, previous: 3, percent: 200 },
    } } } }];
    const h = reportHeadline(rd)!;
    expect(h.metrics.map((m) => m.key)).toEqual(['impressions', 'reactions', 'video_views']);
    expect(h.rose).toBe(2);
    expect(h.total).toBe(4);
    expect(reportHeadline({})).toBeNull();
  });
  it('counts every measure with a previous value, including one that rose from zero', () => {
    const rd = { sprout_performance: { month_comparison: { changes: {
      impressions: { current: 100, previous: 80, percent: 25 },
      reactions: { current: 5, previous: 9, percent: -44.4 },
      engagements: { current: 7, previous: 7, percent: 0 },
      comments: { current: 4, previous: 0, percent: null },
      shares: { current: 2, previous: 0, percent: null },
    } } } };
    const h = reportHeadline(rd)!;
    expect(h.total).toBe(5);
    expect(h.rose).toBe(3);
    // A measure with no previous value is not a comparison.
    expect(reportHeadline({ sprout_performance: { month_comparison: { changes: { impressions: { current: 3 }, shares: { current: 1, previous: 1, percent: 0 } } } } })!.total).toBe(1);
  });
  it('keeps two decimals from a million up', () => {
    expect(compactNumber(1969952)).toBe('1.97M');
    expect(compactNumber(2005449)).toBe('2.01M');
    expect(compactNumber(2000000)).toBe('2M');
    expect(compactNumber(1500000)).toBe('1.5M');
    expect(compactNumber(12400)).toBe('12.4K');
  });
  it('says where the client leads and trails', () => {
    const s = competitiveStanding({ share_of_voice_pct: 19, competitors: [{ name: 'A' }, { name: 'B' }], benchmark_dimensions: [{ dimension: 'Audience', client: 10, competitor_avg: 5 }, { dimension: 'Cadence', client: 2, competitor_avg: 4 }] })!;
    expect(s).toEqual({ shareOfVoice: 19, competitors: ['A', 'B'], ahead: ['audience'], behind: ['cadence'] });
  });
  it('compares followers only, with no share of voice, when no competitor posted (QA 30 Dec 2026, EPIC Studios)', () => {
    const s = competitiveStanding({
      share_of_voice_pct: null, competitors_posted: 0, competitors: [{ name: 'Fanbase' }],
      benchmark_dimensions: [{ dimension: 'Audience', client: 10, competitor_avg: 50 }, { dimension: 'Cadence', client: 7, competitor_avg: 0 }, { dimension: 'Engagement', client: 90, competitor_avg: 0 }],
    })!;
    expect(s).toEqual({ shareOfVoice: null, competitors: ['Fanbase'], ahead: [], behind: ['audience'] });
  });
  it('names total engagement apart from the engagement rate, so the card agrees with the report (QA 19 Nov 2026, Bader Law)', () => {
    const s = competitiveStanding({
      share_of_voice_pct: 25,
      competitors: [{ name: 'TopDog Law', engagement_rate_avg: 0.012 }, { name: 'Reyes Law', engagement_rate_avg: 0.0092 }, { name: 'Quiet Co', engagement_rate_avg: null }],
      client: { engagement_rate_avg: 0.0164 },
      benchmark_dimensions: [
        { dimension: 'Audience', client: 14175, competitor_avg: 90000 },
        { dimension: 'Engagement', client: 232, competitor_avg: 8700 },
        { dimension: 'Impressions', client: 14000, competitor_avg: 500000 },
      ],
    })!;
    expect(s.ahead).toEqual(['engagement rate']);
    expect(s.behind).toEqual(['audience', 'total engagement', 'impressions']);
  });
  it('leaves the rate out when the client or every competitor has none', () => {
    const dims = [{ dimension: 'Engagement', client: 5, competitor_avg: 9 }];
    expect(competitiveStanding({ competitors: [{ name: 'A', engagement_rate_avg: 0.02 }], client: { engagement_rate_avg: null }, benchmark_dimensions: dims })!.ahead).toEqual([]);
    expect(competitiveStanding({ competitors: [{ name: 'A', engagement_rate_avg: null }], client: { engagement_rate_avg: 0.01 }, benchmark_dimensions: dims })).toMatchObject({ ahead: [], behind: ['total engagement'] });
  });
  it('counts this week Monday to Sunday, as the calendar does, and finds posts without a design or approval', () => {
    const posts = [
      { id: '0', post_key: 'k0', post_date: '2026-10-12', platform: 'Instagram', source: 'plan', copy: 'past day this week' },
      { id: '1', post_key: 'k1', post_date: '2026-10-13', platform: 'LinkedIn', source: 'report', copy: 'a' },
      { id: '2', post_key: 'k2', post_date: '2026-10-15', platform: 'LinkedIn', source: 'report', copy: 'b' },
      { id: '3', post_key: 'k3', post_date: '2026-10-18', platform: 'X', source: 'plan', copy: '' },
      { id: '4', post_key: 'k4', post_date: '2026-10-19', platform: 'X', source: 'report', copy: 'next Monday' },
    ];
    const media = [{ calendar_post_key: 'k1', is_selected: true, is_approved: true, media_urls: ['x.png'] }];
    const week = thisWeek('America/New_York', new Date('2026-10-13T15:00:00Z'));
    expect(week).toEqual({ today: '2026-10-13', start: '2026-10-12', end: '2026-10-18' });
    const w = contentWeek(posts, media, week);
    // Monday to Sunday: the past Monday and the unwritten Sunday slot count, next Monday does not.
    expect([w.planned, w.designed, w.approved]).toEqual([4, 1, 1]);
    expect(w.withoutDesign.map((p) => p.id)).toEqual(['2']);
    expect(w.unapprovedSoon.map((p) => p.id)).toEqual(['2']);
    // QA 2 Dec 2026, F2-02 (Lital: "fix structurally"): approving and choosing designs on the calendar are
    // Moburst's until the client's designs are set up, so a client reads them as status lines with no link, never
    // as to-dos. Topics are not read for a client (the feed is staff-only), so they make no line.
    const items = actionItems({ clientId: 'c', viewer: { isClient: true }, week, content: w, openTopics: 0, endorsedTests: 0 });
    expect(items.map((i) => [i.key, i.tone, i.canAct, i.href])).toEqual([['approve', 'info', false, undefined], ['design', 'info', false, undefined]]);
    // Work the product runs on its own (reports, tracking) is never an item, for staff either.
    const staff = actionItems({ clientId: 'c', viewer: { isClient: false }, week, content: w, openTopics: 4, endorsedTests: 2 });
    expect(staff.map((i) => i.key)).toEqual(['approve', 'design', 'topics', 'tests']);
    expect(staff[0].href).toBe('/clients/c/calendar?week=2026-10-12');
  });
  it('takes the week in the client time zone', () => {
    // 23:30 UTC on Sunday is already Monday in Tel Aviv, still Sunday in New York.
    const now = new Date('2026-10-18T23:30:00Z');
    expect(thisWeek('Asia/Jerusalem', now).start).toBe('2026-10-19');
    expect(thisWeek('America/New_York', now).start).toBe('2026-10-12');
    expect(thisWeek('Not/AZone', now).start).toBe('2026-10-12');
  });
});
