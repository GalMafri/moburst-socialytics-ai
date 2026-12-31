/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, S3: Client setup saves in four places. The competitor editor and the design settings keep
// their own Save, and the page's guard saw only the page form: leaving dropped their edits without a word, and
// the header Save said "Nothing has changed yet". Those two children tell the page when they hold unsaved edits.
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
vi.mock('@/components/clients/CompetitorEditor', () => ({ CompetitorEditor: ({ onDirtyChange }: any) => <button onClick={() => onDirtyChange?.(true)}>Edit the competitors</button> }));
vi.mock('@/components/onboarding/DesignSettingsCard', () => ({ DesignSettingsCard: ({ onDirtyChange }: any) => <button onClick={() => onDirtyChange?.(true)}>Edit the design settings</button> }));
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

const mount = (tab: string) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/clients/c1/setup?tab=${tab}`]}>
        <Routes>
          <Route path="/clients/:id/setup" element={<ClientSetup />} />
          <Route path="/clients/:id/strategy" element={<p>Content strategy page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};
const loaded = () => waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Bader Law'));

for (const [tab, button] of [['competitors', 'Edit the competitors'], ['designs', 'Edit the design settings']] as const) {
  it(`asks before leaving with edits only in the ${tab} tab's own Save`, async () => {
    mount(tab);
    await loaded();
    fireEvent.click(await screen.findByRole('button', { name: button }));
    fireEvent.click(screen.getByRole('button', { name: /Open the content strategy/ }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(screen.queryByText('Content strategy page')).toBeNull();
  });

  it(`says the ${tab} edits have their own Save, not that nothing has changed`, async () => {
    mount(tab);
    await loaded();
    fireEvent.click(await screen.findByRole('button', { name: button }));
    const save = screen.getByRole('button', { name: /^Save/ });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('The competitors and design settings have their own Save.');
  });
}

it('goes straight on when nothing is unsaved anywhere, and Save keeps its old line', async () => {
  mount('competitors');
  await loaded();
  expect(screen.getByRole('button', { name: /^Save/ })).toHaveAccessibleDescription('Nothing has changed yet.');
  fireEvent.click(screen.getByRole('button', { name: /Open the content strategy/ }));
  expect(await screen.findByText('Content strategy page')).toBeInTheDocument();
});

it('asks the browser to confirm closing the tab while a child holds unsaved edits, and not otherwise', async () => {
  mount('competitors');
  await loaded();
  const clean = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(clean);
  expect(clean.defaultPrevented).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit the competitors' }));
  const held = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
});
