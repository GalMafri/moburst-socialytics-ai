/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { DesignRequestsProvider } from '@/components/reports/calendar/DesignRequestsContext';
import { cardAspectFor, tileAspectFor } from '@/lib/tileAspect';
import { canChooseOrientation, orientationOf } from '@/lib/carouselOrientation';
import { buildCalendarExport, calendarExportHtml } from '@/lib/calendarExport';

// 17 Dec 2026 (Lital): "a toggle for LinkedIn posts (carousels) so the user can
// choose between horizontal/vertical design". A LinkedIn carousel or document
// has Vertical and Horizontal on its Design tab; the choice goes with the
// design request, is kept on the post, and the card, the tiles and the PDF show
// the slides in that shape. A post with no choice looks as it always did.

const f = vi.hoisted(() => ({ invokes: [] as any[], answers: {} as Record<string, any> }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } } }) },
  functions: { invoke: async (name: string, opts: any) => {
    f.invokes.push({ name, ...opts.body });
    return f.answers[`${name}:${opts.body.action ?? ''}`] ?? { data: {}, error: null };
  } },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === 'design_brand_settings' ? { confirmed_at: '2026-10-20T10:00:00Z' } : null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.invokes = []; f.answers = {}; });

const linkedin = (over: any = {}) => ({ _calendarPostKey: 'post:p1', _calendarPostId: 'p1', platform: 'LinkedIn', format: 'Carousel', copy: 'Five lessons.', date_label: '2026-11-05', ...over });
const request = { id: 'req-1', client_id: 'c1', calendar_post_key: 'post:p1', status: 'preparing', stage: 'designing', kind: 'carousel', options_wanted: 1, options_ready: 0, created_at: '2026-11-03T11:00:00Z', updated_at: '2026-11-03T11:00:00Z' };

function panel(post: any) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post} postIterations={[]} clientId="c1" clientContext={{ client_name: 'Acme' } as any} clientTimezone="UTC" initialTab="design" />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}
const created = () => f.invokes.find((i) => i.action === 'create');

describe('who can choose, and what is chosen', () => {
  it('is a LinkedIn carousel or document only', () => {
    expect(canChooseOrientation({ platform: 'LinkedIn', format: 'Carousel' })).toBe(true);
    expect(canChooseOrientation({ platform: 'LinkedIn', format: 'Document/PDF' })).toBe(true);
    expect(canChooseOrientation({ platform: 'LinkedIn', format: 'Single image' })).toBe(false);
    expect(canChooseOrientation({ platform: 'Instagram', format: 'Carousel' })).toBe(false);
  });
  it('reads the post\'s kept choice, and none for anything else', () => {
    expect(orientationOf({ carousel_orientation: 'horizontal' })).toBe('horizontal');
    expect(orientationOf({ carousel_orientation: 'sideways' })).toBeNull();
    expect(orientationOf(null)).toBeNull();
  });
});

describe('the shape the calendar shows', () => {
  it('gives a chosen LinkedIn carousel its own frame, on the card and on the tiles', () => {
    const wide = { platform: 'LinkedIn', format: 'Carousel', carousel_orientation: 'horizontal' };
    const tall = { platform: 'LinkedIn', format: 'Carousel', carousel_orientation: 'vertical' };
    expect(cardAspectFor(wide)).toBe('aspect-video');
    expect(tileAspectFor(wide)).toBe('aspect-video');
    expect(cardAspectFor(tall)).toBe('aspect-[4/5]');
    expect(tileAspectFor(tall)).toBe('aspect-[4/5]');
  });
  it('leaves every other post as it was, and a LinkedIn carousel with no choice too', () => {
    expect(cardAspectFor({ platform: 'LinkedIn', format: 'Carousel' })).toBe('aspect-square');
    expect(tileAspectFor({ platform: 'LinkedIn', format: 'Carousel' })).toBe('aspect-square');
    expect(cardAspectFor({ platform: 'Instagram', format: 'Carousel', carousel_orientation: 'horizontal' } as any)).toBe('aspect-[4/5]');
  });
});

describe('the PDF', () => {
  const rows = (raw: any) => [{ id: 'p1', client_id: 'c1', report_id: null, post_date: '2026-12-08', posting_time: '09:00', platform: 'LinkedIn', format: 'Carousel', pillar: null, copy: 'Five lessons.', hashtags: [], cta: null, visual_direction: null, rationale: null, language: 'en', reasons: [], source: 'plan', plan_id: null, post_key: 'k1', story_of: null, raw, created_at: '2026-12-01T00:00:00Z' }];
  const slides = ['a', 'b', 'c'].map((n) => `https://x.supabase.co/storage/v1/object/public/generated-media/c1/${n}.png`);
  const html = (raw: any) => {
    const doc = buildCalendarExport({ rows: rows(raw) as any, iterations: [{ id: 'it1', calendar_post_key: 'k1', platform: 'LinkedIn', post_copy: 'Five lessons.', variant_angle: 'Design option 1', media_urls: slides, is_selected: true, created_at: '2026-12-02T10:00:00Z' } as any], from: '2026-12-07', to: '2026-12-13', platforms: null, notNow: new Set() });
    return calendarExportHtml(doc, { client: { name: 'Acme' }, from: '2026-12-07', to: '2026-12-13', origin: 'https://app.test', preparedOn: '2026-12-02', timeZone: 'UTC' });
  };
  it('shows the slides of a horizontal carousel wide and of a vertical one tall, and square as before with no choice', () => {
    expect(html({ carousel_orientation: 'horizontal' })).toContain('class="slides slides-wide"');
    expect(html({ carousel_orientation: 'vertical' })).toContain('class="slides slides-tall"');
    expect(html(null)).toContain('class="slides"');
  });
});

describe('the Design tab', () => {
  it('offers Vertical and Horizontal on a LinkedIn carousel, neither pressed until one is chosen', async () => {
    panel(linkedin());
    const group = await screen.findByRole('group', { name: 'Carousel shape' });
    const vertical = within(group).getByRole('button', { name: 'Vertical' });
    const horizontal = within(group).getByRole('button', { name: 'Horizontal' });
    expect(vertical).toHaveAttribute('aria-pressed', 'false');
    expect(horizontal).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(horizontal);
    expect(horizontal).toHaveAttribute('aria-pressed', 'true');
    expect(vertical).toHaveAttribute('aria-pressed', 'false');
  });

  it('starts on the shape the post already has', async () => {
    panel(linkedin({ carousel_orientation: 'vertical' }));
    const group = await screen.findByRole('group', { name: 'Carousel shape' });
    expect(within(group).getByRole('button', { name: 'Vertical' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends the choice with Create design', async () => {
    f.answers['design-request:create'] = { data: { request }, error: null };
    panel(linkedin());
    fireEvent.click(within(await screen.findByRole('group', { name: 'Carousel shape' })).getByRole('button', { name: 'Horizontal' }));
    fireEvent.click(await screen.findByRole('button', { name: /create design/i }));
    await waitFor(() => expect(created()).toMatchObject({ name: 'design-request', orientation: 'horizontal' }));
  });

  it('sends none when nothing was chosen', async () => {
    f.answers['design-request:create'] = { data: { request }, error: null };
    panel(linkedin());
    await screen.findByRole('group', { name: 'Carousel shape' });
    fireEvent.click(await screen.findByRole('button', { name: /create design/i }));
    await waitFor(() => expect(created()).toBeTruthy());
    expect(created()).not.toHaveProperty('orientation');
  });

  it('is not offered on a post that cannot choose', async () => {
    panel(linkedin({ platform: 'Instagram' }));
    await screen.findByRole('button', { name: /create design/i });
    expect(screen.queryByRole('group', { name: 'Carousel shape' })).toBeNull();
  });
});
