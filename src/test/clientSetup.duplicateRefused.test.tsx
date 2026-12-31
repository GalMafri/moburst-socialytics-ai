/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, F1-02: the database refuses a second client of one brand
// (clients_one_per_brand: "<name> is already a client.", 23505). Client setup
// (1) reads its duplicate list again after a save, so the same brand typed
//     into the next new client form is caught on screen, and
// (2) answers that refusal by saying the brand is already a client, never
//     "not saved yet", and keeps Save off for that name and website, since
//     sending it again would only be refused again.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';

const f = vi.hoisted(() => ({ rows: [] as any[], inserts: 0, refuse: null as any }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canManageClients: true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, actions, meta }: any) => <main>{meta}{actions}{children}</main> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'person-1' } } }) },
  rpc: async () => ({ data: [], error: null }),
  functions: { invoke: async () => ({ data: { profiles: [] }, error: null }) },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/logo.png' } }) }) },
  from: (table: string) => {
    let op = 'select'; let payload: any = null; let id: unknown = null;
    const answer = async (one: boolean) => {
      if (table === 'clients' && op === 'insert') {
        f.inserts += 1;
        if (f.refuse) return { data: null, error: f.refuse };
        f.rows.push({ id: payload.id, name: payload.name, website_url: payload.website_url ?? null, archived_at: null });
        return { data: null, error: null };
      }
      if (table === 'clients') return one ? { data: f.rows.find((r) => r.id === id) ?? null, error: null } : { data: [...f.rows], error: null };
      return { data: one ? null : [], error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: () => q, is: () => q,
      eq: (k: string, v: unknown) => { if (k === 'id') id = v; return q; },
      insert: (p: any) => { op = 'insert'; payload = p; return q; },
      update: () => q, upsert: () => q, delete: () => q,
      maybeSingle: () => answer(true), single: () => answer(true),
      then: (res: any, rej: any) => answer(false).then(res, rej),
    };
    return q;
  },
} }));

const tree = (qc: QueryClient) => (
  <QueryClientProvider client={qc}><MemoryRouter initialEntries={['/clients/new/setup']}><Routes><Route path="/clients/:id/setup" element={<ClientSetup />} /></Routes></MemoryRouter></QueryClientProvider>
);
const fill = async () => {
  fireEvent.change(await screen.findByLabelText('Client name *'), { target: { value: 'Acme' } });
  fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'acme.com' } });
};
beforeEach(() => { f.rows = []; f.inserts = 0; f.refuse = null; });
afterEach(() => cleanup());

it('knows a client made a moment ago when the same brand is typed into a new client form', async () => {
  // One app session: the same query cache for both forms.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const first = render(tree(qc));
  await fill();
  fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
  await waitFor(() => expect(f.rows).toHaveLength(1));
  first.unmount();

  render(tree(qc)); // "Add client" again, within the minute
  await fill();
  expect(await screen.findByText(/Acme is already a client with this website/)).toBeInTheDocument();
});

it('says why the database refused a new client, instead of "not saved yet"', async () => {
  f.refuse = { code: '23505', message: 'Acme is already a client.' };
  render(tree(new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })));
  await fill();
  fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
  await waitFor(() => expect(f.inserts).toBe(1));
  await waitFor(() => expect(screen.queryByText(/already a client/)).toBeInTheDocument());
  expect(screen.queryByText('Your changes are kept here and are not saved yet.')).toBeNull();
  expect(screen.getByRole('button', { name: 'Add client' })).toBeDisabled();
  // Another name is a new try.
  fireEvent.change(screen.getByLabelText('Client name *'), { target: { value: 'Acme Labs' } });
  fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'acmelabs.com' } });
  expect(screen.getByRole('button', { name: 'Add client' })).toBeEnabled();
});

it('names the client that already has the brand, with its link, once the list can see it', async () => {
  // The list read before the save did not have it yet; the refusal reads it again.
  f.refuse = { code: '23505', message: 'Acme is already a client.' };
  render(tree(new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })));
  await fill();
  f.rows = [{ id: 'acme-1', name: 'Acme', website_url: 'https://acme.com', archived_at: null }];
  fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
  const links = await screen.findAllByRole('link', { name: 'Open Acme' });
  expect(links[0]).toHaveAttribute('href', '/clients/acme-1/setup');
  expect(f.inserts).toBe(1);
});
