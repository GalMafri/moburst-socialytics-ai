/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { DesignRequestsProvider } from '@/components/reports/calendar/DesignRequestsContext';

// A strategy-only client's post panel (no active account in Sprout, 1 Dec
// 2026): everything a post offers but sending to Sprout. Copy and Design are
// there and Create design works; the Schedule tab is not, and what was sent
// to Sprout is never read. A client in Sprout keeps its Schedule tab.

const f = vi.hoisted(() => ({ only: [] as string[], onlyAnswered: true, invokes: [] as any[], reads: [] as string[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false, user: { _id: 'staff-1' } }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } } }) },
  rpc: (name: string) => (name === 'strategy_only_clients'
    ? (f.onlyAnswered ? Promise.resolve({ data: f.only, error: null }) : new Promise(() => {}))
    : Promise.resolve({ data: null, error: null })),
  functions: { invoke: async (name: string, opts: any) => { f.invokes.push({ name, ...opts.body }); return { data: {}, error: null }; } },
  from: (table: string) => {
    f.reads.push(table);
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q, gte: () => q,
      maybeSingle: async () => ({ data: table === 'design_brand_settings' ? { confirmed_at: '2026-10-20T10:00:00Z' } : null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.only = []; f.onlyAnswered = true; f.invokes = []; f.reads = []; });

const post = { _calendarPostKey: 'post:p1', _calendarPostId: 'p1', platform: 'Instagram', format: 'Single image', copy: 'Join us Friday!', date_label: '2026-11-05' };

function panel(initialTab = 'design') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post as any} postIterations={[]} clientId="c1" clientContext={{ client_name: 'Harbor Lane' } as any} clientTimezone="UTC" initialTab={initialTab} />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}

describe("a strategy-only client's post panel", () => {
  it('has Copy and Design, with Create design, and no Schedule tab', async () => {
    f.only = ['c1'];
    panel();
    expect(await screen.findByRole('button', { name: 'Create design' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Design' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Schedule' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send to Sprout' })).toBeNull();
    // What was sent to Sprout is not read for it.
    expect(f.reads).not.toContain('scheduled_posts');
  });

  it('opens on Copy when it is asked to open on Schedule', async () => {
    f.only = ['c1'];
    panel('schedule');
    expect(await screen.findByRole('tab', { name: 'Copy', selected: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to Sprout' })).toBeNull();
  });

  it('shows no Schedule tab while the client\'s state is still being read', async () => {
    f.onlyAnswered = false;
    panel();
    expect(await screen.findByRole('tab', { name: 'Design' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Schedule' })).toBeNull();
  });
});

describe("a client in Sprout's post panel", () => {
  it('keeps its Schedule tab', async () => {
    f.only = ['another-client'];
    panel();
    expect(await screen.findByRole('tab', { name: 'Schedule' })).toBeInTheDocument();
    await waitFor(() => expect(f.reads).toContain('scheduled_posts'));
  });
});
