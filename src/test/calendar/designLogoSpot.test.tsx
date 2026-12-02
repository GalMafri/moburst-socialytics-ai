/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostPanel } from '@/components/reports/calendar/PostPanel';
import { PostDesign } from '@/components/reports/calendar/PostDesign';
import { DesignRequestsProvider } from '@/components/reports/calendar/DesignRequestsContext';

// Team sync, 2 Dec 2026 (Sinéad): moving the logo on one design (from the
// bottom to the top, say) by asking for it on Regenerate did nothing. The
// Regenerate box now has "Logo spot for this design": As in Client setup, or
// one of the six spots, for this design only. A note that clearly says where
// the logo goes picks the spot, until the person picks one themselves.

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

const DESIGN_URL = 'https://project.supabase.co/storage/v1/object/public/generated-media/c1/d.png';
const post = { _calendarPostKey: 'post:p1', _calendarPostId: 'p1', platform: 'Instagram', format: 'Single image', copy: 'Join us Friday!', date_label: '2026-11-05' };
const design = { id: 'it-1', calendar_post_key: 'post:p1', platform: 'Instagram', post_copy: 'Join us Friday!', variant_angle: 'Design option 1', media_urls: [DESIGN_URL], is_selected: true, created_at: '2026-11-03T10:00:00Z', variant_group_id: 'req-0' };
const request = { id: 'req-1', client_id: 'c1', calendar_post_key: 'post:p1', status: 'preparing', stage: 'designing', kind: 'single', options_wanted: 1, options_ready: 0, created_at: '2026-11-03T11:00:00Z', updated_at: '2026-11-03T11:00:00Z' };
const LABEL = 'Logo spot for this design';

function panel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <DesignRequestsProvider clientId="c1" onOpenPost={vi.fn()}>
        <PostPanel open onOpenChange={() => {}} post={post} postIterations={[design]} clientId="c1" clientContext={{ client_name: 'Pay The Pyper' } as any} clientTimezone="UTC" initialTab="design" />
      </DesignRequestsProvider>
    </QueryClientProvider>,
  );
}

/** The Design tab with Regenerate's box open. */
async function openBox() {
  const tab = within((await screen.findByText('Regenerate', { selector: 'button' })).closest('[role=tabpanel]') as HTMLElement);
  fireEvent.click(tab.getByRole('button', { name: 'Regenerate' }));
  return tab;
}
const press = (tab: ReturnType<typeof within>) => fireEvent.click(tab.getAllByRole('button', { name: 'Regenerate' }).at(-1)!);
const created = () => f.invokes.find((i) => i.action === 'create');

describe("the Design tab's Regenerate box", () => {
  it('offers the logo spot for this design, As in Client setup first, and sends none when it is left so', async () => {
    f.answers['design-request:create'] = { data: { request }, error: null };
    panel();
    const tab = await openBox();
    const spot = tab.getByLabelText(LABEL) as HTMLSelectElement;
    expect(Array.from(spot.options).map((o) => o.textContent)).toEqual(['As in Client setup', 'Top left', 'Top centre', 'Top right', 'Bottom left', 'Bottom centre', 'Bottom right']);
    expect(spot.value).toBe('');
    press(tab);
    await waitFor(() => expect(created()).toBeTruthy());
    expect(created()).not.toHaveProperty('logo_spot');
  });

  it('sends the chosen spot with the note', async () => {
    f.answers['design-request:create'] = { data: { request }, error: null };
    panel();
    const tab = await openBox();
    fireEvent.change(tab.getByLabelText('What should change? (optional)'), { target: { value: 'Show the rink' } });
    fireEvent.change(tab.getByLabelText(LABEL), { target: { value: 'top-left' } });
    press(tab);
    await waitFor(() => expect(created()).toMatchObject({ name: 'design-request', note: 'Show the rink', logo_spot: 'top-left' }));
  });

  it('picks the spot a note clearly names, until the person picks one', async () => {
    panel();
    const tab = await openBox();
    const note = tab.getByLabelText('What should change? (optional)');
    const spot = tab.getByLabelText(LABEL) as HTMLSelectElement;
    fireEvent.change(note, { target: { value: 'Move the logo from the bottom to the top' } });
    expect(spot.value).toBe('top-center');
    fireEvent.change(note, { target: { value: 'Darker background' } });
    expect(spot.value).toBe('');
    fireEvent.change(spot, { target: { value: 'bottom-left' } });
    fireEvent.change(note, { target: { value: 'Logo at the top right' } });
    expect(spot.value).toBe('bottom-left');
  });

  it('is not offered for a video, whose logo follows the client\'s videos', () => {
    render(
      <PostDesign versions={[{ iterationId: 'v1', urls: ['https://x/v.mp4'], isSelected: true, createdAt: '2026-11-03T10:00:00Z' }]} preparing={null} isStaff aspect="aspect-[9/16]" filenameStub="post"
        onCreate={vi.fn()} onRegenerate={vi.fn(async () => true)} creating={false} onUse={vi.fn()} usingId={null} onFeedback={vi.fn(async () => true)} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    expect(screen.getByLabelText('What should change? (optional)')).toBeInTheDocument();
    expect(screen.queryByLabelText(LABEL)).toBeNull();
  });
});
