/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';

// One Sprout account belongs to one client (owner, 2 Dec 2026; QA 2 Dec 2026,
// F1-10). Client setup's Sprout accounts list shows an account another client
// uses as "Used by" that client and does not offer it; when the database
// refuses one all the same (another client took it meanwhile), the page says
// so in its own words, naming that client (invented brands).

const f = vi.hoisted(() => ({ upserts: [] as any[], refuse: null as null | { code: string; message: string } }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canManageClients: true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, actions, meta }: any) => <main>{meta}{actions}{children}</main> }));
const LISTED = [
  { id: 7020, name: 'Harbor Wax', native_name: 'harborwax', network_type: 'fb_instagram_account', held_by: { client_id: 'c1', client_name: 'Harbor Wax' } },
  { id: 7030, name: 'Harbor Wax Outlet', native_name: 'harborwaxoutlet', network_type: 'facebook', held_by: { client_id: 'c9', client_name: 'Harbor Outlet Co' } },
  { id: 7040, name: 'Harbor Wax TikTok', native_name: 'harborwax', network_type: 'tiktok', held_by: null },
];
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'person-1' } } }) },
  rpc: async () => ({ data: null, error: null }),
  functions: { invoke: async (name: string) => (name === 'sprout-profiles' ? { data: { profiles: LISTED }, error: null } : { data: {}, error: null }) },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/logo.png' } }) }) },
  from: (table: string) => {
    const filters: Record<string, unknown> = {};
    let op: 'select' | 'update' | 'delete' | 'upsert' = 'select';
    let payload: any = null;
    const answer = () => {
      if (op === 'update' || op === 'delete') return { data: null, error: null };
      if (op === 'upsert') { f.upserts.push({ table, payload }); return { data: null, error: table === 'sprout_profiles' ? f.refuse : null }; }
      if (table === 'clients') return { data: { id: 'c1', name: 'Harbor Wax', website_url: 'https://harborwax.example', timezone: 'America/New_York', primary_platforms: ['Instagram'], field_sources: {} }, error: null };
      if (table === 'sprout_profiles') return { data: filters.is_active === false ? [] : [
        { sprout_profile_id: 7020, profile_name: 'Harbor Wax', native_name: 'harborwax', network_type: 'fb_instagram_account', is_active: true, parked_at: null, parked_reason: null },
      ], error: null };
      return { data: [], error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: (k: string, v: unknown) => { filters[k] = v; return q; },
      eq: (k: string, v: unknown) => { filters[k] = v; return q; },
      is: (k: string, v: unknown) => { filters[k] = v; return q; },
      update: (p: any) => { op = 'update'; payload = p; return q; },
      delete: () => { op = 'delete'; return q; },
      upsert: (p: any) => { op = 'upsert'; payload = p; return q; },
      maybeSingle: async () => answer(),
      single: async () => answer(),
      then: (resolve: any, reject: any) => Promise.resolve(answer()).then(resolve, reject),
    };
    return q;
  },
} }));

const clients: QueryClient[] = [];
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  clients.push(qc);
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/clients/c1/setup?tab=sprout']}><Routes><Route path="/clients/:id/setup" element={<ClientSetup />} /></Routes></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { f.upserts = []; f.refuse = null; });
afterEach(() => { cleanup(); clients.forEach((c) => c.clear()); clients.length = 0; });

it('shows an account another client uses as used by that client, and does not offer it', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Change accounts' }));
  const box = await screen.findByRole('checkbox', { name: 'Assign Harbor Wax Outlet' });
  expect(box).toBeDisabled();
  const row = box.closest('div')!;
  expect(within(row).getByText('Used by Harbor Outlet Co')).toBeInTheDocument();
  fireEvent.click(row);
  fireEvent.click(box);
  expect(box).not.toBeChecked();
  expect(within(screen.getByText('Connected').closest('div')!).queryByText('Harbor Wax Outlet')).toBeNull();
  // The client's own account and a free one are offered as before, with no such line.
  expect(screen.getByRole('checkbox', { name: 'Assign Harbor Wax' })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: 'Assign Harbor Wax TikTok' })).toBeEnabled();
  expect(screen.getAllByText(/^Used by /)).toHaveLength(1);
});

it('says why the accounts are not saved when another client took one meanwhile, naming that client', async () => {
  f.refuse = { code: '23505', message: 'The Sprout account "Harbor Wax TikTok" is already used by Harbor Outlet Co.' };
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Change accounts' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Assign Harbor Wax TikTok' }));
  fireEvent.click(screen.getByRole('button', { name: /Save/ }));
  await waitFor(() => expect(f.upserts.filter((u) => u.table === 'sprout_profiles')).toHaveLength(1));
  expect(await screen.findByText('The client details are saved. The Sprout account "Harbor Wax TikTok" is already used by Harbor Outlet Co. The Sprout account changes are kept here and are not saved yet.')).toBeInTheDocument();
});
