/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, D1 and D3: a press on a post's design returned its button before the screen showed what it did (the
// refresh was not waited for), so a second press followed; and "Use" was offered on media the server never puts in use.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { DesignRequestsProvider } from '@/components/reports/calendar/DesignRequestsContext';

const f = vi.hoisted(() => ({
  invokes: [] as any[],
  answers: {} as Record<string, any>,
  gate: null as Promise<void> | null,
  requests: [] as any[],
  toastSuccess: vi.fn(),
}));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: f.toastSuccess, error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn(), editDistancePct: () => 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } } }) },
  functions: { invoke: async (name: string, opts: any) => {
    f.invokes.push({ name, ...opts.body });
    const answer = f.answers[`${name}:${opts.body.action ?? ''}`];
    return answer ?? { data: {}, error: null };
  } },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q,
      maybeSingle: async () => ({ data: table === 'design_brand_settings' ? { confirmed_at: '2026-10-20T10:00:00Z' } : null, error: null }),
      // The design requests read waits on the gate while a test holds the refresh.
      then: (resolve: any) => (table === 'design_requests' && f.gate ? f.gate : Promise.resolve()).then(() => ({ data: table === 'design_requests' ? f.requests : [], error: null })).then(resolve),
    };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.invokes = []; f.answers = {}; f.gate = null; f.requests = []; f.toastSuccess.mockClear(); });

const URL_A = 'https://project.supabase.co/storage/v1/object/public/generated-media/c1/a.png';
const URL_B = 'https://project.supabase.co/storage/v1/object/public/generated-media/c1/b.png';
const post = { _calendarPostKey: 'post:p1', _calendarPostId: 'p1', platform: 'Instagram', format: 'Single image', copy: 'Join us Friday!', date_label: '2026-11-05' };
const design = (over: any = {}) => ({ id: 'it-1', calendar_post_key: 'post:p1', platform: 'Instagram', post_copy: 'Join us Friday!', variant_angle: 'Design option 1', media_urls: [URL_A], is_selected: true, created_at: '2026-11-03T10:00:00Z', variant_group_id: 'req-0', ...over });

/** What the board reads: the posts' designs. A test holds its second read to hold the refresh. */
let iterationsGate: Promise<void> | null = null;
function BoardReads() {
  useQuery({ queryKey: ['post-iterations', 'c1'], queryFn: async () => { if (iterationsGate) await iterationsGate; return []; } });
  return null;
}
const deferred = () => { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); return { p, release }; };

function panel(iterations: any[], props: any = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <BoardReads />
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post as any} postIterations={iterations} clientId="c1" clientContext={{ client_name: 'Pay The Pyper' } as any} clientTimezone="UTC" initialTab="design" {...props} />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}

describe('a design press keeps its button busy until the screen shows what it did', () => {
  it('Use this design stays busy until the designs were read again', async () => {
    panel([design({ is_selected: false })]);
    const use = await screen.findByRole('button', { name: 'Use this design' });
    await act(async () => { await Promise.resolve(); });
    const hold = deferred();
    iterationsGate = hold.p;
    fireEvent.click(use);
    await waitFor(() => expect(f.toastSuccess).toHaveBeenCalledWith('In use for this post'));
    // The server answered, the designs are being read again: the button has not come back.
    expect(screen.getByRole('button', { name: /Use this design/ })).toBeDisabled();
    await act(async () => { hold.release(); iterationsGate = null; await hold.p; });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use this design' })).toBeEnabled());
  });

  it('Create design stays busy until the design requests were read again', async () => {
    f.answers['design-request:create'] = { data: { request: { id: 'req-1', client_id: 'c1', calendar_post_key: 'post:p1', status: 'preparing', stage: 'planning', kind: 'single', options_wanted: 1, options_ready: 0, created_at: '2026-11-03T11:00:00Z', updated_at: '2026-11-03T11:00:00Z' } }, error: null };
    panel([]);
    const create = await screen.findByRole('button', { name: 'Create design' });
    await act(async () => { await Promise.resolve(); });
    const hold = deferred();
    f.gate = hold.p;
    fireEvent.click(create);
    await waitFor(() => expect(f.invokes.some((i) => i.action === 'create')).toBe(true));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('button', { name: 'Create design' })).toBeDisabled();
    await act(async () => { hold.release(); f.gate = null; await hold.p; });
  });
});

describe('Use is offered only where the server can put a design in use', () => {
  const older = () => design({ id: 'it-old', variant_angle: 'Reference creative 0', media_urls: [URL_B], is_selected: false, variant_group_id: 'old', created_at: '2026-11-04T10:00:00Z' });

  it('offers Use on no older media tile, which the server never puts in use, and keeps Not right and Delete', async () => {
    panel([design(), older()], { onFeedback: vi.fn(async () => {}) });
    const tile = (await screen.findByText('Other media for this post')).parentElement as HTMLElement;
    expect(tile.querySelector('[aria-label="Use for this post"]')).toBeNull();
    expect(tile.querySelector('[aria-label="Not right: tell us why"]')).not.toBeNull();
    expect(tile.querySelector('[aria-label="Delete this design"]')).not.toBeNull();
  });
});

describe('the reason Regenerate is held says what is true', () => {
  it('says a new design is being prepared while one is, not a shot brief', async () => {
    f.requests = [{ id: 'req-1', client_id: 'c1', calendar_post_key: 'post:p1', status: 'preparing', stage: 'designing', kind: 'single', options_wanted: 1, options_ready: 0, created_at: '2026-11-03T11:00:00Z', updated_at: '2026-11-03T11:00:00Z', note: null, note_learned: null }];
    panel([design()]);
    const regenerate = await screen.findByRole('button', { name: 'Regenerate' });
    await waitFor(() => expect(regenerate).toBeDisabled());
    expect(regenerate).toHaveAccessibleDescription('A new design is being prepared.');
  });

  it('points to the note below, where the note box is', async () => {
    panel([design()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate' }));
    await screen.findByRole('textbox');
    // The note box has its own Regenerate button, below the one that opened it.
    expect(screen.getAllByRole('button', { name: 'Regenerate' })[0]).toHaveAccessibleDescription('Say what to change in the note below, or close it.');
  });
});
