/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/clientDashboard.rememberedClient.test.tsx. */
// A client user whose company buys only thought leadership (3 Dec 2026) has no social dashboard: the
// Dashboard opens their Thought leadership page instead of saying their dashboard is being set up. A
// TL-only company is never one of the companies chosen between on the social dashboard.
import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientDashboard } from '@/components/dashboard/ClientDashboard';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: false, isClient: true, user: { company: null }, isGosSession: true }) }));
vi.mock('@/components/dashboard/ClientOverview', () => ({ ClientOverview: () => null }));
vi.mock('@/components/clients/ClientLogo', () => ({ ClientLogo: () => null }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn() }));
const rows = vi.hoisted(() => ({ clients: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, in: () => q, is: () => q, order: () => q, limit: () => q, range: () => q, gte: () => q, lte: () => q, gt: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: any) => Promise.resolve({ data: table === 'clients' ? rows.clients : [], error: null }).then(ok),
    };
    return q;
  },
} }));

const PINE = { id: 'p', name: 'Pine Street Labs', hub_company_name: null, logo_url: null, archived_at: null, tl_only: true, thought_leadership_enabled: true };
const ALPHA = { id: 'a', name: 'Alpha Legal', hub_company_name: null, logo_url: null, archived_at: null, tl_only: false, thought_leadership_enabled: false };

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
const mount = () => render(
  <MemoryRouter initialEntries={['/']}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    <Routes>
      <Route path="/" element={<ClientDashboard />} />
      <Route path="/thought-leadership" element={<p>Thought leadership</p>} />
    </Routes>
    <Where />
  </QueryClientProvider></MemoryRouter>,
);

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

it('opens Thought leadership for a client user whose only company buys only thought leadership', async () => {
  rows.clients = [PINE];
  mount();
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/thought-leadership'));
  expect(screen.queryByText(/being set up/)).toBeNull();
});

it('leaves a TL-only company out of the companies chosen between on the social dashboard', async () => {
  rows.clients = [ALPHA, PINE];
  mount();
  expect(await screen.findByRole('heading', { name: 'Alpha Legal' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Pine Street Labs' })).toBeNull();
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
});

it('stays put when the thought leadership tab of their TL-only company is off, so the two pages never send each other round', async () => {
  rows.clients = [{ ...PINE, thought_leadership_enabled: false }];
  mount();
  expect(await screen.findByText(/being set up/)).toBeInTheDocument();
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
});
