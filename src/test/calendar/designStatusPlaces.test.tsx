/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ContentIdeasTab } from '@/components/reports/calendar/ContentIdeasTab';
import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { PostCard } from '@/components/reports/calendar/PostCard';
import { DesignRequestsProvider, designRequestsQuery, weekRunsQuery } from '@/components/reports/calendar/DesignRequestsContext';

// Where a design's status shows on a client's calendar besides the status bar
// (src/test/designStatusBar.test.tsx): the open post's own line, and its card on
// the board.

const f = vi.hoisted(() => ({ requests: [] as any[], session: { user: { id: 'me' } } as any, authListeners: [] as Array<(event: string, session: any) => void>, unsubscribed: 0 }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: {
    getSession: async () => ({ data: { session: f.session } }),
    getUser: async () => ({ data: { user: f.session?.user ?? null } }),
    onAuthStateChange: (cb: (event: string, session: any) => void) => { f.authListeners.push(cb); return { data: { subscription: { unsubscribe: () => { f.unsubscribed += 1; } } } }; },
  },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, range: () => q, limit: () => q, is: () => q, gte: () => q,
      maybeSingle: async () => ({ data: table === 'design_brand_settings' ? { confirmed_at: '2026-10-20T10:00:00Z' } : null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: table === 'design_requests' ? f.requests : [], error: null }).then(resolve),
    };
    return q;
  },
} }));
// Each test hands its worker back before the next one.
afterEach(async () => { cleanup(); localStorage.clear(); f.requests = []; f.session = { user: { id: 'me' } }; f.authListeners = []; f.unsubscribed = 0; await new Promise((r) => setImmediate(r)); });

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const request = (id: string, over: any = {}) => ({
  id, client_id: 'c1', calendar_post_key: 'post:a', platform: 'Instagram', post_copy: 'Monday with the Harbor Kites', status: 'preparing', stage: 'designing', kind: 'single',
  options_wanted: 1, options_ready: 0, requested_by: 'me', batch_id: null, error: null, end_reason: null, created_at: ago(3), started_at: ago(3), updated_at: ago(1), ended_at: null, ...over,
});
const postA = { _calendarPostKey: 'post:a', _calendarPostId: 'a', platform: 'Instagram', format: 'Single Image', copy: 'Monday with the Harbor Kites', date_label: '2026-11-23' };
const postB = { _calendarPostKey: 'post:b', _calendarPostId: 'b', platform: 'LinkedIn', format: 'Carousel', copy: 'Five plays worth knowing', date_label: '2026-11-24' };
const week = [{ day: 'Monday', date_label: 'Nov 23', posts: [postA] }, { day: 'Tuesday', date_label: 'Nov 24', posts: [postB] }];
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });

function board(props: any = {}) {
  render(
    <QueryClientProvider client={client()}>
      <ContentIdeasTab mode="calendar" contentCalendar={week} aiAnalysis={null} sproutPerformance={null} clientId="c1" availablePlatforms={['Instagram', 'LinkedIn']} availableLanguages={['en']} {...props} />
    </QueryClientProvider>,
  );
}
function panel(post: any, tab: string) {
  render(
    <QueryClientProvider client={client()}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post} postIterations={[]} clientId="c1" clientContext={{ client_name: 'Harbor Kites' } as any} clientTimezone="UTC" initialTab={tab} />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}

describe('with a post panel open', () => {
  it("says the open post's own status in one line on its Copy tab, and leaves it to the Design tab there, with no card for it", async () => {
    // The Design tab is kept in the page while another tab shows; only the active tab is on screen.
    const onScreen = (text: string) => screen.queryAllByText(text).filter((el) => !el.closest('[role=tabpanel][data-state=inactive]'));
    f.requests = [request('ra')];
    panel(postA, 'copy');
    const line = await screen.findByText("This post's design is being prepared.");
    expect(line.closest('[role=dialog]')).not.toBeNull();
    expect(line.closest('[role=status]')).not.toBeNull();
    expect(onScreen('Preparing your design')).toHaveLength(0);
    cleanup();
    panel(postA, 'design');
    await screen.findAllByText('Preparing your design');
    expect(onScreen('Preparing your design')).toHaveLength(1);
    expect(onScreen('Preparing your design')[0].closest('[role=tabpanel]')).not.toBeNull();
    expect(screen.queryByText("This post's design is being prepared.")).toBeNull();
  });

  it('says on the Copy tab that the last design asked for was not made', async () => {
    f.requests = [request('ra', { status: 'closed', end_reason: 'no_design', error: 'Slide 3 failed the logo check.', ended_at: ago(1) })];
    panel(postA, 'copy');
    expect(await screen.findByText("The last design asked for this post wasn't made.")).toBeInTheDocument();
    expect(screen.queryByText(/logo check/)).toBeNull();
  });
});

describe('a week with no posts', () => {
  it('shows its empty state, with no filters or board', async () => {
    board({ contentCalendar: [], empty: <p>No posts planned for this week</p> });
    expect(screen.getByText('No posts planned for this week')).toBeInTheDocument();
    expect(screen.queryByText('Loading the calendar')).toBeNull();
  });
});

describe("arriving with a post to open", () => {
  it('opens on the Design tab when the page arrives with the post and that tab', async () => {
    board({ openPostKey: 'post:b', openPostTab: 'design' });
    expect((await screen.findByRole('tab', { name: /Carousel|Design/ })).getAttribute('aria-selected')).toBe('true');
  });
});

describe('the post card on the board', () => {
  const card = (post: any) => render(
    <QueryClientProvider client={client()}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostCard post={post as any} iteration={null} status={'draft' as any} onOpen={() => {}} />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );

  it('says the design was not made when the last one asked for ended without one', async () => {
    f.requests = [request('rb', { calendar_post_key: 'post:b', kind: 'carousel', status: 'closed', end_reason: 'no_design', error: 'Slide 3 failed the logo check.', ended_at: ago(500) })];
    card(postB);
    expect(await screen.findByText('Carousel not made')).toBeInTheDocument();
    expect(screen.queryByText('No design yet')).toBeNull();
    expect(screen.queryByText(/logo check/)).toBeNull();
  });

  // QA 2 Dec 2026: a post with no design shows nothing in its place (no "No design yet" box), as the TL cards.
  it('shows nothing where the design goes for a post nobody asked a design for', async () => {
    card(postA);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByText('No design yet')).toBeNull();
    expect(screen.queryByTestId('post-card-media')).toBeNull();
  });
});

describe('looking again at the server', () => {
  it('goes on in a browser tab left in the background', () => {
    expect(designRequestsQuery('c1').refetchIntervalInBackground).toBe(true);
    expect(weekRunsQuery('c1').refetchIntervalInBackground).toBe(true);
  });
});
