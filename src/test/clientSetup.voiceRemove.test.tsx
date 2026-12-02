/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// F1-08: Client setup > Brief > Learned writing preferences. Remove sends the
// delete, drops its answer and reads the list again: a remove that is refused
// (or never lands) leaves the preference on screen with no word, and the
// button is never busy while the delete is resent for up to 13 s. The design
// preferences card beside it was fixed for exactly this on 22 Nov
// (LearnedDesignPreferences: busy button, "not removed yet").
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';

const f = vi.hoisted(() => ({ deletes: 0 }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canManageClients: true, isMoburstStaff: true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock('@/components/onboarding/DesignSettingsCard', () => ({ DesignSettingsCard: () => <div>Design settings</div> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'person-1' } } }) },
  rpc: async () => ({ data: null, error: null }),
  functions: { invoke: async () => ({ data: {}, error: null }) },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/logo.png' } }) }) },
  from: (table: string) => {
    let op = 'select';
    const answer = () => {
      // A refusal (row-level security), which is not sent again.
      if (op === 'delete') { f.deletes += 1; return { data: null, error: { code: '42501', message: 'permission denied' } }; }
      if (table === 'clients') return { data: { id: 'c1', name: 'Bader Law', field_sources: {} }, error: null };
      if (table === 'brand_voice_learnings') return { data: [{ id: 'v1', pattern_type: 'tone', pattern_description: 'Calm and plain.', times_confirmed: 1, source: 'copy_edit' }], error: null };
      return { data: [], error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: () => q, is: () => q, eq: () => q,
      delete: () => { op = 'delete'; return q; },
      maybeSingle: async () => answer(), single: async () => answer(),
      then: (resolve: any, reject: any) => Promise.resolve(answer()).then(resolve, reject),
    };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.deletes = 0; });

it('says a writing preference is not removed yet when the remove did not land', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/clients/c1/setup?tab=brief']}><Routes><Route path="/clients/:id/setup" element={<ClientSetup />} /></Routes></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('Calm and plain.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove brand voice learning' }));
  await waitFor(() => expect(f.deletes).toBe(1));
  expect(await screen.findByText(/not removed yet/i)).toBeInTheDocument();
});
