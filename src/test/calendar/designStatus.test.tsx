/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { DesignRequestsProvider } from '@/components/reports/calendar/DesignRequestsContext';
import { endedWithoutDesign, notMadeLine, stageLine } from '@/lib/designRequests';

// The person who asked for a design sees where it stands from the press until
// its end (18 Nov 2026: a video that ended without a design left no word, and
// the post's Design tab went back to how it was, so the press looked like it
// did nothing). The tab says the video is filmed, or that it was not made and
// can be made again, and never why. The status bar: src/test/designStatusBar.test.tsx.

const f = vi.hoisted(() => ({ requests: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === 'design_brand_settings' ? { confirmed_at: '2026-10-20T10:00:00Z' } : null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: table === 'design_requests' ? f.requests : [], error: null }).then(resolve),
    };
    return q;
  },
} }));
// Each test hands its worker back before the next one.
afterEach(async () => { cleanup(); localStorage.clear(); f.requests = []; await new Promise((r) => setTimeout(r, 0)); });

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const WHY = "The opening shot could not be drawn to the brand's rules.";
const request = (id: string, over: any = {}) => ({
  id, client_id: 'c1', calendar_post_key: 'post:v1', platform: 'YouTube', post_copy: 'Game day with the Harbor Kites', status: 'preparing', stage: 'designing', kind: 'video',
  options_wanted: 1, options_ready: 0, requested_by: 'me', batch_id: null, error: null, end_reason: null, created_at: ago(3), started_at: ago(3), updated_at: ago(1), ended_at: null, ...over,
});
const notMade = (id: string, over: any = {}) => request(id, { status: 'closed', end_reason: 'no_design', error: WHY, ended_at: ago(1), ...over });
const filmed = (id: string, over: any = {}) => request(id, { status: 'needs_filming', stage: 'ready', options_wanted: 0, on_camera: 'it needs the coach talking to camera', created_at: ago(4), ...over });

function panel(iterations: any[], post: any) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post} postIterations={iterations} clientId="c1" clientContext={{ client_name: 'Harbor Kites' } as any} clientTimezone="UTC" initialTab="design" />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}

describe('the words', () => {
  it('a request that ended without a design is named as not made, whatever kind it is', () => {
    expect(endedWithoutDesign(notMade('a'))).toBe(true);
    expect(endedWithoutDesign(notMade('a', { end_reason: 'no_progress' }))).toBe(true);
    // Ended for another reason (the post was removed, footage arrived), stopped by the person, or still going: not this.
    expect(endedWithoutDesign(notMade('a', { end_reason: 'post_removed' }))).toBe(false);
    expect(endedWithoutDesign(notMade('a', { end_reason: 'filmed' }))).toBe(false);
    expect(endedWithoutDesign(request('a', { status: 'canceled' }))).toBe(false);
    expect(endedWithoutDesign(request('a'))).toBe(false);
    expect(stageLine(notMade('a') as any)).toBe('Video not made');
    expect(stageLine(notMade('a', { kind: 'carousel' }) as any)).toBe('Carousel not made');
    expect(stageLine(notMade('a', { kind: 'single' }) as any)).toBe('Design not made');
    expect(stageLine(filmed('a') as any)).toBe('This video is filmed');
    expect(notMadeLine({ kind: 'video' }, false)).toBe("The last video asked for this post wasn't made. You can make it again.");
    expect(notMadeLine({ kind: 'carousel' }, true)).toBe("The new carousel asked for this post wasn't made. This one stays, and you can make a new one again.");
  });
});

describe("the post's Design tab", () => {
  const videoPost = { _calendarPostKey: 'post:v1', _calendarPostId: 'v1', platform: 'YouTube', format: 'Long video', copy: 'Game day with the Harbor Kites', date_label: '2026-11-25' };

  it('says the video was not made, above the two ways to make it', async () => {
    // The filmed answer came first; the request made after it ended a minute ago. Both stamped "a minute ago" left which
    // one was touched last to whether the clock ticked between them, which failed CI on 29 Nov 2026 (PR #49).
    f.requests = [notMade('v2', { video_route: 'posts' }), filmed('v1', { updated_at: ago(4) })];
    panel([], videoPost);
    expect(await screen.findByText("The last video asked for this post wasn't made. You can make it again.")).toBeInTheDocument();
    expect(screen.getByText("The last video asked for this post wasn't made. You can make it again.").closest('[role=status]')).not.toBeNull();
    expect(screen.getByRole('button', { name: /Make this video/ })).toBeEnabled();
    expect(screen.getByText(/This video is filmed: it needs the coach talking to camera/)).toBeInTheDocument();
    expect(screen.queryByText(/opening shot|brand's rules/)).toBeNull();
  });

  it('says nothing of the kind once the post was asked for again and came back as filmed', async () => {
    f.requests = [notMade('v2', { video_route: 'posts', created_at: ago(8), ended_at: ago(5), updated_at: ago(5) }), filmed('v1', { created_at: ago(9), updated_at: ago(0) })];
    panel([], videoPost);
    expect(await screen.findByText(/This video is filmed: it needs the coach talking to camera/)).toBeInTheDocument();
    expect(screen.queryByText(/wasn't made/)).toBeNull();
  });

  it('says nothing of the kind while a new one is being prepared, or when none ended that way', async () => {
    f.requests = [request('v3'), notMade('v2', { created_at: ago(20) }), filmed('v1', { created_at: ago(30) })];
    panel([], videoPost);
    expect(await screen.findByText('Preparing your video')).toBeInTheDocument();
    expect(screen.queryByText(/wasn't made/)).toBeNull();
  });

  it('keeps the design in place and says the new one was not made', async () => {
    const post = { _calendarPostKey: 'post:p1', _calendarPostId: 'p1', platform: 'Instagram', format: 'Single image', copy: 'Join us Friday!', date_label: '2026-11-25' };
    const design = { id: 'it-1', calendar_post_key: 'post:p1', platform: 'Instagram', post_copy: 'Join us Friday!', variant_angle: 'Design option 1', media_urls: ['https://project.supabase.co/storage/v1/object/public/generated-media/c1/a.png'], is_selected: true, created_at: ago(600), variant_group_id: 'req-0' };
    f.requests = [notMade('p2', { calendar_post_key: 'post:p1', kind: 'single', platform: 'Instagram', post_copy: 'Join us Friday!' })];
    panel([design], post);
    expect(await screen.findByText("The new design asked for this post wasn't made. This one stays, and you can make a new one again.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Regenerate/ })[0]).toBeEnabled());
  });
});
