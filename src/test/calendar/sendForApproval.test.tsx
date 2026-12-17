/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SendForApprovalButton } from '@/components/calendar/export/SendForApprovalButton';

// Send for approval (Lital, 17 Dec 2026): staff choose the week on screen or
// other dates and the networks, as for the PDF, and get a private link to send
// the client. The dialog lists the client's links with how each stands.

const f = vi.hoisted(() => ({
  iterations: [] as any[],
  links: [] as any[],
  feedback: [] as any[],
  invokes: [] as any[],
  answer: null as any,
  hold: false,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://store/${p}` } }) }) },
  functions: {
    invoke: (name: string, opts: any) => {
      f.invokes.push({ name, body: opts?.body });
      if (f.hold) return new Promise(() => undefined);
      return Promise.resolve(f.answer ?? { data: { ok: true, link: { id: 'l9', token: 'tok9', expires_at: '2027-01-19T00:00:00Z' } }, error: null });
    },
  },
  from: (table: string) => {
    const rows = () => (table === 'post_iterations' ? f.iterations : table === 'calendar_approval_links' ? f.links : table === 'calendar_approval_feedback' ? f.feedback : []);
    const q: any = {
      select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, range: () => q, limit: () => q,
      maybeSingle: async () => ({ data: table === 'clients' ? { name: 'Pay The Pyper', logo_url: null, design_brand_settings: null } : table === 'content_strategies' ? null : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: rows(), error: null }).then(ok, fail),
    };
    return q;
  },
} }));

const post = (over: any) => ({ id: over.post_key, client_id: 'c1', report_id: null, post_date: '2026-12-08', posting_time: '09:00', platform: 'Instagram', format: 'Single image', pillar: null, copy: 'Copy', hashtags: [], cta: null, visual_direction: null, rationale: null, language: 'en', reasons: [], source: 'plan', plan_id: null, story_of: null, raw: null, created_at: '2026-12-01T00:00:00Z', ...over });
const POSTS = [post({ post_key: 'ig', copy: 'Winter drop is here.' }), post({ post_key: 'li', platform: 'LinkedIn', post_date: '2026-12-10', copy: 'We are hiring.' })];

const snap = (keys: string[]) => ({ days: [{ date: '2026-12-08', label: 'Tuesday, Dec 8', posts: keys.map((k) => ({ key: k, stories: [] })) }], counts: { posts: keys.length, stories: 0 }, platforms: [] });

beforeEach(() => {
  f.iterations = []; f.links = []; f.feedback = []; f.invokes = []; f.answer = null; f.hold = false;
});

const open = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <SendForApprovalButton clientId="c1" clientName="Pay The Pyper" week="2026-12-07" timeZone="UTC" posts={POSTS as any} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
  return screen.getByRole('dialog');
};

describe('Send for approval', () => {
  it('makes a link of the posts on screen, on the networks chosen', async () => {
    const dialog = open();
    const create = await within(dialog).findByRole('button', { name: /Create link/ });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(within(dialog).getByLabelText('LinkedIn'));
    fireEvent.click(create);
    await waitFor(() => expect(f.invokes).toHaveLength(1));
    const { name, body } = f.invokes[0];
    expect(name).toBe('calendar-approval');
    expect(body).toMatchObject({ action: 'create', client_id: 'c1', date_from: '2026-12-07', date_to: '2026-12-13', platforms: ['instagram'] });
    expect(body.snapshot.days.flatMap((d: any) => d.posts.map((p: any) => p.key))).toEqual(['ig']);
    expect(await within(dialog).findByDisplayValue(`${window.location.origin}/approve/tok9`)).toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: /Copy link/ }).length).toBeGreaterThan(0);
  });

  it('holds Create link with its reason when every network is unticked', async () => {
    const dialog = open();
    const create = await within(dialog).findByRole('button', { name: /Create link/ });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(within(dialog).getByLabelText('LinkedIn'));
    fireEvent.click(within(dialog).getByLabelText('Instagram'));
    expect(create).toBeDisabled();
    expect(within(dialog).getAllByText('Check at least one network.').length).toBeGreaterThan(0);
  });

  it('shows the button busy at once while the link is being made', async () => {
    f.hold = true;
    const dialog = open();
    const create = await within(dialog).findByRole('button', { name: /Create link/ });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(create).toHaveAttribute('aria-busy', 'true'));
  });

  it('says the link is not made yet when the server refuses it', async () => {
    f.answer = { data: null, error: { message: 'refused', context: { status: 403 } } };
    const dialog = open();
    const create = await within(dialog).findByRole('button', { name: /Create link/ });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await within(dialog).findByText('Not made yet.')).toBeInTheDocument();
  });

  // Review 17 Dec 2026: a refusal with a reason says the reason, so staff know what to fix.
  it('says why the server refused the link when it gave a reason', async () => {
    const line = 'Some of these designs are not stored in Socialytics.';
    f.answer = { data: null, error: { message: 'non-2xx', context: { status: 400, clone: () => ({ json: async () => ({ error: line }) }) } } };
    const dialog = open();
    const create = await within(dialog).findByRole('button', { name: /Create link/ });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await within(dialog).findByText(line)).toBeInTheDocument();
  });

  it('lists the links with how each stands, and closes one', async () => {
    f.links = [{ id: 'l1', client_id: 'c1', token: 'tok1', date_from: '2026-12-07', date_to: '2026-12-13', platforms: null, created_by: 'u1', created_at: '2026-12-15T10:00:00Z', expires_at: '2099-01-01T00:00:00Z', closed_at: null, snapshot: snap(['ig', 'li', 'x']) }];
    f.feedback = [
      { id: 'e1', link_id: 'l1', client_id: 'c1', post_key: 'ig', kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-16T09:00:00Z' },
      { id: 'e2', link_id: 'l1', client_id: 'c1', post_key: 'li', kind: 'changes', comment: 'Shorter', author_name: 'Dana', created_at: '2026-12-16T10:00:00Z' },
    ];
    const dialog = open();
    expect(await within(dialog).findByText('1 approved, 1 asked for changes, 1 waiting')).toBeInTheDocument();
    expect(within(dialog).getByText(/Last answer Dec 16/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Close link/ }));
    await waitFor(() => expect(f.invokes).toContainEqual({ name: 'calendar-approval', body: { action: 'close', link_id: 'l1' } }));
  });
});
