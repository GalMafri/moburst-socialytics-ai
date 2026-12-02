/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, C1-02: the post panel stays open from one post to the next (header Story chip, "Open the post", a
// progress card's Open). The Design tab's Regenerate note belongs to the post it was typed for: the next post opens
// with no note box, and nothing is started for it with the other post's note.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const f = vi.hoisted(() => ({ invokes: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: false, isClient: true }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } } }) },
  functions: { invoke: async (name: string, opts: any) => {
    f.invokes.push({ name, ...opts.body });
    return { data: { request: { id: 'req-new', client_id: 'c1', calendar_post_key: opts.body.calendar_post_key, status: 'preparing', stage: 'planning', kind: 'single', options_wanted: 1, options_ready: 0, created_at: '2026-11-25T10:00:00Z', updated_at: '2026-11-25T10:00:00Z' } }, error: null };
  } },
  from: (table: string) => {
    const q: any = { select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === 'design_brand_settings' ? { confirmed_at: '2026-10-20T10:00:00Z' } : null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve) };
    return q;
  },
} }));

import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { DesignRequestsProvider } from '@/components/reports/calendar/DesignRequestsContext';
afterEach(() => { cleanup(); f.invokes = []; });

const post = (key: string) => ({ _calendarPostKey: key, _calendarPostId: key, platform: 'Instagram', format: 'Single image', copy: `Copy for ${key}`, date_label: '2026-11-24' });
const design = (key: string) => [{ id: `it-${key}`, calendar_post_key: key, platform: 'Instagram', variant_angle: 'Design option 1', media_urls: [`https://x.supabase.co/storage/v1/object/public/m/${key}.png`], is_selected: true, created_at: '2026-11-20T10:00:00Z', variant_group_id: null }];
const designTab = async () => within((await screen.findAllByText('Regenerate', { selector: 'button' }))[0].closest('[role=tabpanel]') as HTMLElement);

it("does not carry post A's open Regenerate note over to post B", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const ui = (key: string) => <QueryClientProvider client={qc}><DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
    <PostPanel open onOpenChange={() => {}} post={post(key)} postIterations={design(key)} clientId="c1" initialTab="design" />
  </DesignRequestsProvider></QueryClientProvider>;
  const { rerender } = render(ui('post:a'));
  const tabA = await designTab();
  fireEvent.click(tabA.getAllByRole('button', { name: 'Regenerate' })[0]);
  fireEvent.change(tabA.getByLabelText('What should change? (optional)'), { target: { value: 'Show the red sneaker' } });
  rerender(ui('post:b')); // the person opens post B (e.g. its Story chip); the panel stays mounted
  const tabB = await designTab();
  const box = tabB.queryByLabelText('What should change? (optional)');
  if (box) {
    fireEvent.click(tabB.getAllByRole('button', { name: 'Regenerate' }).at(-1)!);
    await waitFor(() => expect(f.invokes.some((i) => i.action === 'create')).toBe(true));
  }
  expect(box).toBeNull();
  expect(f.invokes.filter((i) => i.action === 'create')).toEqual([]);
});
