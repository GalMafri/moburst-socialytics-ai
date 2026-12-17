/* eslint-disable @typescript-eslint/no-explicit-any -- Partial rows. */
import { describe, expect, it } from 'vitest';
import {
  buildCalendarExport,
  calendarExportHtml,
  exportFileName,
  exportPlatforms,
  notNowPlatformKeys,
  rangeLabel,
} from '@/lib/calendarExport';

// Content for client approval (social team, 2 Dec 2026): the team used to copy
// each post's copy and design into a sheet by hand. The export holds every
// post in the dates and networks chosen, with its full copy, hashtags, CTA and
// the design in use, a Story under the post it was made from, and nothing on
// a network the strategy has as Not now.

const row = (over: any = {}) => ({
  id: over.id ?? over.post_key ?? 'p1',
  client_id: 'c1',
  report_id: null,
  post_date: '2026-12-08',
  posting_time: '09:00',
  platform: 'Instagram',
  format: 'Single image',
  pillar: null,
  copy: 'Short copy.',
  hashtags: ['#launch', 'winter'],
  cta: 'Shop the drop',
  visual_direction: null,
  rationale: null,
  language: 'en',
  reasons: [],
  source: 'plan',
  plan_id: null,
  post_key: 'k1',
  story_of: null,
  raw: null,
  created_at: '2026-12-01T00:00:00Z',
  ...over,
});
const design = (key: string, over: any = {}) => ({
  id: `it-${key}`,
  calendar_post_key: key,
  platform: 'Instagram',
  post_copy: 'Short copy.',
  variant_angle: 'Design option 1',
  media_urls: [`https://x.supabase.co/storage/v1/object/public/generated-media/c1/${key}.png`],
  is_selected: true,
  created_at: '2026-12-02T10:00:00Z',
  ...over,
});

const WEEK = { from: '2026-12-07', to: '2026-12-13' };
const build = (rows: any[], over: any = {}) => buildCalendarExport({ rows, iterations: [], ...WEEK, platforms: null, notNow: new Set<string>(), ...over });
const allPosts = (doc: ReturnType<typeof build>) => doc.days.flatMap((d) => d.posts);

describe('what the export includes', () => {
  it('holds the posts in the dates chosen, day by day and by time, and nothing outside them', () => {
    const doc = build([
      row({ post_key: 'late', post_date: '2026-12-08', posting_time: '18:30' }),
      row({ post_key: 'early', post_date: '2026-12-08', posting_time: '08:00' }),
      row({ post_key: 'sun', post_date: '2026-12-13' }),
      row({ post_key: 'before', post_date: '2026-12-06' }),
      row({ post_key: 'after', post_date: '2026-12-14' }),
    ]);
    expect(doc.days.map((d) => d.date)).toEqual(['2026-12-08', '2026-12-13']);
    expect(doc.days[0].posts.map((p) => p.key)).toEqual(['early', 'late']);
    expect(doc.days[0].label).toBe('Tuesday, Dec 8');
    expect(doc.counts).toEqual({ posts: 3, stories: 0 });
  });

  it('keeps only the networks chosen', () => {
    const doc = build([row({ post_key: 'ig' }), row({ post_key: 'li', platform: 'LinkedIn' })], { platforms: ['linkedin'] });
    expect(allPosts(doc).map((p) => p.key)).toEqual(['li']);
  });

  it('leaves out a network the strategy has as Not now, whatever is chosen', () => {
    const rows = [row({ post_key: 'ig' }), row({ post_key: 'x', platform: 'Twitter' })];
    const doc = build(rows, { notNow: new Set(['x']), platforms: ['instagram', 'x'] });
    expect(allPosts(doc).map((p) => p.key)).toEqual(['ig']);
    expect(exportPlatforms(rows, WEEK.from, WEEK.to, new Set(['x']))).toEqual([{ key: 'instagram', name: 'Instagram' }]);
  });

  it('reads the Not now list the way the strategy page does: the team\'s own list wins', () => {
    const stored = [{ platform: 'X', state: 'new' }, { platform: 'Instagram', state: 'posting' }, { platform: 'YouTube', state: 'not_now' }];
    expect([...notNowPlatformKeys({ platforms: stored, sections: {} }, [])].sort()).toEqual(['youtube']);
    const edits = [{ section_key: 'not_now', text: 'X: the account is unused', value: null }];
    expect([...notNowPlatformKeys({ platforms: stored, sections: {} }, edits)].sort()).toEqual(['x']);
    expect(notNowPlatformKeys(null, []).size).toBe(0);
  });

  it('gives each post its date, time, network, format, full copy, hashtags and CTA', () => {
    const long = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long caption that must reach the client whole.`).join('\n');
    const [p] = allPosts(build([row({ copy: long })]));
    expect(p.copy).toBe(long);
    expect(p.platform).toBe('Instagram');
    expect(p.format).toBe('Single image');
    expect(p.time).toMatch(/^9:00 AM/);
    expect(p.hashtags).toEqual(['#launch', '#winter']);
    expect(p.cta).toBe('Shop the drop');
  });

  it('shows the copy as the team last edited it, never a leaked field line', () => {
    const edit = { id: 'e1', calendar_post_key: 'k1', post_copy: 'The edited copy.', hashtags: ['#edited'], cta: 'Book now', version: 2, created_at: '2026-12-03T00:00:00Z', media_urls: [] };
    const [p] = allPosts(build([row({ copy: 'language: en\nThe first copy.' })], { iterations: [edit] }));
    expect(p.copy).toBe('The edited copy.');
    expect(p.hashtags).toEqual(['#edited']);
    expect(p.cta).toBe('Book now');
    const [q] = allPosts(build([row({ copy: 'language: en\nThe first copy.' })]));
    expect(q.copy).toBe('The first copy.');
  });

  it('takes the design in use for each post, as images or a video, and says when there is none yet', () => {
    const older = design('k1', { id: 'old', is_selected: false, created_at: '2026-12-01T00:00:00Z', media_urls: ['https://x/old.png'] });
    const inUse = design('k1', { media_urls: ['https://x/slide-1.png', 'https://x/slide-2.png'], is_approved: true });
    const video = design('k2', { media_urls: ['https://x/reel.mp4?token=1'] });
    const doc = build([row(), row({ id: 'p2', post_key: 'k2', format: 'Reel' }), row({ id: 'p3', post_key: 'k3' })], { iterations: [older, inUse, video] });
    const [a, b, c] = allPosts(doc);
    expect(a.media).toEqual([{ url: 'https://x/slide-1.png', kind: 'image' }, { url: 'https://x/slide-2.png', kind: 'image' }]);
    expect(b.media).toEqual([{ url: 'https://x/reel.mp4?token=1', kind: 'video' }]);
    expect(c.media).toEqual([]);
  });

  it('puts each Story under the post it was made from, and keeps a Story whose post is not in the export', () => {
    const doc = build([
      row({ post_key: 'feed', posting_time: '09:00' }),
      row({ id: 's1', post_key: 'story', format: 'Story', story_of: 'feed', posting_time: '12:00', copy: 'Swipe up.' }),
      row({ id: 's2', post_key: 'lonely', format: 'Story', story_of: 'elsewhere', post_date: '2026-12-09' }),
    ], { iterations: [design('story', { media_urls: ['https://x/story.png'] })] });
    expect(doc.counts).toEqual({ posts: 1, stories: 2 });
    const [feed] = doc.days[0].posts;
    expect(feed.key).toBe('feed');
    expect(feed.stories.map((s) => s.key)).toEqual(['story']);
    expect(feed.stories[0].isStory).toBe(true);
    expect(feed.stories[0].media[0].url).toBe('https://x/story.png');
    expect(doc.days[0].posts).toHaveLength(1);
    expect(doc.days[1].posts.map((p) => p.key)).toEqual(['lonely']);
  });

  it('leaves out a Story on a Not now network with its post', () => {
    const doc = build([
      row({ post_key: 'feed', platform: 'Facebook' }),
      row({ id: 's1', post_key: 'story', platform: 'Facebook', format: 'Story', story_of: 'feed' }),
    ], { notNow: new Set(['facebook']) });
    expect(doc.counts).toEqual({ posts: 0, stories: 0 });
    expect(doc.days).toEqual([]);
  });
});

describe('the PDF page', () => {
  const client = { name: 'Pay & Pyper', logoUrl: 'https://x/logo.png', logoBackground: '#ffffff' };
  const html = (rows: any[], iterations: any[] = []) =>
    calendarExportHtml(build(rows, { iterations }), { client, from: WEEK.from, to: WEEK.to, origin: 'https://app.test', preparedOn: '2026-12-02', timeZone: 'UTC' });

  it('opens on a cover with the client name and logo, the dates and what it holds', () => {
    const page = html([row(), row({ id: 's', post_key: 's', format: 'Story', story_of: 'k1' })]);
    expect(page).toContain('Pay &amp; Pyper');
    expect(page).toContain('src="https://x/logo.png"');
    expect(page).toContain('Dec 7 to 13, 2026');
    expect(page).toContain('1 post and 1 Story');
    expect(page).toContain('https://app.test/images/logo-dark.png');
    expect(page).toContain('<title>pay-pyper-content-2026-12-07-to-2026-12-13</title>');
  });

  it('prints the full copy as written, escaped, with its line breaks', () => {
    const long = `${'A long line of copy. '.repeat(120)}\n<b>not markup</b>`;
    const page = html([row({ copy: long })]);
    expect(page).toContain('A long line of copy. '.repeat(120).trimEnd());
    expect(page).toContain('&lt;b&gt;not markup&lt;/b&gt;');
    expect(page).not.toMatch(/line-clamp|text-overflow:\s*ellipsis/);
  });

  it('links every design and shows a video as a frame with its own link', () => {
    const page = html([row(), row({ id: 'p2', post_key: 'k2', format: 'Reel' })], [design('k1'), design('k2', { media_urls: ['https://x/reel.mp4'] })]);
    expect(page).toContain('href="https://x.supabase.co/storage/v1/object/public/generated-media/c1/k1.png"');
    expect(page).toContain('<video');
    expect(page).toContain('src="https://x/reel.mp4#t=0.5"');
    expect(page).toContain('href="https://x/reel.mp4"');
  });

  it('gives each post a place for the client\'s approval or changes', () => {
    const page = html([row()]);
    expect(page).toContain('Approved');
    expect(page).toContain('Changes');
  });

  // 17 Dec 2026 (Lital): a PDF can hold no working buttons, so each post links to
  // itself on the client's approval page, where approving and commenting reach the app.
  it('links each post to itself on the approval page when the PDF has a link', () => {
    const page = calendarExportHtml(build([row(), row({ id: 'p2', post_key: 'k 2' })]), { client, from: WEEK.from, to: WEEK.to, origin: 'https://app.test', preparedOn: '2026-12-02', timeZone: 'UTC', approvalLink: 'https://app.test/approve/tok1' });
    expect(page).toContain('href="https://app.test/approve/tok1#post-k1"');
    expect(page).toContain('href="https://app.test/approve/tok1#post-k%202"');
    expect(page).toContain('Approve, ask for changes or comment');
    expect(page).toContain('href="https://app.test/approve/tok1"');
    expect(page).not.toContain('class="box"');
  });

  it('keeps the place to tick Approved when the PDF has no link', () => {
    const page = html([row()]);
    expect(page).toContain('class="box"');
    expect(page).not.toContain('/approve/');
  });

  it('names a file for the dates', () => {
    expect(exportFileName('Pay The Pyper', '2026-12-07', '2026-12-13')).toBe('pay-the-pyper-content-2026-12-07-to-2026-12-13');
    expect(rangeLabel('2026-12-07', '2026-12-13')).toBe('Dec 7 to 13, 2026');
    expect(rangeLabel('2026-12-28', '2027-01-10')).toBe('Dec 28, 2026 to Jan 10, 2027');
    expect(rangeLabel('2026-12-01', '2026-12-20')).toBe('Dec 1 to 20, 2026');
    expect(rangeLabel('2026-11-20', '2026-12-04')).toBe('Nov 20 to Dec 4, 2026');
  });
});
