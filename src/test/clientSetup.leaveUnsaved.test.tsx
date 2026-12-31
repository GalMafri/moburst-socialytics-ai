/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, F1-11: Client setup's own buttons that open another page
// ("Open the content strategy", "Open competitors")
// left the page at once, and edits not saved yet were gone without a word.
// With unsaved edits they ask first, through the app's confirm dialog; with
// none they go straight on.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canManageClients: true, isMoburstStaff: true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, actions, meta }: any) => <main>{meta}{actions}{children}</main> }));
vi.mock('@/components/onboarding/DesignSettingsCard', () => ({ DesignSettingsCard: () => <div>Design settings</div> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'person-1' } } }) },
  rpc: async () => ({ data: null, error: null }),
  functions: { invoke: async () => ({ data: {}, error: null }) },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/logo.png' } }) }) },
  from: (table: string) => {
    const answer = (one: boolean) => {
      if (table === 'clients') return one ? { data: { id: 'c1', name: 'Bader Law', field_sources: {} }, error: null } : { data: [], error: null };
      return { data: one ? null : [], error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: () => q, is: () => q, eq: () => q,
      maybeSingle: async () => answer(true), single: async () => answer(true),
      then: (resolve: any, reject: any) => Promise.resolve(answer(false)).then(resolve, reject),
    };
    return q;
  },
} }));
afterEach(cleanup);

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/clients/c1/setup']}>
        <Routes>
          <Route path="/clients/:id/setup" element={<ClientSetup />} />
          <Route path="/clients/:id/strategy" element={<p>Content strategy page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};
const edit = async () => {
  await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Bader Law'));
  fireEvent.change(screen.getByLabelText('Brand notes'), { target: { value: 'Never mention prices.' } });
};

it('asks before leaving for another page with edits not saved yet, and stays on Cancel', async () => {
  mount();
  await edit();
  fireEvent.click(screen.getByRole('button', { name: /Open the content strategy/ }));
  expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  expect(screen.queryByText('Content strategy page')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.getByLabelText('Brand notes')).toHaveValue('Never mention prices.');
});

it('leaves when the person says so', async () => {
  mount();
  await edit();
  fireEvent.click(screen.getByRole('button', { name: /Open the content strategy/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
  expect(await screen.findByText('Content strategy page')).toBeInTheDocument();
});

it('goes straight on when nothing is unsaved', async () => {
  mount();
  await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Bader Law'));
  fireEvent.click(screen.getByRole('button', { name: /Open the content strategy/ }));
  expect(await screen.findByText('Content strategy page')).toBeInTheDocument();
});
