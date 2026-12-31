/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, F1-01: Client setup's duplicate check follows the database
// rule (20261202100000_clients_one_per_brand.sql): demo clients (which admins
// can read) are left out, and a client changing its own details is never held
// back by the name or website it already had. So the real client of a prospect
// that had a demo can be created, and an existing client can always be saved.
// The double honours .is(column, null) filters, as the database does.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';

const f = vi.hoisted(() => ({ client: null as any, rows: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canManageClients: true, isAdmin: true, isMoburstStaff: true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, actions, meta }: any) => <main>{meta}{actions}{children}</main> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) },
  rpc: async () => ({ data: [], error: null }),
  functions: { invoke: async () => ({ data: { profiles: [] }, error: null }) },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/logo.png' } }) }) },
  from: (table: string) => {
    const isNull: string[] = [];
    const answer = async (one: boolean) => {
      if (table !== 'clients') return { data: one ? null : [], error: null };
      if (one) return { data: f.client, error: null };
      // What an admin reads: every row, demo or not, filtered only by what the query asks.
      return { data: f.rows.filter((r) => isNull.every((k) => (r[k] ?? null) === null)), error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: () => q, eq: () => q,
      is: (k: string, v: unknown) => { if (v === null) isNull.push(k); return q; },
      insert: () => q, update: () => q, upsert: () => q, delete: () => q,
      maybeSingle: () => answer(true), single: () => answer(true),
      then: (res: any, rej: any) => answer(false).then(res, rej),
    };
    return q;
  },
} }));

const DEMO = { id: 'demo-1', name: 'Acme', website_url: 'https://acme.com', archived_at: null, demo_job_id: 'job-1' };
const mount = (path: string) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><Routes><Route path="/clients/:id/setup" element={<ClientSetup />} /></Routes></MemoryRouter></QueryClientProvider>);
};
beforeEach(() => { f.client = null; f.rows = [DEMO]; });
afterEach(() => cleanup());

it('lets an admin create the real client of a prospect that had a demo (the database allows it)', async () => {
  mount('/clients/new/setup');
  fireEvent.change(await screen.findByLabelText('Client name *'), { target: { value: 'Acme' } });
  fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'acme.com' } });
  // Give the duplicate list time to answer.
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(/is already a client with this/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Add client' })).toBeEnabled();
});

it('lets an admin save a change on the real client while a demo of the same brand exists', async () => {
  f.client = { id: 'c1', name: 'Acme', website_url: 'https://www.acme.com/' };
  f.rows = [DEMO, { ...f.client, archived_at: null, demo_job_id: null }];
  mount('/clients/c1/setup');
  const notes = await screen.findByLabelText('Brand notes');
  await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Acme'));
  fireEvent.change(notes, { target: { value: 'Never mention prices.' } });
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
});

it('lets a client that shares its name with another real client save a change to something else', async () => {
  // Two clients of one brand made before the rule (Parure and Parure La Plee): neither is refused a change.
  f.client = { id: 'c1', name: 'Acme', website_url: 'https://acme.com' };
  f.rows = [{ ...f.client, archived_at: null, demo_job_id: null }, { id: 'c2', name: 'Acme', website_url: 'acme.com', archived_at: null, demo_job_id: null }];
  mount('/clients/c1/setup');
  const notes = await screen.findByLabelText('Brand notes');
  await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Acme'));
  fireEvent.change(notes, { target: { value: 'Never mention prices.' } });
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(/is already a client with this/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
});
