/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles, after src/test/clientDashboard.failedRead.test.tsx. */
// QA 2 Dec 2026, F2-06: a client user with several companies chooses one on the Dashboard. Back on the
// Dashboard from another page (the sidebar's Dashboard link or the logo), the same company is still chosen.
import React from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientDashboard } from '@/components/dashboard/ClientDashboard';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: false, isClient: true, user: { company: null }, isGosSession: true }) }));
vi.mock('@/components/dashboard/ClientOverview', () => ({ ClientOverview: () => null }));
vi.mock('@/components/clients/ClientLogo', () => ({ ClientLogo: () => null }));
vi.mock('@/lib/telemetry', () => ({ track: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, in: () => q, is: () => q, order: () => q, limit: () => q, range: () => q, gte: () => q, lte: () => q, gt: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: any) => Promise.resolve({ data: table === 'clients' ? [
        { id: 'a', name: 'Alpha Legal', hub_company_name: null, logo_url: null, archived_at: null },
        { id: 'z', name: 'Zeta Shoes', hub_company_name: null, logo_url: null, archived_at: null },
      ] : [], error: null }).then(ok),
    };
    return q;
  },
} }));

const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><ClientDashboard /></QueryClientProvider></MemoryRouter>);

it('keeps the company chosen when the person comes back to the Dashboard', async () => {
  const first = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Zeta Shoes' }));
  expect(screen.getByRole('button', { name: 'Zeta Shoes' })).toHaveAttribute('aria-pressed', 'true');
  first.unmount(); // the person opens another page
  mount(); // and comes back to the Dashboard
  expect(await screen.findByRole('button', { name: 'Zeta Shoes' })).toHaveAttribute('aria-pressed', 'true');
});
