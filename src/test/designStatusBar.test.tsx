/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// The design status bar (31 Dec 2026). The social team asked for the running designs stacked in one bar that
// closes up, stays on every screen until the designs are ready, and goes only when a person closes it. Before,
// each client's calendar drew a card per post and every other page showed nothing.
import { readFileSync } from 'node:fs';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DesignStatusBar } from '@/components/design-status/DesignStatusBar';
import { designStatusLine, designStatusRows } from '@/lib/designStatus';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { designAsked } from '@/lib/designAsked';

const f = vi.hoisted(() => ({ requests: [] as any[], runs: [] as any[], staff: true, session: { user: { id: 'me' } } as any, listeners: [] as Array<(e: string, s: any) => void>, reads: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: f.staff }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: {
    getSession: async () => ({ data: { session: f.session } }),
    onAuthStateChange: (cb: any) => { f.listeners.push(cb); return { data: { subscription: { unsubscribe: () => undefined } } }; },
  },
  from: (table: string) => {
    const filters: Record<string, unknown> = {};
    const answer = () => {
      f.reads.push({ table, filters });
      if (table === 'design_requests') return f.requests.filter((r) => r.requested_by === filters.requested_by);
      if (table === 'design_week_runs') return f.runs.filter((r) => r.requested_by === filters.requested_by);
      if (table === 'clients') return [{ id: 'c1', name: 'Harbor Kites' }, { id: 'c2', name: 'Bader Law' }];
      return [];
    };
    const q: any = {
      select: () => q, or: () => q, order: () => q, limit: () => q, in: () => q, eq: (k: string, v: unknown) => { filters[k] = v; return q; },
      maybeSingle: async () => ({ data: table === 'calendar_posts' && filters.post_key === 'post:a' ? { id: 'p-a', post_date: '2027-01-06' } : null, error: null }),
      then: (ok: any) => Promise.resolve({ data: answer(), error: null }).then(ok),
    };
    return q;
  },
} }));

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const request = (id: string, over: any = {}) => ({
  id, client_id: 'c1', calendar_post_key: `post:${id}`, platform: 'instagram', post_copy: `Copy of ${id}`, status: 'preparing', stage: 'designing', kind: 'single',
  options_wanted: 1, options_ready: 0, requested_by: 'me', batch_id: null, error: null, end_reason: null, created_at: ago(3), started_at: ago(3), updated_at: ago(1), ended_at: null, ...over,
});
const ready = (id: string, over: any = {}) => request(id, { status: 'ready', stage: 'ready', options_ready: 1, updated_at: ago(1), ended_at: ago(1), ...over });
const run = (over: any = {}) => ({ id: 'run-1', client_id: 'c1', week_start: '2027-01-04', status: 'running', posts: [], requested_by: 'me', created_at: ago(5), updated_at: ago(1), finished_at: null, ...over });
const runPost = (post_key: string, over: any = {}) => ({ post_key, kind: 'single', post_at: null, state: 'queued', added_by: 'me', added_at: ago(5), ...over });

beforeEach(() => { f.requests = []; f.runs = []; f.staff = true; f.session = { user: { id: 'me' } }; f.listeners = []; f.reads = []; localStorage.clear(); });
afterEach(cleanup);

function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}</p>; }
function mount(at = '/clients/c1/calendar', page: React.ReactNode = <p>A page</p>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}>
      <Where /><Link to="/reports">Reports</Link><Link to="/clients/c2/calendar">Another client</Link><Link to="/approve/token">Approval page</Link>
      <Routes><Route path="*" element={page} /></Routes>
      <DesignStatusBar />
    </MemoryRouter></QueryClientProvider>,
  );
  return { ...view, next: async () => { await act(async () => { await qc.invalidateQueries({ queryKey: ['my-designs'] }); }); } };
}
const bar = () => screen.findByRole('region', { name: 'Your designs' });
const noBar = () => expect(screen.queryByRole('region', { name: 'Your designs' })).toBeNull();
const toggle = async (name: RegExp) => fireEvent.click(await screen.findByRole('button', { name }));

describe('what the bar holds', () => {
  const rows = (requests: any[], runs: any[] = []) => designStatusRows(requests, runs, NOW);

  it('is one line for everything running, on any client', () => {
    const list = rows([request('a'), request('b', { client_id: 'c2' }), request('c')]);
    expect(list).toHaveLength(3);
    expect(designStatusLine(list)).toMatchObject({ title: '3 designs in progress', running: true });
  });

  it('counts what is ready among them, and keeps counting it until the last one ends', () => {
    // The first came back 50 minutes ago; a video asked for before that is still being made.
    const list = rows([ready('a', { ended_at: ago(50), updated_at: ago(50) }), request('b', { kind: 'video', created_at: ago(60), started_at: ago(60) })]);
    expect(designStatusLine(list).title).toBe('1 of 2 designs ready');
    expect(list[0].running).toBe(true);
  });

  it('stays half an hour after the last one ended, then goes', () => {
    expect(designStatusLine(rows([ready('a'), ready('b')]))).toMatchObject({ title: '2 designs ready', running: false });
    expect(rows([ready('a', { updated_at: ago(31), ended_at: ago(31) })])).toEqual([]);
  });

  it('says a design was not made or is filmed, never why, and leaves out one the person stopped', () => {
    const notMade = request('v', { kind: 'video', status: 'closed', end_reason: 'no_design', error: 'The opening shot failed.', ended_at: ago(1) });
    expect(designStatusLine(rows([notMade])).title).toBe('Video not made');
    expect(JSON.stringify(rows([notMade]))).not.toMatch(/opening shot/);
    expect(designStatusLine(rows([request('f', { status: 'needs_filming', stage: 'ready', kind: 'video' })])).title).toBe('This video is filmed');
    expect(rows([request('x', { status: 'canceled' })])).toEqual([]);
  });

  it('keeps one row per post, and never mixes two clients that share a post key', () => {
    const list = rows([request('new', { calendar_post_key: 'k' }), ready('old', { calendar_post_key: 'k' }), request('other', { calendar_post_key: 'k', client_id: 'c2' })]);
    expect(list.map((r) => r.id).sort()).toEqual(['new', 'other']);
  });

  it('is one row for a week being designed, counted by its posts', () => {
    const week = run({ posts: [runPost('a', { state: 'started', request_id: 'r1' }), runPost('b', { state: 'started', request_id: 'r2' }), runPost('c')] });
    const list = rows([ready('r1', { batch_id: 'run-1', calendar_post_key: 'a' }), request('r2', { batch_id: 'run-1', calendar_post_key: 'b' })], [week]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: 'Week of Jan 4', stage: '1 of 3 posts designed', postKey: 'b', running: true });
    expect(designStatusLine([...list, ...rows([request('z')])]).title).toBe('1 of 4 designs ready');
  });

  it('says a week ended with nothing designed for as long as any other result, and nothing of one stopped before its first', () => {
    const posts = [runPost('a', { state: 'started', request_id: 'r1' }), runPost('b', { state: 'started', request_id: 'r2' })];
    const notMade = ['r1', 'r2'].map((id) => request(id, { batch_id: 'run-1', status: 'closed', end_reason: 'no_design', ended_at: ago(2) }));
    const list = rows(notMade, [run({ status: 'done', posts, finished_at: ago(2) })]);
    expect(list).toHaveLength(1);
    expect(designStatusLine(list)).toMatchObject({ title: '0 of 2 posts designed', running: false });
    expect(rows(notMade, [run({ status: 'done', posts, finished_at: ago(31), updated_at: ago(31) })])).toEqual([]);
    expect(rows([], [run({ status: 'stopped', posts: [runPost('a')], finished_at: ago(2) })])).toEqual([]);
  });
});

describe('the bar', () => {
  it('starts closed up, opens into the list, and remembers the choice', async () => {
    f.requests = [request('a'), request('b', { client_id: 'c2' })];
    const first = mount();
    const region = await bar();
    expect(within(region).getByText('2 designs in progress')).toBeInTheDocument();
    expect(within(region).queryByRole('list')).toBeNull();
    await toggle(/2 designs in progress/);
    expect(within(region).getAllByRole('listitem')).toHaveLength(2);
    expect(await within(region).findByText('Bader Law · Designing')).toBeInTheDocument();
    first.unmount();
    mount();
    expect(within(await bar()).getAllByRole('listitem')).toHaveLength(2);
    await toggle(/2 designs in progress/);
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('stays from page to page and from client to client until the design is ready', async () => {
    f.requests = [request('a')];
    const view = mount();
    await bar();
    fireEvent.click(screen.getByText('Reports'));
    expect(await bar()).toHaveTextContent('1 design in progress');
    fireEvent.click(screen.getByText('Another client'));
    expect(await bar()).toHaveTextContent('1 design in progress');
    f.requests = [ready('a')];
    await view.next();
    expect(await screen.findByText('1 design ready')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('comes up on the page a person went to before the calendar heard back about the design', async () => {
    mount('/reports');
    await waitFor(() => expect(f.reads.length).toBeGreaterThan(0));
    noBar();
    f.requests = [request('a')];
    act(() => designAsked());
    expect(await bar()).toHaveTextContent('1 design in progress');
  });

  it('leaves every pop-up and page a place to end above it', () => {
    render(<>
      <Sheet open><SheetContent aria-describedby={undefined}><SheetTitle>Panel</SheetTitle></SheetContent></Sheet>
      <Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Pop-up</DialogTitle></DialogContent></Dialog>
      <AlertDialog open><AlertDialogContent aria-describedby={undefined}><AlertDialogTitle>Question</AlertDialogTitle></AlertDialogContent></AlertDialog>
    </>);
    expect(document.querySelectorAll('.popup-side')).toHaveLength(1);
    expect(document.querySelectorAll('.popup-center')).toHaveLength(2);
    const css = readFileSync('src/index.css', 'utf8');
    for (const name of ['page-end', 'popup-side', 'popup-center']) expect(css).toContain(`:root:has([data-design-status]) .${name} {`);
    expect(readFileSync('src/components/layout/AppLayout.tsx', 'utf8')).toContain('page-end');
  });

  it('goes when a person closes it, designs running or not, and comes back for the next one', async () => {
    f.requests = [request('a')];
    const view = mount();
    await bar();
    fireEvent.click(screen.getByRole('button', { name: 'Hide until the next design' }));
    noBar();
    fireEvent.click(screen.getByText('Reports'));
    await view.next();
    noBar();
    f.requests = [request('b'), request('a')];
    await view.next();
    expect(await bar()).toHaveTextContent('1 design in progress');
  });

  it('opens the post on its Design tab from any page', async () => {
    f.requests = [request('a')];
    mount('/reports');
    await toggle(/1 design in progress/);
    fireEvent.click(await screen.findByRole('button', { name: /^Open Instagram/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/clients/c1/calendar?week=2027-01-04&post=p-a&tab=design'));
  });

  it('opens the calendar when the post is gone from it', async () => {
    f.requests = [request('gone', { client_id: 'c2' })];
    mount('/reports');
    await toggle(/1 design in progress/);
    fireEvent.click(await screen.findByRole('button', { name: /^Open Instagram/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/clients/c2/calendar'));
  });

  it('can be pressed over an open post panel, which stays open', async () => {
    f.requests = [request('a')];
    const closed = vi.fn();
    mount('/clients/c1/calendar', <Sheet open onOpenChange={closed}><SheetContent aria-describedby={undefined}><SheetTitle>A post</SheetTitle></SheetContent></Sheet>);
    // The bar arrives after the panel opened, as it does when a design is asked for from the panel.
    const region = await bar();
    expect(region.closest('[aria-hidden=true]')).toBeNull();
    expect(region.closest('[aria-live=polite]')).not.toBeNull();
    expect(region.style.pointerEvents).toBe('auto');
    const button = within(region).getByRole('button', { name: /1 design in progress/ });
    await new Promise((r) => setTimeout(r, 10)); // Radix listens for outside presses from the next tick.
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(within(region).getAllByRole('listitem')).toHaveLength(1);
    expect(closed).not.toHaveBeenCalled();
  });

  it("names no client to a client's own user, who has one", async () => {
    f.staff = false;
    f.requests = [request('a')];
    mount();
    await toggle(/1 design in progress/);
    expect(screen.getByText('Designing')).toBeInTheDocument();
    expect(f.reads.some((r) => r.table === 'clients')).toBe(false);
  });

  it("shows only the signed-in person's designs, and nothing while nobody is signed in or on the approval page", async () => {
    f.requests = [request('theirs', { requested_by: 'someone-else' })];
    const other = mount();
    await waitFor(() => expect(f.reads.length).toBeGreaterThan(0));
    noBar();
    other.unmount();

    f.session = null; f.requests = [request('a')]; f.reads = []; f.listeners = [];
    mount();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    noBar();
    expect(f.reads).toEqual([]);
    // The session arrives after the page opened.
    act(() => f.listeners[0]('SIGNED_IN', { user: { id: 'me' } }));
    await bar();
    fireEvent.click(screen.getByText('Approval page'));
    noBar();
    act(() => f.listeners[0]('SIGNED_OUT', null));
    fireEvent.click(screen.getByText('Reports'));
    noBar();
  });
});
