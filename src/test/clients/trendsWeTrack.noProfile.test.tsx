/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, F1-09: Client setup > Strategy sources > Trends we track. A
// client with no trend profile yet (a new client, or one whose first trends
// week has not run) keeps the groups' add boxes, since trend_term_add takes a
// staff term with or without a profile (20261109120000_claude_connector.sql):
// the team can set the client's topics and exclusions before the first run.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TrendsWeTrack } from '@/components/clients/TrendsWeTrack';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  rpc: async () => ({ data: 'new-term', error: null }),
  from: () => {
    const q: any = {
      select: () => q, eq: () => q, is: () => q, order: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: [], error: null }).then(res, rej),
    };
    return q;
  },
} }));
afterEach(cleanup);

it('lets staff add a topic for a client whose trends have not been suggested yet', async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TrendsWeTrack clientId="c1" /></QueryClientProvider>);
  await screen.findByText('Suggested topics and hashtags appear here.');
  expect(screen.getByLabelText('New topic')).toBeInTheDocument();
});
