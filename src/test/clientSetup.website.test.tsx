/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// 2 Dec 2026: a website that is not a web address ("www.parure.appParure La Plee")
// is not saved; the field says what it needs and Save waits until it is fixed.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';

const f = vi.hoisted(() => ({ inserts: [] as any[], clients: [] as any[] }));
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
    let op = 'select'; let payload: any = null;
    const answer = async (one = false) => { if (op === 'insert') f.inserts.push(payload); return { data: op === 'select' && table === 'clients' && !one ? f.clients : null, error: null }; };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: () => q, eq: () => q, is: () => q,
      insert: (p: any) => { op = 'insert'; payload = p; return q; },
      update: (p: any) => { op = 'update'; payload = p; return q; },
      maybeSingle: () => answer(true), single: () => answer(true),
      then: (res: any, rej: any) => answer().then(res, rej),
    };
    return q;
  },
} }));

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/clients/new/setup']}><Routes><Route path="/clients/:id/setup" element={<ClientSetup />} /></Routes></MemoryRouter></QueryClientProvider>);
};
beforeEach(() => { f.inserts = []; f.clients = []; });
afterEach(() => cleanup());

it('does not save a website that is not a web address, and says what it needs', async () => {
  mount();
  fireEvent.change(await screen.findByLabelText('Client name *'), { target: { value: 'Parure La Plee' } });
  const site = screen.getByLabelText('Website URL');
  fireEvent.change(site, { target: { value: 'www.parure.appParure La Plee' } });
  expect(await screen.findByText('Enter a web address, like https://example.com, or leave this empty.')).toBeInTheDocument();
  expect(site).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('button', { name: 'Add client' })).toBeDisabled();

  fireEvent.change(site, { target: { value: 'https://parure.app' } });
  expect(screen.queryByText('Enter a web address, like https://example.com, or leave this empty.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
  await waitFor(() => expect(f.inserts).toHaveLength(1));
  expect(f.inserts[0].website_url).toBe('https://parure.app');
});

it('does not make a second client for a brand that is already a client, and points to it', async () => {
  f.clients = [{ id: 'parure', name: 'Parure', website_url: 'https://parure.app/' }];
  mount();
  fireEvent.change(await screen.findByLabelText('Client name *'), { target: { value: 'Parure La Plee' } });
  fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'parure.app' } });
  expect(await screen.findByText(/Parure is already a client with this website\./)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open Parure' })).toHaveAttribute('href', '/clients/parure/setup');
  expect(screen.getByRole('button', { name: 'Add client' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'https://parurelaplee.com' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add client' })).toBeEnabled());
});
